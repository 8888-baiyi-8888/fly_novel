import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parseCharacterDocument } from '@fly-novel/character'
import { isPathUnder } from '@fly-novel/fs-sandbox'
import { LlmAdapter } from '@fly-novel/llm'
import { z } from 'zod'
import { readDeliveredWorldSnapshot } from '../../../world-init/recovery/delivery.js'
import { openSceneExecution, openStoryTreeExecution, readSettledStoryMaterials, sceneCharacterOperation,
  type PlanInput, type SceneCharacterCandidate } from '../../../story-workflow/index.js'
import { PlanStore } from '../../../story-workflow/records/story-store.js'
import { publishRunFile, readRunFile } from '../../../story-workflow/run/run-file.js'
import { openStory, readIfPresent, readStory } from '../../../story-workflow/story-execution/story-query.js'
import { readSceneViews } from '../../../story-workflow/scene-execution/story-scenes.js'
import { loadConfiguredAdapter } from '../../call-llm.js'
import { createStoryPlan, openStoryExecution } from '../../story-workflow.js'
import { isMissing, requireDirectory } from '../world-storage.js'
import { storyRunSchema, type CreateStoryRun, type StoryRun, type StoryAction, type StoryDelivery } from './types.js'

const uuid = z.uuid()
export const webStorySessionBinding = 'story-sessions'
const defaultReview = { policy: { mode: 'wait' as const } }
const idleDirector = async (): Promise<never> => { throw new Error('只读检查不启动故事导演') }
const recordAccess = {
  provider: 'local-records', model: 'local-records',
  adapter: new class extends LlmAdapter { override async *stream(): AsyncIterable<never> { throw new Error('只读检查不调用模型') } }(),
  simulate: idleDirector,
}

function paths(directory: string) {
  return {
    planRoot: join(directory, 'plans'), collaborationRoot: join(directory, 'stories'),
    storySessionRoot: join(directory, 'story-sessions'), sceneSessionRoot: join(directory, 'scene-sessions'),
    deliveryPath: join(directory, 'source', 'delivery.json'), protectedRoots: [join(directory, 'source')],
  }
}

type Entry = { value: StoryRun; directory: string }

function sourceContext(delivery: Omit<StoryDelivery, 'sourcePath'>, run: CreateStoryRun) {
  const facts = [...run.facts]
  const directions = [...run.directions]
  const documents = new Map<string, { document: ReturnType<typeof parseCharacterDocument>; version: string }>()
  for (const { target, content, digest } of delivery.artifacts) {
    const profile = target.kind === 'file' && target.ownerAgentId === 'characters'
      ? /^characters\/([0-9a-f-]{36})\/profile\.md$/.exec(target.path.replaceAll('\\', '/')) : null
    const id = target.kind === 'character' ? target.id : profile?.[1]
    if (id) {
      const document = parseCharacterDocument(content)
      if (document.metadata.id !== id || documents.has(id)) throw new StoryRunError('交付中的角色标识不匹配或重复。')
      documents.set(id, { document, version: digest })
      facts.push(`交付中的角色：${document.metadata.name}（${id}）。${document.metadata.summary}`)
    } else {
      const label = target.kind === 'file' ? target.path : JSON.stringify(target)
      const list = target.kind === 'development' || (target.kind === 'file' && target.ownerAgentId === 'development') ? directions : facts
      list.push(`${label}\n${content}`)
    }
  }
  const input: PlanInput = { task: run.task, facts, directions }
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > 512 * 1024) throw new StoryRunError('该交付和输入超出故事规划的资料容量。')
  const candidates: SceneCharacterCandidate[] = [...documents].map(([characterId, item]) => ({
    characterId, version: item.version, presence: '交付快照授权角色',
  }))
  const store = {
    async readVersioned(id: string) {
      const entry = documents.get(id)
      if (!entry) throw new Error('角色不在交付快照中')
      return structuredClone(entry)
    },
  }
  return { input, candidates, store }
}

