import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@fly-novel/fs-local'
import { CharacterStore } from '@fly-novel/character'
import { parseDiscussionTarget, type DiscussionTargetAdapter } from '../world-init/discussion/service.js'
import { withFileDiscussionAdapter } from '../world-init/discussion/file-adapter.js'
import { openStoryRunRecords, storyRunIdSchema } from '../story-workflow/run-records.js'
import { loadConfiguredAdapter } from './call-llm.js'
import { inspectInitialSampleResume } from './world-initialization-resume.js'
import { openWorldInitializationWorkflow } from './world-initialization-entry.js'
import { bindStoryWorld } from './story-world-materials.js'
import { openStoryRunWorkflow } from './story-run-workflow.js'
import { inspectStoryProgress, listStoryScenes, openStoryEvents, readStory, readStoryPlan } from './story-workflow.js'
import type { SceneEvent } from '../story-workflow/scene-event.js'
import { exportStoryHandoff, nextKey, nextSchema } from './story-run-reading.js'

const experiencePrefix = 'real-prior-experience-'

function ownActions(event: SceneEvent, characterId: string) {
  return event.sequence.filter(item => item.characterId === characterId)
    .flatMap(item => item.actions.filter(action => action.status === 'succeeded').map(action => action.observable ?? action.attempt))
}

async function readRealInitialization(initialRoot: string) {
  const initialization = await inspectInitialSampleResume(resolve(initialRoot))
  const deliveries = await readdir(join(initialization.roots.delivery, 'deliveries'))
  if (deliveries.length !== 1 || !deliveries[0]?.endsWith('.json')) throw new Error('初始化样例须有一份已确认交付')
  return { ...initialization, deliveryId: storyRunIdSchema.parse(deliveries[0].slice(0, -5)) }
}

async function previousExperience(roots: Parameters<typeof readStory>[0], worldId: string, planId: string, characterId: string) {
  const events = openStoryEvents(roots, { worldId, runId: planId })
  async function walk(storyId?: string): Promise<{ id: string; version: string; category: 'event'; content: string }[]> {
    const story = await readStory(roots, planId, storyId)
    const evidence = []
    if (story.result && 'sceneIds' in story.result) {
      for (const sceneId of story.result.sceneIds) {
        const event = await events.read({ runId: planId, storyId: story.node.storyId, sceneId })
        const participation = event.sequence.filter(item => item.characterId === characterId)
        if (!participation.length) continue
        const actions = ownActions(event, characterId)
        evidence.push({ id: `${experiencePrefix}${event.eventId}`, version: event.eventId, category: 'event' as const,
          content: actions.length ? `角色在前一轮已完成的行动：${actions.join('；')}` : '角色已参与并结束前一轮场景。' })
      }
    }
    for (const child of story.children) if (child.status === 'completed') evidence.push(...await walk(child.id))
    return evidence
  }
  const finished = await walk()
  if (!finished.length) throw new Error('上一轮缺少已采用场景，无法组织后续情节')
  return finished
}

