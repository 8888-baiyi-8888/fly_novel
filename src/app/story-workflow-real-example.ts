import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { CharacterStore } from '@fly-novel/character'
import { isPathUnder } from '@fly-novel/fs-sandbox'
import type { SceneCharacterCandidate } from '../story-workflow/index.js'
import { parseStrictJson } from '../story-workflow/records/story-record-formats.js'
import { parseDiscussionTarget } from '../world-init/discussion/service.js'
import { deliverySchema } from '../world-init/recovery/delivery.js'
import { loadConfiguredAdapter } from './call-llm.js'
import { createStoryPlan, openStoryExecution } from './story-workflow.js'

async function readExampleDelivery(path: string) {
  const source = await realpath(path)
  const folder = dirname(source)
  const deliveryRoot = dirname(folder)
  if (basename(folder) !== 'deliveries' || basename(deliveryRoot) !== 'delivery') {
    throw new Error('请选择初始化产物中 delivery/deliveries 下的交付 JSON')
  }
  const info = await lstat(source)
  if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error('交付记录必须是 16 MiB 以内的普通文件')
  const delivery = deliverySchema.parse(parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(source))))
  const { review } = delivery
  if (basename(source) !== `${delivery.id}.json` || review.id !== delivery.reviewId ||
    review.worldId !== delivery.worldId || review.taskId !== delivery.taskId) throw new Error('交付与审阅身份不匹配')
  const artifacts = review.artifacts.map(({ target, content, digest }) => {
    if (createHash('sha256').update(content).digest('hex') !== digest) throw new Error('交付正文摘要不匹配')
    return { target: parseDiscussionTarget(target), content, digest }
  })
  return { id: delivery.id, root: dirname(deliveryRoot), artifacts }
}

async function makeDirectory(path: string) {
  await mkdir(path, { recursive: true })
  if (await realpath(path) !== path) throw new Error(`故事输出目录须为真实目录：${path}`)
}

/** 使用已保存的初始化交付和本机模型配置推进一批，保留规划及会话供同一命令续跑。 */
async function runExample(deliveryPath: string, provider: string, signal: AbortSignal) {
  const delivery = await readExampleDelivery(resolve(deliveryPath))
  const characterRoot = await realpath(join(delivery.root, 'world', 'characters'))
  if (!await isPathUnder(characterRoot, delivery.root)) throw new Error('角色库位于初始化产物目录之外')
  const store = await CharacterStore.open(characterRoot)
  try {
    const facts: string[] = []
    const directions: string[] = []
    const candidates: SceneCharacterCandidate[] = []
    for (const { target, content, digest } of delivery.artifacts) {
      const profile = target.kind === 'file' && target.ownerAgentId === 'characters'
        ? /^characters\/([0-9a-f-]{36})\/profile\.md$/.exec(target.path.replaceAll('\\', '/'))
        : undefined
      const characterId = target.kind === 'character' ? target.id : profile?.[1]
      const label = target.kind === 'file' ? target.path : JSON.stringify(target)
      if (characterId) {
        const { document, version } = await store.readVersioned(characterId)
        if (version !== digest) throw new Error(`角色档案与交付快照不一致：${characterId}`)
        candidates.push({ characterId, version, presence: '本次演绎授权角色' })
        facts.push(`可参与演绎的角色：${document.metadata.name}（${characterId}）。${document.metadata.summary}`)
      } else if (target.kind === 'development' || (target.kind === 'file' && target.ownerAgentId === 'development')) {
        directions.push(`${label}\n${content}`)
      } else {
        facts.push(`${label}\n${content}`)
      }
    }
    if (!candidates.length) throw new Error('交付中没有可与现有角色库核对的角色档案')

    const temporaryRoot = join(await realpath('.'), 'tmp')
    const sampleRoot = join(temporaryRoot, 'story-workflow-real')
    const runtimeRoot = join(sampleRoot, delivery.id)
    if (await isPathUnder(runtimeRoot, delivery.root) || await isPathUnder(delivery.root, runtimeRoot)) throw new Error('故事输出与初始化产物目录重叠')
    for (const path of [temporaryRoot, sampleRoot, runtimeRoot]) await makeDirectory(path)
    const planRoot = join(runtimeRoot, 'plans')
    const collaborationRoot = join(runtimeRoot, 'stories')
    const storySessionRoot = join(runtimeRoot, 'story-sessions')
    const sessionRoot = join(runtimeRoot, 'scene-sessions')
    await Promise.all([planRoot, collaborationRoot, storySessionRoot, sessionRoot].map(makeDirectory))
    const model = await loadConfiguredAdapter(provider)
    const options = { planRoot, collaborationRoot, protectedRoots: [delivery.root], storySessionRoot, ...model }
    const task = '根据交付资料选取一条当前可推进的主线，规划四个前后相承、各自可直接演绎的短事件。' +
      '优先使用已授权角色和既有地点，每个事件安排至少一名已授权角色参与。发展方向只作参考，留白保持未定。' +
      '各事件的具体经过和结果由实际演绎决定。每批由运行入口限制完成两个子故事。'
    console.log(`交付 ID：${delivery.id}\n运行目录：${runtimeRoot}\n模型：${model.provider}/${model.model}`)
    const plan = await createStoryPlan({ ...options, planningTaskId: delivery.id }, { task, facts, directions }, signal)
    console.log(`规划 ID：${plan.id}`)
    if (plan.outcome.kind === 'no_events') throw new Error(`规划没有可演绎事件：${plan.outcome.reason}`)
    const manager = await openStoryExecution({ ...options, limit: 2 }, plan.id, () => ({
      director: { ...model, sessionRoot, characters: async () => ({ store, candidates, model }) },
    }))
    try {
      const before = await manager.inspect()
      const seen = new Set(before.status === 'not-started' ? [] : before.confirmed.filter(item => item.counted).map(item => item.result.storyId))
      if (before.status === 'completed') {
        console.log(`状态：completed，累计完成 ${before.completedCount} 个子故事。`)
        return
      }
      const after = await manager.advance(signal)
      if (after.status === 'not-started') throw new Error('故事未启动')
      const added = after.confirmed.filter(item => item.counted && !seen.has(item.result.storyId))
      console.log(`状态：${after.status}，本次新增 ${added.length} 个，累计完成 ${after.completedCount} 个子故事。`)
      for (const { result } of added) {
        if (!('sceneIds' in result) || !result.sceneIds.length || !result.receipt.trim()) throw new Error('子故事缺少场景结算或上级回执')
        console.log(JSON.stringify({ storyId: result.storyId, sceneIds: result.sceneIds, receipt: result.receipt }))
      }
      if (after.status !== 'paused' && after.status !== 'completed') {
        console.error(JSON.stringify(after, null, 2))
        throw new Error('故事未到达批次边界，请核查已保存进度后再运行')
      }
    } finally { await manager.close() }
  } finally { await store.close() }
}

if (require.main === module) {
  const [delivery, provider = 'deepseek', ...extra] = process.argv.slice(2).filter(value => value !== '--')
  if (!delivery || extra.length) {
    console.error('用法：pnpm run test:story-workflow-real -- <初始化交付 JSON> [供应商]')
    process.exitCode = 1
  } else {
    const stop = new AbortController()
    const interrupt = () => stop.abort(new Error('收到中断，已保存的记录可在下次运行时继续'))
    process.once('SIGINT', interrupt)
    void runExample(delivery, provider, stop.signal).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }).finally(() => process.off('SIGINT', interrupt))
  }
}