async function readPlan(entry: Entry) {
  const roots = paths(entry.directory)
  const store = await PlanStore.open(roots.planRoot, [roots.collaborationRoot, ...roots.protectedRoots])
  const names = await readdir(roots.planRoot)
  if (!names.length) return undefined
  if (names.length !== 1 || !names[0].endsWith('.json') || !uuid.safeParse(names[0].slice(0, -5)).success) throw new Error('演绎规划目录存在未知记录')
  return store.read(names[0].slice(0, -5))
}

function summary(entry: Entry) {
  const { deliveryDigest: _digest, formatVersion: _version, ...result } = entry.value
  return result
}

async function sceneActions(roots: ReturnType<typeof paths>, runId: string, storyId: string, sceneId: string) {
  try {
    const execution = await openSceneExecution(roots, { runId, storyId, sceneId })
    return (await execution.inspect()).operationResults.flatMap(({ request, outcome }) => {
      if (request.operation !== sceneCharacterOperation) return []
      const input = request.input
      const characterId = input && typeof input === 'object' && !Array.isArray(input) && typeof input.characterId === 'string' ? input.characterId : undefined
      return [{
        characterId, task: request.decision, status: outcome.status,
        text: outcome.status === 'completed' ? String(outcome.result) : outcome.reason,
      }]
    })
  } catch (error) {
    if (error instanceof Error && error.message === '场景尚未被 Scene Runtime 领取') return []
    throw error
  }
}

async function readPinnedDelivery(entry: Entry) {
  const { deliveryPath } = paths(entry.directory)
  const snapshot = await readDeliveredWorldSnapshot(deliveryPath)
  if (snapshot.id !== entry.value.deliveryId || snapshot.worldId !== entry.value.worldId || snapshot.snapshotDigest !== entry.value.deliveryDigest) {
    throw new StoryRunError('演绎绑定的交付已经变化，无法继续。')
  }
  return snapshot
}

async function storyTree(roots: ReturnType<typeof paths>, planId: string) {
  const nodes: { id: string; parentId: string | null; description: string; status: string }[] = []
  type View = Awaited<ReturnType<typeof readSceneViews>>[number]
  const scenes: (Pick<View, 'sceneId' | 'order' | 'situation' | 'status'> & { storyId: string;
    settlement?: Extract<View, { result: unknown }>['result']; actions: Awaited<ReturnType<typeof sceneActions>> })[] = []
  async function visit(id: string | undefined, parentId: string | null, status: string, description?: string) {
    const story = await readIfPresent(readStory(roots, planId, id))
    if (!story) {
      if (id && description) nodes.push({ id, parentId, status, description })
      return
    }
    const { node } = story
    nodes.push({ id: node.storyId, parentId, description: node.description, status: story.result ? 'completed' : status })
    if (story.decision?.kind === 'direct') {
      const { store } = await openStory(roots, planId, node.storyId)
      for (const scene of await readSceneViews(store, planId, node.storyId)) {
        scenes.push({ storyId: node.storyId, sceneId: scene.sceneId, order: scene.order, situation: scene.situation,
          status: scene.status, settlement: 'result' in scene ? scene.result : undefined,
          actions: await sceneActions(roots, planId, node.storyId, scene.sceneId) })
      }
    }
    for (const child of story.children) {
      if (child.status === 'planned' || child.status === 'cancelled') nodes.push({
        id: child.id, parentId: node.storyId, description: child.description, status: child.status,
      })
      else await visit(child.id, node.storyId, child.status, child.description)
    }
  }
  await visit(undefined, null, 'incomplete')
  return { nodes, scenes }
}

export class StoryRunError extends Error {}

export class WebStoryRuns {
  private readonly jobs = new Map<string, { action: StoryAction['action']; status: 'running' | 'completed' | 'failed' | 'cancelled';
    reason?: string; controller: AbortController; done?: Promise<void> }>()
  private closing = false

  constructor(private readonly root: string, private readonly timeoutMs: number) {}