/** 使用真实初始化样例的已交付内容，沿正式入口运行一个窄范围故事。 */
export async function runRealStory(args: readonly string[], log = console.log) {
  const [initialRoot, resumeRoot, command = resumeRoot ? 'inspect' : 'start', rawGoal, ...extra] = args.filter(arg => arg !== '--')
  const storyCount = command === 'evolve' && /^[1-9][0-9]*$/.test(rawGoal ?? '') ? Number(rawGoal) : undefined
  const goal = command === 'next' ? rawGoal?.trim() : undefined
  if (!initialRoot || !['start', 'inspect', 'approve', 'advance', 'next', 'evolve'].includes(command) || (!resumeRoot && command !== 'start') ||
    (command === 'evolve' ? !Number.isSafeInteger(storyCount) || extra.length !== 1 || extra[0] !== '--approve'
      : extra.length || (rawGoal !== undefined && !goal))) {
    throw new Error('用法：story-run-real <初始化样例目录> [故事记录目录 [start|inspect|approve|advance|next [后续目标]|evolve <子故事数> --approve]]')
  }
  const { root, task, world, roots, deliveryId } = await readRealInitialization(initialRoot)
  const model = await loadConfiguredAdapter('deepseek', undefined, { requestTimeoutMs: 120_000 })
  const controller = new AbortController()
  const stop = () => controller.abort(new Error('用户中断'))
  const { signal } = controller
  process.once('SIGINT', stop)
  const context = new Context()
  try {
    const backend = await context.plugin(LocalFileSystem, { cwd: root })
    try {
      const fs = context.fs
      if (!(fs instanceof LocalFileSystem)) throw new Error('需要本机文件后端')
      const base: DiscussionTargetAdapter = {
        async read() { throw new Error('此入口只读取初始化交付') },
        async validate() {}, async validateStored() {}, async assertNoLegacyCandidate() {},
      }
      const initialization = await openWorldInitializationWorkflow({
        worlds: [world], worldId: world.worldId, roots, sessionRoots: [join(root, 'sessions')], fs,
        adapter: withFileDiscussionAdapter(base, world, fs), publisher: {}, singleWriterProcess: true,
      })
      try {
        const { value } = await initialization.workflow.readDelivery(deliveryId)
        if (value.taskId !== task.id) throw new Error('交付与初始化任务不匹配')
        const artifacts = value.review.artifacts.map(item => parseDiscussionTarget(item.target))
        const roleTarget = artifacts.find(item => item.kind === 'file' && item.ownerAgentId === 'characters' && /^characters\/[a-f0-9-]{36}\/profile\.md$/.test(item.path))
        if (roleTarget?.kind !== 'file') throw new Error('交付未覆盖可供演绎的角色档案')
        const characterId = storyRunIdSchema.parse(roleTarget.path.split('/')[1])
        const selected = artifacts.filter(item => item.kind === 'file' && (
          item.ownerAgentId === 'basics' || item.ownerAgentId === 'map' || item.ownerAgentId === 'history' ||
          item.ownerAgentId === 'situation' && item.path === 'situation/start.json' ||
          item.ownerAgentId === 'development' && item.path.startsWith('development/storylines/stories/')
        ))
        if (!selected.length) throw new Error('交付没有本次故事所需的世界设定或局势')
        const binding = await bindStoryWorld({ worlds: [world], worldId: world.worldId, initialization: initialization.workflow, deliveryId, targets: selected })
        const characterOwner = world.agents.find(item => item.agentId === 'characters')
        if (!characterOwner) throw new Error('缺少角色负责人目录')
        const characters = await CharacterStore.open(characterOwner.writableRoot)
        try {
          const profile = await characters.readVersioned(characterId)
          const profileText = profile.document.body.trim().slice(0, 1600).trimEnd()
          const candidate = { characterId, version: profile.version, presence: '本次试跑唯一授权的角色' }
          await mkdir(resolve('tmp'), { recursive: true })
          const outputRoot = await realpath(resumeRoot ? resolve(resumeRoot) : await mkdtemp(join(resolve('tmp'), 'story-run-real-')))
          const planRoot = join(outputRoot, 'plans')
          const collaborationRoot = join(outputRoot, 'stories')
          const runRoot = join(outputRoot, 'runs')
          if (!resumeRoot) await Promise.all([planRoot, collaborationRoot, runRoot].map(path => mkdir(path)))
          const identityPath = join(outputRoot, 'run-id.json')
          const initialRunId = resumeRoot ? storyRunIdSchema.parse(JSON.parse(await readFile(identityPath, 'utf8'))) : randomUUID()
          if (!resumeRoot) await writeFile(identityPath, JSON.stringify(initialRunId) + '\n', { flag: 'wx' })
          const storyRoots = { planRoot, collaborationRoot, protectedRoots: [roots.delivery, world.readRoot] }
          const timeline = await openStoryRunRecords(runRoot, [planRoot, collaborationRoot, ...storyRoots.protectedRoots])
          const delivery = selected.map(target => ({ target, category: target.kind === 'file' && target.ownerAgentId === 'development' ? 'direction' as const : 'setting' as const }))
          const storyScope = `围绕角色「${profile.document.metadata.name}」安排一个有明确目标的子故事。只安排这一名角色。子导演可根据已经演出的情节决定是否需要续场。沿用已有地点和事实，不依赖补充地图、未授权角色或正式世界状态写入。`
          log(`故事记录：${outputRoot}\n模型：${model.provider}/${model.model}，初始化交付：${deliveryId}`)
          const service = await openStoryRunWorkflow({ planRoot, collaborationRoot, runRoot, protectedRoots: [roots.delivery],
            binding, director: model, configurationVersion: 'real-sample-2', previousConfigurationVersion: 'real-sample-1',
            execution: { limit: 1, review: { policy: { kind: 'indefinite' } },
              scene: { maxEvents: 8, directScenes: true, continueUntilStoryEnds: command === 'evolve', log, characters: { store: characters, ownerAgentId: characterOwner.agentId,
                configure: () => ({ ...model, version: '1', repairFirstResponse: true }) },
                async prepare(input) {
                  const plan = await readStoryPlan({ root: planRoot, protectedRoots: [collaborationRoot, ...storyRoots.protectedRoots] }, input.runId)
                  const known = plan.formatVersion === 2 ? plan.input.world.materials.filter(item => item.category === 'event' &&
                    item.source.kind === 'fixed' && item.source.id.startsWith(experiencePrefix)) : []
                  return { candidates: [candidate], initialCandidates: [characterId], allowObservation: () => true,
                    async grants(_, scene) {
                      const priorActions = []
                      if (scene.order > 1) {
                        const events = openStoryEvents(storyRoots, { worldId: world.worldId, runId: scene.runId })
                        for (const prior of await listStoryScenes(storyRoots, scene.runId, scene.storyId)) {
                          if (prior.order >= scene.order) break
                          const event = await events.read(prior)
                          const actions = ownActions(event, characterId)
                          if (actions.length) priorActions.push({ characterId, sceneId: scene.sceneId, category: 'known' as const,
                            content: `我在本子故事前一场已完成的行动：${actions.join('；')}`.slice(0, 3900), basis: '本人在较早场景的已结算经历',
                            source: { kind: 'fixed' as const, id: event.eventId, version: event.interactionDigest } })
                        }
                      }
                      return [{ characterId, sceneId: scene.sceneId, category: 'profile', content: profileText, basis: '原世界角色档案', source: { kind: 'profile' } },
                        { characterId, sceneId: scene.sceneId, category: 'observation', content: scene.situation, basis: '本人当下处境', source: { kind: 'scene', field: 'situation' } },
                        ...priorActions,
                        ...known.flatMap(item => item.source.kind === 'fixed' ? [{ characterId, sceneId: scene.sceneId, category: 'known' as const,
                          content: item.content.slice(0, 3900), basis: '本人在前一轮实际完成的经历',
                          source: { kind: 'fixed' as const, id: item.source.id, version: item.version } }] : [])]
                    },
                    async conditions() { return { version: '2', participants: [{
                      characterId, position: '本场景', hearing: 'clear', sight: 'clear', basis: '本人在场',
                      initiative: { id: 'scene-goal', description: `当前场景待处理事项：${input.sceneGoal ?? input.preparation}。只根据已有线索推进，无法确认时可以停止。`.slice(0, 3900) },
                    }] } },
                  }
                },
              },
            },
          })
          try {
            let runId = initialRunId
            const seen = new Set<string>([runId])
            let pending = await timeline.read(runId, nextKey, nextSchema)
            while (pending) {
              if (seen.has(pending.runId)) throw new Error('故事轮次关联出现循环')
              const next = await service.read(pending.runId)
              if (next && next.manifest.previous?.runId !== runId) throw new Error('故事轮次关联不匹配')
              if (!next?.plan) break
              runId = pending.runId
              seen.add(runId)
              pending = await timeline.read(runId, nextKey, nextSchema)
            }
            if (command === 'start') {
              if (runId !== initialRunId || pending) throw new Error('这个目录已有后续轮次，请使用 inspect、approve、advance 或 next')
              await service.start(runId, {
                task: `以已交付初始局势为起点，${storyScope}`, delivery,
              }, signal)
              const ready = await service.diagnose(runId)
              if (ready.status === 'ready') await service.advance(runId, ready.version, signal)
            }
            async function beginNext(active: AbortSignal) {
              const prior = await service.diagnose(runId)
              if ((prior.status !== 'completed' && prior.status !== 'terminated') || !prior.planId) throw new Error('当前轮次尚未结束，请先推进当前故事')
              if (pending && goal !== undefined && pending.goal !== goal) throw new Error('后续规划已经保存开始意图，请使用相同目标继续')
              const fixed = await previousExperience(storyRoots, world.worldId, prior.planId, characterId)
              const intent = pending ?? await timeline.save(runId, nextKey, nextSchema, { runId: randomUUID(), ...(goal ? { goal } : {}) })
              await service.startNext(runId, intent.runId, {
                task: `接续前一轮已核实的行动，${intent.goal ? `本轮方向：${intent.goal}。` : ''}${storyScope}`, delivery, fixed,
              }, active)
              runId = intent.runId
              pending = undefined
            }
            async function approve(active: AbortSignal) {
              const waiting = await service.diagnose(runId)
              if (waiting.status !== 'awaiting-review' || waiting.batch === undefined) throw new Error('没有待审阅安排')
              await service.submitReview(runId, waiting.batch, waiting.review, { kind: 'select', optionId: waiting.review.recommendedId }, active)
            }
            if (command === 'next') {
              await beginNext(signal)
              const ready = await service.diagnose(runId)
              if (ready.status === 'ready') await service.advance(runId, ready.version, signal)
            }
            if (command === 'approve') await approve(signal)
            if (command === 'advance') await service.advance(runId, (await service.diagnose(runId)).version, signal)
            if (storyCount !== undefined) {
              let finished = 0
              const countCompleted = async (planId: string | undefined) =>
                planId ? (await inspectStoryProgress(storyRoots, planId)).completedCount ?? 0 : 0
              try {
                while (finished < storyCount) {
                  signal.throwIfAborted()
                  let state = await service.diagnose(runId)
                  if (state.status === 'completed' || state.status === 'terminated') {
                    log(`目标 ${finished + 1}/${storyCount}：根据上一轮证据开始规划`)
                    await beginNext(signal)
                    state = await service.diagnose(runId)
                  }
                  while (finished < storyCount) {
                    signal.throwIfAborted()
                    if (state.status === 'awaiting-review') {
                      log(`目标 ${finished + 1}/${storyCount}：采用推荐安排`)
                      await approve(signal)
                      state = await service.diagnose(runId)
                      continue
                    }
                    if (!['planning', 'ready', 'review-ready', 'paused', 'needs-review'].includes(state.status)) break
                    log(`目标 ${finished + 1}/${storyCount}：从 ${state.status} 推进，运行 ${runId}`)
                    const previous = state.version
                    const planId = state.status === 'planning' ? undefined : state.planId
                    const before = await countCompleted(planId)
                    try { state = await service.advance(runId, previous, signal) }
                    finally {
                      const added = (await countCompleted(planId)) - before
                      if (added > 0) {
                        finished += added
                        log(`本次已完成 ${finished}/${storyCount} 个子故事，规划 ${planId}`)
                      }
                    }
                    if (state.version === previous) break
                  }
                  if (finished < storyCount && state.status !== 'completed' && state.status !== 'terminated') {
                    throw new Error(`当前运行停在 ${state.status}`)
                  }
                }
              } catch (error) {
                throw new Error(`本次完成 ${finished}/${storyCount} 个子故事，当前运行 ${runId}。${error instanceof Error ? error.message : String(error)}`, { cause: error })
              }
            }
            return { root: outputRoot, worldId: world.worldId, roots: storyRoots,
              state: await service.diagnose(runId) }
          } finally { await service.close() }
        } finally { await characters.close() }
      } finally { await initialization.close() }
    } finally { await backend.dispose() }
  } finally { process.removeListener('SIGINT', stop) }
}

async function main(args: string[]) {
  const [initialRoot, storyRoot, command, ...extra] = args
  if (command === 'export') {
    if (!initialRoot || !storyRoot || extra.length) throw new Error('用法：story-run-real <初始化样例目录> <故事记录目录> export')
    const { world, roots, deliveryId } = await readRealInitialization(initialRoot)
    const result = await exportStoryHandoff(storyRoot, world.worldId, deliveryId, [roots.delivery, world.readRoot])
    console.log(`已导出 ${result.stories} 篇子故事，共 ${result.scenes} 个场景\n${result.path}`)
    return
  }
  const { state } = await runRealStory(args)
  console.log(JSON.stringify(state, null, 2))
}

if (require.main === module) {
  void main(process.argv.slice(2).filter(arg => arg !== '--')).catch(error => {
    console.error(error instanceof Error ? error.message : '真实故事运行失败')
    process.exitCode = 1
  })
}
