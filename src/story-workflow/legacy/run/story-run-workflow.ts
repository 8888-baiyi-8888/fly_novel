import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { PlanStore, CollaborationStore } from '../storage/store.js'
import { openStoryRunRecords, runDigest, storyRunDigestSchema, storyRunManifestSchema, storyRunIdSchema, type StoryRunManifest } from './run-records.js'
import { createStoryPlan, readStoryRoundResult, runStoryTree, type ManagedStoryTree, type OpenDirectors, type StoryPlanningOptions, type StoryTreeOptions } from '../story/workflow.js'
import { readIfPresent } from '../story/story-query.js'
import { prepareStoryWorldInput, type bindStoryWorld } from '../world/story-world-materials.js'
import { inspectStoryProgress, refreshStoryReview, settleStoryReview, submitStoryReview } from '../story/progress.js'
import { reviewPolicySchema, type StoryReviewChoice, type StoryReviewIdentity } from '../story/user-review.js'
import { readManagedConvoyReceipt, runManagedScenes, type StoryRunSceneOptions } from '../scene/story-run-scene.js'
import { openStoryConvoyState } from '../world/story-convoy-state.js'
export type { StoryRunSceneOptions } from '../scene/story-run-scene.js'

type Binding = Awaited<ReturnType<typeof bindStoryWorld>>
type MaterialSelection = Parameters<typeof prepareStoryWorldInput>[1]
type Roots = { planRoot: string; collaborationRoot: string; protectedRoots: readonly string[] }
const owners = new Set<string>()
function evidenceIssue(error: unknown): 'missing' | 'forbidden' | 'stale' | 'corrupt' | 'failed' {
  if (error instanceof SyntaxError || error instanceof z.ZodError) return 'corrupt'
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  if (code === 'ENOENT') return 'missing'
  if (code === 'EACCES' || code === 'EPERM' || (error instanceof Error && /无权|未经授权/.test(error.message))) return 'forbidden'
  if (error instanceof Error && /已变化|版本不同|不匹配/.test(error.message)) return 'stale'
  return 'failed'
}

export interface StoryRunWorkflowOptions extends Roots {
  runRoot: string
  binding: Binding
  director: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>
  /** 模型、人物授权及应用策略发生语义变化时更换此版本。 */
  configurationVersion: string
  /** 允许核查和接续这些旧配置已完成的轮次，旧轮次仍使用原始证据。 */
  previousConfigurationVersion?: string
  execution?: Pick<StoryTreeOptions, 'limit' | 'review' | 'worldObjectives'> & {
    scene: StoryRunSceneOptions
    worldProgress?(planId: string, signal: AbortSignal): StoryTreeOptions['worldProgress']
  }
}