  async create(worldId: string, input: CreateStoryRun, delivery: StoryDelivery): Promise<string> {
    if (this.closing) throw new StoryRunError('演绎工作台正在关闭。')
    if (delivery.worldId !== worldId || delivery.id !== input.deliveryId) throw new StoryRunError('交付不属于当前世界。')
    sourceContext(delivery, input)
    const id = randomUUID()
    const directory = join(this.root, id)
    if (await isPathUnder(directory, dirname(delivery.sourcePath))) throw new StoryRunError('演绎运行目录与交付来源重叠。')
    await mkdir(this.root, { recursive: true })
    await requireDirectory(this.root)
    await mkdir(directory)
    const locations = paths(directory)
    await Promise.all([locations.planRoot, locations.collaborationRoot, locations.storySessionRoot, locations.sceneSessionRoot,
      ...locations.protectedRoots].map(path => mkdir(path)))
    await copyFile(delivery.sourcePath, locations.deliveryPath, constants.COPYFILE_EXCL)
    const { sourcePath, ...selected } = delivery
    const stored = await readDeliveredWorldSnapshot(locations.deliveryPath)
    if (!isDeepStrictEqual(stored, selected)) throw new StoryRunError('选定交付在保存期间发生变化，请重新选择。')
    const value = storyRunSchema.parse({ ...input, formatVersion: 1, id, worldId, createdAt: new Date().toISOString(),
      deliveryDigest: stored.snapshotDigest })
    if (!await publishRunFile(directory, 'run.json', value)) throw new Error('演绎标识已占用')
    this.start({ value, directory }, { action: 'plan' })
    return id
  }

  async get(worldId: string, id: string): Promise<Entry | undefined> {
    if (!uuid.safeParse(id).success) return undefined
    const directory = join(this.root, id)
    try {
      await requireDirectory(directory)
      const value = await readRunFile(directory, 'run.json', storyRunSchema)
      if (value.id !== id) throw new Error('演绎标识与运行目录不匹配')
      return worldId === value.worldId ? { value, directory } : undefined
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
  }

  async list(worldId: string) {
    let names
    try { await requireDirectory(this.root); names = await readdir(this.root) }
    catch (error) { if (isMissing(error)) return []; throw error }
    const runs = []
    for (const id of names) {
      const entry = await this.get(worldId, id)
      if (!entry) continue
      const { status, completedCount, operation } = await this.progress(entry)
      runs.push({ ...summary(entry), status, completedCount, operation })
    }
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  private async progress(entry: Entry) {
    const job = this.jobs.get(entry.value.id)
    const operation = job && { action: job.action, status: job.status, reason: job.reason }
    if (job?.status === 'running') return { status: job.action === 'plan' ? 'planning' : 'running', completedCount: 0, operation } as const
    const plan = await readPlan(entry)
    if (!plan) return { status: 'unplanned', completedCount: 0, operation } as const
    if (plan.outcome.kind === 'no_events') return { status: 'no-events', completedCount: 0, plan, operation, reason: plan.outcome.reason } as const
    const manager = await openStoryTreeExecution({ ...paths(entry.directory), ...recordAccess }, idleDirector, plan.id)
    try {
      const progress = await manager.inspect()
      return {
        status: progress.status, completedCount: 'completedCount' in progress ? progress.completedCount : 0,
        reason: 'reason' in progress ? progress.reason : undefined, plan, progress, operation,
      }
    } finally { await manager.close() }
  }

  async detail(entry: Entry) {
    const state = await this.progress(entry)
    const detail = { run: summary(entry), status: state.status, completedCount: state.completedCount, operation: state.operation,
      reason: 'reason' in state ? state.reason : undefined, plan: 'plan' in state ? state.plan?.outcome : undefined }
    if (!('progress' in state) || !state.progress || !state.plan) return detail
    const { progress } = state
    const report = 'confirmed' in progress ? progress.confirmed : []
    const roots = paths(entry.directory)
    const unavailable = 'recordInvalid' in progress && progress.recordInvalid
    const evidence = unavailable ? { nodes: [], scenes: [] } : await storyTree(roots, state.plan.id)
    const materials = unavailable ? [] : await readSettledStoryMaterials(roots)
    return { ...detail, ...evidence, review: progress.status === 'awaiting-review' ? progress.review : undefined, reports: report, materials }
  }

  /** 供小说应用按世界和演绎标识绑定原交付与正式结算。 */
  async materialSource(worldId: string, id: string) {
    const entry = await this.get(worldId, id)
    if (!entry) return undefined
    await readPinnedDelivery(entry)
    const roots = paths(entry.directory)
    const materials = await readSettledStoryMaterials(roots)
    if (!materials.length) return undefined
    return {
      worldDeliveryPath: roots.deliveryPath, storyRunDirectory: entry.directory,
      deliveryId: entry.value.deliveryId, storyRunId: id, storyName: entry.value.name, materialCount: materials.length,
    }
  }

  start(entry: Entry, action: StoryAction): boolean {
    if (this.closing || this.jobs.get(entry.value.id)?.status === 'running') return false
    const controller = new AbortController()
    const job: NonNullable<ReturnType<typeof this.jobs.get>> = { action: action.action, status: 'running', controller }
    this.jobs.set(entry.value.id, job)
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    job.done = this.perform(entry, action, controller.signal).then(() => {
      controller.signal.throwIfAborted()
      job.status = 'completed'
    }).catch(error => {
      job.status = controller.signal.aborted ? 'cancelled' : 'failed'
      job.reason = controller.signal.aborted ? '已暂停，保存的进度可以继续。' :
        error instanceof StoryRunError ? error.message : '演绎操作失败，请查阅服务终端或此运行的已保存记录。'
      if (!controller.signal.aborted) console.error('演绎操作结束', entry.value.id, action.action, error instanceof Error ? error.name : typeof error)
    }).finally(() => clearTimeout(timer))
    return true
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id)
    if (!job || job.status !== 'running' || job.action === 'review') return false
    job.controller.abort()
    return true
  }

  get busy(): boolean { return [...this.jobs.values()].some(job => job.status === 'running') }

  async close(): Promise<void> {
    this.closing = true
    for (const id of this.jobs.keys()) this.cancel(id)
    await Promise.all([...this.jobs.values()].map(job => job.done))
  }

  private async perform(entry: Entry, action: StoryAction, signal: AbortSignal) {
    const roots = paths(entry.directory)
    const plan = await readPlan(entry)
    signal.throwIfAborted()
    if (action.action === 'plan' && plan) return
    if (action.action !== 'plan' && (!plan || plan.outcome.kind !== 'planned')) throw new StoryRunError('没有可推进的已保存规划。')
    if (action.action === 'review' && plan) {
      const manager = await openStoryTreeExecution({ ...roots, ...recordAccess }, idleDirector, plan.id)
      try { await manager.decideReview(action.storyId, action.reviewId, action.choice) }
      finally { await manager.close() }
      return
    }
    const context = sourceContext(await readPinnedDelivery(entry), entry.value)
    const model = await loadConfiguredAdapter('deepseek').catch(() => { throw new StoryRunError('DeepSeek 模型配置或凭据无法读取。') })
    const options = { ...roots, ...model }
    if (action.action === 'plan') {
      await createStoryPlan({ ...options, planningTaskId: entry.value.id }, context.input, signal)
    } else if (plan) {
      const manager = await openStoryExecution({ ...options, limit: 2, review: defaultReview, sessionRootBinding: webStorySessionBinding }, plan.id, () => ({
        director: { ...model, sessionRoot: roots.sceneSessionRoot,
          characters: context.candidates.length ? async () => ({ store: context.store, candidates: context.candidates, model }) : undefined },
      }))
      try {
        const progress = await manager.advance(signal)
        if ('runtimeIssue' in progress && progress.runtimeIssue) throw new StoryRunError('场景演绎停在需要核查的位置，已保存的结果仍可查看。')
      } finally { await manager.close() }
    }
  }
}