/** 使用可信目录和世界绑定打开运行入口。借用的资料服务由调用方关闭。 */
export async function openStoryRunWorkflow(options: StoryRunWorkflowOptions, openDirectors: (model: StoryRunWorkflowOptions['director']) => OpenDirectors) {
  const { binding, director } = options
  const execution = options.execution
  const { world, deliveryId } = binding
  const configurationVersion = z.string().trim().min(1).parse(options.configurationVersion)
  z.string().trim().min(1).parse(director.provider)
  z.string().trim().min(1).parse(director.model)
  storyRunIdSchema.parse(deliveryId)
  const policy = reviewPolicySchema.parse(execution?.review?.policy ?? { kind: 'off' })
  if (execution) {
    z.number().int().min(1).max(10000).parse(execution.scene.maxEvents)
    if (execution.scene.directScenes && (execution.scene.schedule || execution.scene.convoy || execution.scene.finishAfterInitialResponse)) {
      throw new Error('自动续场要求由子导演决定互动，且当前只支持无排期及商队写入的运行')
    }
    if (execution.limit !== undefined) z.number().int().positive().parse(execution.limit)
    if (execution.scene.schedule) z.string().trim().min(1).parse(execution.scene.schedule.version)
    const characters = execution.scene.characters
    if (!world.agents.some(item => item.agentId === characters.ownerAgentId && item.writableRoot === characters.store.rootDirectory)) throw new Error('可信运行的人物目录或负责人不匹配')
    if (execution.scene.convoy?.worldRoot !== undefined && execution.scene.convoy.worldRoot !== world.readRoot) throw new Error('可信商队状态的世界目录不匹配')
  }
  const convoyRoot = execution?.scene.convoy?.stateRoot
  const protectedRoots = [...new Set([...options.protectedRoots, world.readRoot, ...(convoyRoot ? [convoyRoot] : [])])]
  const records = await openStoryRunRecords(options.runRoot, [options.planRoot, options.collaborationRoot, ...protectedRoots])
  const roots = { planRoot: options.planRoot, collaborationRoot: options.collaborationRoot, protectedRoots: [...protectedRoots, records.root] }
  const planning = { ...director, root: roots.planRoot, protectedRoots: [...roots.protectedRoots, roots.collaborationRoot] }
  const plans = await PlanStore.open(planning.root, planning.protectedRoots)
  const collaboration = await CollaborationStore.open(roots.collaborationRoot, roots.planRoot, roots.protectedRoots)
  const configurationFor = (configurationVersion: string) => runDigest({ world, deliveryId, configurationVersion, root: records.root, ...roots, provider: director.provider, model: director.model,
    policy, objectives: execution?.worldObjectives, schedule: execution?.scene.schedule?.version,
    convoy: execution?.scene.convoy && { id: execution.scene.convoy.convoyId, root: execution.scene.convoy.stateRoot } })
  const configuration = configurationFor(configurationVersion)
  const previousConfiguration = options.previousConfigurationVersion === undefined ? undefined :
    configurationFor(z.string().trim().min(1).parse(options.previousConfigurationVersion))
  if (owners.has(records.root)) throw new Error('故事运行目录已有可信写入者')
  owners.add(records.root)
  const lifecycle = new AbortController()
  const operations = new Map<string, Promise<unknown>>()
  let closing: Promise<void> | undefined

  function operate<T>(runId: string, task: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal) {
    lifecycle.signal.throwIfAborted()
    storyRunIdSchema.parse(runId)
    const active = signal ? AbortSignal.any([signal, lifecycle.signal]) : lifecycle.signal
    const previous = operations.get(runId) ?? Promise.resolve()
    const operation = previous.catch(() => undefined).then(() => {
      active.throwIfAborted()
      return task(active)
    })
    operations.set(runId, operation)
    const remove = () => { if (operations.get(runId) === operation) operations.delete(runId) }
    void operation.then(remove, remove)
    return operation
  }
  async function manifest(runId: string) {
    const value = await records.read(runId, 'manifest', storyRunManifestSchema)
    if (value && (value.runId !== runId || value.worldId !== world.worldId || value.deliveryId !== deliveryId ||
      (value.configuration !== configuration && value.configuration !== previousConfiguration))) {
      throw new Error('故事运行的世界、交付或可信配置已变化')
    }
    return value
  }
  function requireCurrentConfiguration(saved: StoryRunManifest) {
    if (saved.configuration !== configuration) throw new Error('该轮使用旧版结算规则，请另开运行进行新版演绎')
  }
  async function readPlan(value: StoryRunManifest) {
    const plan = await readIfPresent(plans.read(value.planId))
    if (plan && !isDeepStrictEqual(plan.input, value.input)) throw new Error('已保存规划与运行意图不匹配')
    return plan
  }
  async function inspect(runId: string) {
    storyRunIdSchema.parse(runId)
    let planId: string | undefined
    try {
      const saved = await manifest(runId)
      if (!saved) return { runId, status: 'missing' as const, issue: 'missing' as const }
      planId = saved.planId
      const plan = await readPlan(saved)
      if (!plan) return { runId, planId, status: 'planning' as const }
      if (plan.outcome.kind === 'no_events') return { runId, planId, status: 'no-events' as const, reason: plan.outcome.reason }
      const rootStoryId = await readIfPresent(collaboration.readRootStoryId(plan.id))
      if (rootStoryId && rootStoryId !== saved.rootStoryId) throw new Error('故事根节点与运行意图不匹配')
      const progress = await inspectStoryProgress(roots, planId)
      if (progress.status === 'completed') {
        const completed = await readStoryRoundResult(roots, planId)
        if (completed.result.formatVersion === 3 && execution?.scene.convoy) {
          const state = await openStoryConvoyState(roots, { ...execution.scene.convoy, worldId: world.worldId, runId: plan.id })
          const expected = completed.result.worldEvidence.current
          const current = expected.status === 'arrived' ? await state.initialEvidence() : await state.progress.current()
          if (!isDeepStrictEqual(current, expected)) throw new Error('根回报的商队状态版本已变化')
        }
        return { runId, planId, status: completed.assessment.status === 'terminated' ? 'terminated' as const : 'completed' as const, completed }
      }
      if (progress.status === 'not-started') return { runId, planId, status: 'ready' as const }
      if (progress.status === 'paused' || progress.status === 'awaiting-review' || progress.status === 'review-ready' || progress.status === 'review-cancelled') {
        return { ...progress, runId, planId }
      }
      const scenes = progress.current ? await Promise.all((await collaboration.listSceneSetups(planId, progress.current.storyId)).map(async scene => {
        const [result, events, participants] = await Promise.all([
          collaboration.readSceneResult(scene), collaboration.listInteractionEvents(plan.id, scene.storyId, scene.sceneId),
          collaboration.listCharacterParticipationIds(plan.id, scene.storyId, scene.sceneId),
        ])
        const participation = await Promise.all(participants.map(id => collaboration.readCharacterParticipation(plan.id, scene.storyId, scene.sceneId, id)))
        const tail = events.at(-1)
        const dispatch = tail && await collaboration.readInteractionDispatch(tail)
        return { sceneId: scene.sceneId, order: scene.order, status: result?.status ?? 'pending', sequence: tail?.sequence ?? 0,
          participation: participation.map(item => ({ id: item.claim.request.participationId,
            characterId: item.claim.request.characterId, status: item.result?.outcome.status ?? 'pending' })),
          ...(dispatch ? { dispatchId: dispatch.record.participationId, dispatchStatus: dispatch.participation?.outcome.status ?? 'pending' } : {}),
        }
      })) : []
      const state = progress.current && execution?.scene.convoy
        ? await readManagedConvoyReceipt(records, runId, roots, world.worldId, plan.id, progress.current.storyId, execution.scene.convoy) : undefined
      return { runId, planId, status: 'needs-review' as const, current: progress.current, batch: progress.batch, state,
        reason: progress.reason, scenes, confirmed: progress.confirmed.map(item => item.result.storyId) }
    } catch (error) {
      return { runId, planId, status: 'blocked' as const, issue: evidenceIssue(error) }
    }
  }
  async function diagnose(runId: string) {
    lifecycle.signal.throwIfAborted()
    const result = await inspect(runId)
    const schedule = execution?.scene.schedule?.handle
    const latest = result.planId && schedule ? await schedule.latest() : undefined
    const slots = latest && schedule ? (await schedule.view()).slots.filter(slot => slot.runId === result.planId)
      .map(({ id, status, blocks, review }) => ({ id, status, blocks, review })) : undefined
    const view = { ...result, ...(slots?.length ? { schedule: slots } : {}) }
    return { ...view, version: runDigest(view) }
  }
  async function executionInputs(runId: string, active: AbortSignal) {
    const saved = await manifest(runId)
    if (!saved || !await readPlan(saved)) throw new Error('故事运行尚无已保存规划')
    requireCurrentConfiguration(saved)
    if (!execution) throw new Error('故事运行未装配场景执行')
    const convoy = execution.scene.convoy
    const worldProgress = execution.worldProgress?.(saved.planId, active) ?? (convoy ?
      execution.scene.schedule?.handle.progress(saved.planId, active) ??
        (await openStoryConvoyState(roots, { ...convoy, worldId: world.worldId, runId: saved.planId })).progress : undefined)
    const tree: StoryTreeOptions = { ...roots, ...director, limit: execution.limit, review: execution.review, worldObjectives: execution.worldObjectives, worldProgress,
      allowMapNeeds: execution.scene.map !== undefined,
      simulate: (input, signal) => runManagedScenes(records, runId, roots, binding, openDirectors(director), execution.scene, input, signal) }
    return { saved, tree, reviewOptions: { ...roots, now: execution.review?.now, worldProgress, worldObjectives: execution.worldObjectives } }
  }
  function managed(saved: StoryRunManifest, recover: boolean, signal: AbortSignal): ManagedStoryTree {
    return { rootStoryId: saved.rootStoryId, recover,
      async output<T>(key: string, input: unknown, schema: z.ZodType<T>, generate: () => Promise<T>) {
        const format = z.object({ input: storyRunDigestSchema, value: schema }).strict()
        const digest = runDigest({ planId: saved.planId, input })
        const output = await records.read(saved.runId, key, format)
        if (output) {
          if (output.input !== digest) throw new Error('保存的导演依据已变化')
          return output.value
        }
        const value = await generate()
        signal.throwIfAborted()
        return (await records.save(saved.runId, key, format, format.parse({ input: digest, value }))).value
      } }
  }
  function start(runId: string, selection: MaterialSelection, signal?: AbortSignal, previousRunId?: string) {
    const request = structuredClone(selection)
    return operate(runId, async active => {
      let previous: StoryRunManifest['previous']
      if (previousRunId !== undefined) {
        if (previousRunId === runId) throw new Error('下一轮需要新运行身份')
        const predecessor = await manifest(previousRunId)
        if (!predecessor || !await readPlan(predecessor)) throw new Error('上一轮没有已核对规划')
        const status = await inspect(previousRunId)
        if (status.status !== 'completed' && status.status !== 'terminated') throw new Error('上一轮尚未形成可核对的整轮结果')
        previous = { runId: previousRunId, result: runDigest(status.completed) }
      }
      const digest = runDigest({ request, previous })
      let saved = await manifest(runId)
      if (saved && saved.request !== digest) throw new Error('同一运行身份对应不同开始请求')
      if (saved) requireCurrentConfiguration(saved)
      if (!saved) {
        const input = await prepareStoryWorldInput(binding, request)
        active.throwIfAborted()
        saved = await records.save(runId, 'manifest', storyRunManifestSchema, {
          formatVersion: 1, runId, planId: randomUUID(), rootStoryId: randomUUID(), worldId: world.worldId, deliveryId,
          configuration, request: digest, input, ...(previous ? { previous } : {}),
        })
      }
      return await readPlan(saved) ?? await createStoryPlan(planning, openDirectors(planning), saved.input, active, saved.planId)
    }, signal)
  }
  return Object.freeze({
    diagnose,
    advance(runId: string, version: string, signal?: AbortSignal) {
      return operate(runId, async active => {
        const state = await diagnose(runId)
        if (state.version !== version) throw new Error('运行诊断版本已变化')
        if (state.status === 'planning') {
          const saved = await manifest(runId)
          if (!saved) throw new Error('规划意图已丢失')
          requireCurrentConfiguration(saved)
          await createStoryPlan(planning, openDirectors(planning), saved.input, active, saved.planId)
          return diagnose(runId)
        }
        if (state.status !== 'ready' && state.status !== 'paused' && state.status !== 'review-ready' && state.status !== 'needs-review') return state
        const { saved, tree } = await executionInputs(runId, active)
        await runStoryTree(tree, openDirectors(tree), saved.planId, active,
          state.status === 'paused' || state.status === 'review-ready' ? state.batch : undefined, managed(saved, state.status === 'needs-review', active))
        return diagnose(runId)
      }, signal)
    },
    submitReview(runId: string, batch: number, expected: StoryReviewIdentity, choice: StoryReviewChoice, signal?: AbortSignal) {
      return operate(runId, async active => {
        const { saved, reviewOptions } = await executionInputs(runId, active)
        return submitStoryReview(reviewOptions, saved.planId, batch, expected, choice)
      }, signal)
    },
    settleReview(runId: string, batch: number, expected: StoryReviewIdentity, signal?: AbortSignal) {
      return operate(runId, async active => {
        const { saved, reviewOptions } = await executionInputs(runId, active)
        return settleStoryReview(reviewOptions, saved.planId, batch, expected)
      }, signal)
    },
    refreshReview(runId: string, batch: number, expected: StoryReviewIdentity, signal?: AbortSignal) {
      return operate(runId, async active => {
        const { saved, reviewOptions } = await executionInputs(runId, active)
        return refreshStoryReview({ ...reviewOptions, propose: execution?.review?.propose }, saved.planId, batch, expected)
      }, signal)
    },
    async read(runId: string) {
      lifecycle.signal.throwIfAborted()
      const saved = await manifest(runId)
      if (!saved) return undefined
      return { manifest: saved, plan: await readPlan(saved) }
    },
    start(runId: string, selection: MaterialSelection, signal?: AbortSignal) { return start(runId, selection, signal) },
    startNext(previousRunId: string, runId: string, selection: MaterialSelection, signal?: AbortSignal) {
      return start(runId, selection, signal, previousRunId)
    },
    close() {
      return closing ??= (async () => {
        lifecycle.abort(new Error('故事运行服务已关闭'))
        await Promise.allSettled(operations.values())
        owners.delete(records.root)
      })()
    },
  })
}
