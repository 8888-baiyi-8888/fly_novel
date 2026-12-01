import { randomUUID } from 'node:crypto'
import { LlmError } from '@fly-novel/llm'
import { z } from 'zod'
import { openStoryRunRecords, runDigest } from '../run/run-records.js'
import { PlanStore } from '../records/story-store.js'
import { openStory } from '../story-execution/story-query.js'
import { sceneSetupInputSchema, type SceneResultRecord } from '../records/scene-record-formats.js'
import { openSceneExecution, type SceneEndRequest } from '../scene-execution/scene-execution.js'
import { claimSceneRuntime, loadSceneContext, readSceneRuntimeClaim, type SceneRuntimeOptions, type SceneRuntimeTask } from '../scene-runtime/scene-runtime.js'
import { currentRunOwner, readRunOwner, runOwnerSchema } from '../run/run-owner.js'
import { withSceneCharacterPermit, type SceneCharacterPermit } from '../scene-runtime/scene-schedule-context.js'
import { SceneRecoveryBlocked, SceneRuntimeCleanupError } from './scene-recovery-errors.js'

type Roots = Parameters<typeof openStory>[0]
type StoryTask = Pick<SceneRuntimeTask, 'runId' | 'storyId'>
type SceneProgress = 'cancelled' | 'failed'
const exitSchema = z.object({ sceneId: z.string().min(1).optional(), status: z.enum(['cancelled', 'failed', 'released', 'cleanup-unknown']) }).strict()
const sessionSchema = z.object({ sessionId: z.string().regex(/^scene-director-[0-9a-f-]{36}$/) }).strict()
const settlementSchema = z.object({ unresolved: z.array(z.string().trim().min(1).max(2000)).max(32) }).strict()
export const sceneContinuationSchema = z.object({
  remaining: z.array(z.string().trim().min(1).max(2000)).max(32),
  next: sceneSetupInputSchema.omit({ order: true }).optional(),
}).strict().refine(plan => Boolean(plan.next) === (plan.remaining.length > 0), '有剩余场景时必须细化下一场')
type Continuation = z.infer<typeof sceneContinuationSchema>
const handoffSchema = z.object({ previous: z.string().length(64).nullable(), plan: sceneContinuationSchema }).strict()
const permitReceiptSchema = z.object({ resultDigest: z.string().length(64) }).strict()

export interface SceneContinuationContext extends StoryTask {
  readonly task: Awaited<ReturnType<typeof openStory>>['node']['task']
  readonly preparation: string
  readonly remaining: readonly string[]
  readonly results: readonly SceneResultRecord[]
  readonly directorSessionId?: string
  readonly adjustments?: readonly { reason: string; direction: string }[]
}

export interface SceneRuntimeManagerOptions extends SceneRuntimeOptions {
  /** 只读核对导演 Session 最近一轮。不存在时返回 missing。 */
  readonly inspectDirector: (sessionId: string, scene: Readonly<SceneRuntimeTask>) => Promise<'missing' | 'incomplete' | 'returned'>
  /** 只读核对中断导演会话中尚无可靠回执的调用。 */
  readonly inspectRecovery?: (sessionId: string, scene: Readonly<SceneRuntimeTask>) => Promise<{ reference: string; reason: string } | undefined>
  /** 场景导演初始化场景列表，或按已有结算修订列表并细化下一场。 */
  readonly planNext: (context: Readonly<SceneContinuationContext>, signal?: AbortSignal) => Promise<Continuation>
  /** 可选的排期或前置授权检查。未放行时返回具体原因。 */
  readonly checkPermit?: (scene: Readonly<SceneRuntimeTask>, previous: readonly SceneResultRecord[]) => Promise<string | undefined>
  /** 排期方包住导演和结算。若场景已结算但尚缺排期回执，重入时须核对并续写排期。 */
  readonly withScenePermit?: (scene: Readonly<SceneRuntimeTask>,
    run: (signal?: AbortSignal, permit?: SceneCharacterPermit) => Promise<SceneResultRecord>,
    signal?: AbortSignal) => Promise<SceneResultRecord>
  /** 读取业务侧已保存的剧情未决事项。 */
  readonly unresolved?: (scene: Readonly<SceneRuntimeTask>) => Promise<NonNullable<SceneEndRequest['unresolved']>>
  /** 读取故事侧已经保存且决定终止当前场景的上级裁决。 */
  readonly isTerminated?: (scene: Readonly<SceneRuntimeTask>) => Promise<boolean>
  /** 读取上级 Agent 已保存的调整，供同一子故事的场景导演采用。 */
  readonly readAdjustments?: () => readonly { reason: string; direction: string }[]
}

type SceneInspectionOptions = Pick<SceneRuntimeManagerOptions, 'sessionRoot' | 'inspectDirector' | 'inspectRecovery' | 'checkPermit'>
const managedKey = (sceneId: string) => `scene-manager.${sceneId}.session`
const returnedKey = (sceneId: string) => `scene-manager.${sceneId}.returned`
const permitKey = (sceneId: string) => `scene-manager.${sceneId}.permit`
const blocked = (reference: string, reason: string) => ({ status: 'needs-verification' as const, reference, reason })

async function openSceneRuntimeAccess(roots: Roots, { sessionRoot, inspectDirector, inspectRecovery, checkPermit }: SceneInspectionOptions,
  requirePermitReceipt: boolean) {
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  await PlanStore.open(sessionRoot, [storyRoots.planRoot, storyRoots.collaborationRoot, ...storyRoots.protectedRoots])
  const records = await openStoryRunRecords(storyRoots.collaborationRoot, [storyRoots.planRoot, ...storyRoots.protectedRoots, sessionRoot])

  async function readOwnership({ runId, storyId }: StoryTask, sceneId?: string) {
    let lastExit: SceneProgress | undefined
    for (let number = 1; ; number++) {
      const key = `scene-manager.${storyId}.attempt.${number}`
      const owner = await records.read(runId, key, runOwnerSchema)
      if (!owner) return { key, lastExit, status: 'available' as const }
      const exit = await records.read(runId, `${key}.exit`, exitSchema)
      if (exit) {
        if (exit.status === 'cleanup-unknown' && readRunOwner(owner) !== 'exited') return { key, lastExit, status: 'unknown' as const }
        if (exit.sceneId === sceneId && (exit.status === 'cancelled' || exit.status === 'failed')) lastExit = exit.status
      } else {
        const status = readRunOwner(owner)
        if (status !== 'exited') return { key, lastExit, status }
      }
    }
  }

  async function readClaim(scene: SceneRuntimeTask, loaded: Awaited<ReturnType<typeof loadSceneContext>>) {
    const claim = await readSceneRuntimeClaim(records, loaded.context)
    const managed = await records.read(scene.runId, managedKey(scene.sceneId), sessionSchema)
    return { managed, claim }
  }

  async function inspectScene(scene: SceneRuntimeTask) {
    const { runId, storyId, sceneId } = scene
    const loaded = await loadSceneContext(storyRoots, scene)
    const { managed, claim } = await readClaim(scene, loaded)
    const execution = claim && await (await openSceneExecution(storyRoots, scene)).inspect()
    const result = execution ? execution.result : await loaded.store.readSceneResult(loaded.context.setup)
    if (result?.status === 'unresolved') return blocked(sceneId, '现有场景结果尚未结算')
    if (result) {
      const reference = permitKey(sceneId)
      const receipt = await records.read(runId, reference, permitReceiptSchema)
      if (receipt && receipt.resultDigest !== runDigest(result)) return blocked(reference, '排期结算回执与本场记录不匹配')
      if (!receipt && requirePermitReceipt) return blocked(reference, '场景已结算，等待核对排期回执')
      return { status: 'settled' as const, result }
    }
    if (claim && managed?.sessionId !== claim.sessionId) return blocked(sceneId, '场景已由其他运行入口领取')
    const owner = await readOwnership(scene, sceneId)
    if (owner.status === 'running') return { status: 'running' as const }
    if (owner.status === 'unknown') return blocked(owner.key, '无法确认原执行者已经退出')
    if (execution && execution.pendingChange) return blocked(execution.pendingChange, '场景操作结果需要按原请求核查')
    if (claim && !execution?.pendingSettlement && await inspectDirector(claim.sessionId, scene) === 'incomplete') {
      const unavailable = await inspectRecovery?.(claim.sessionId, scene)
      if (unavailable) return blocked(unavailable.reference, unavailable.reason)
    }
    const scenes = await loaded.store.listSceneSetups(runId, storyId)
    const prior: SceneResultRecord[] = []
    for (const setup of scenes) {
      if (setup.order >= loaded.context.setup.order) break
      const result = await loaded.store.readSceneResult(setup)
      if (!result || result.status === 'unresolved') return { status: 'blocked' as const, reason: `前置场景尚未结算：${setup.sceneId}` }
      prior.push(result)
    }
    if (prior.length !== loaded.context.setup.order - 1) return blocked(sceneId, '场景顺序不连续')
    const denied = await checkPermit?.(scene, prior)
    if (denied) return { status: 'blocked' as const, reason: denied }
    if (owner.lastExit) return { status: owner.lastExit, sessionId: managed?.sessionId }
    return managed ? { status: 'continuable' as const, sessionId: managed.sessionId } : { status: 'ready' as const }
  }

  return { storyRoots, records, readOwnership, readClaim, inspectScene }
}

/** 只读打开场景诊断，无须装配会运行模型或写入排期的回调。 */
export async function openSceneRuntimeInspector(roots: Roots, options: SceneInspectionOptions & { requirePermitReceipt?: boolean }) {
  const { inspectScene } = await openSceneRuntimeAccess(roots, options, options.requirePermitReceipt ?? false)
  return inspectScene
}

export async function openSceneRuntimeManager(roots: Roots, options: SceneRuntimeManagerOptions) {
  const { runDirector, inspectDirector, planNext, checkPermit, withScenePermit, unresolved, isTerminated, readAdjustments } = options
  const { storyRoots, records, readOwnership, readClaim, inspectScene } = await openSceneRuntimeAccess(roots, options, Boolean(withScenePermit))

  async function runScene(scene: SceneRuntimeTask, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const { runId, sceneId } = scene
    const loaded = await loadSceneContext(storyRoots, scene)
    const { managed, claim } = await readClaim(scene, loaded)
    if (claim && managed?.sessionId !== claim.sessionId) throw new SceneRecoveryBlocked(sceneId, '场景已由其他运行入口领取')
    signal?.throwIfAborted()
    const { sessionId } = managed ?? await records.save(runId, managedKey(sceneId), sessionSchema, { sessionId: `scene-director-${randomUUID()}` })
    if (!claim && !await claimSceneRuntime(records, loaded.context, sessionId)) {
      throw new SceneRecoveryBlocked(sceneId, '场景已由其他运行入口领取')
    }
    const execution = await openSceneExecution(storyRoots, scene, { allowSettlement: true })
    const existing = await execution.recoverSettlement(signal)
    if (existing) return existing
    const stage = await inspectDirector(sessionId, scene)
    const returned = await records.read(runId, returnedKey(sceneId), sessionSchema)
    if (returned && returned.sessionId !== sessionId) throw new Error('导演退出记录与场景会话不匹配')
    if (!await isTerminated?.(scene) && !returned && stage !== 'returned') {
      signal?.throwIfAborted()
      const prompt = stage === 'missing'
        ? `只演绎当前场景。以本场处境和准备内容为本轮任务范围。结束时写出本场获得的结果，供结算后的计划轮安排下一场。场景设置与故事任务：${JSON.stringify(loaded.context)}`
        : '继续当前场景。以已有对话和已保存的工具结果为准，完成本场演绎。结束时写出本场获得的结果，供结算后的计划轮安排下一场。'
      const adjustments = readAdjustments?.()
      const guidance = adjustments?.length ? `\n已保存的上级调整：${JSON.stringify(adjustments)}` : ''
      try {
        await runDirector(sessionId, prompt + guidance, signal, scene, stage === 'incomplete')
        await records.save(runId, returnedKey(sceneId), sessionSchema, { sessionId })
      } catch (error) {
        if (signal?.aborted || !(error instanceof LlmError) || error.code !== 'ABORTED' || !await isTerminated?.(scene)) throw error
      }
    }
    const terminated = await isTerminated?.(scene)
    const { pendingChange } = await execution.inspect()
    if (pendingChange) throw new SceneRecoveryBlocked(pendingChange, '场景操作结果需要按原请求核查')
    signal?.throwIfAborted()
    const input = await records.read(runId, `scene-manager.${sceneId}.settlement`, settlementSchema) ??
      await records.save(runId, `scene-manager.${sceneId}.settlement`, settlementSchema, { unresolved: await unresolved?.(scene) ?? [] })
    signal?.throwIfAborted()
    const result = await execution.requestEnd({ requestId: sessionId.slice('scene-director-'.length), ...input, ...(terminated ? { terminated: true } : {}) }, signal)
    if (result.status !== 'settled') throw new SceneRecoveryBlocked(result.requestId, result.reason)
    return result.result
  }

  return Object.freeze({
    inspect: inspectScene,
    async run(task: StoryTask, signal?: AbortSignal) {
      signal?.throwIfAborted()
      const { runId, storyId } = task
      const story = await openStory(storyRoots, runId, storyId)
      if (story.decision?.kind !== 'direct') throw new Error('场景任务须归属直接演绎的故事')
      const { key, status } = await readOwnership(task)
      if (status === 'running') return { status } as const
      if (status === 'unknown') return blocked(key, '无法确认原执行者已经退出')
      if (!await records.publish(runId, key, runOwnerSchema, currentRunOwner())) return { status: 'running' as const }
      let sceneId: string | undefined
      let exit: z.infer<typeof exitSchema>['status'] = 'released'
      let failure: { error: unknown } | undefined
      const results: SceneResultRecord[] = []
      let remaining: readonly string[] = []
      try {
        for (let order = 1; ; order++) {
          signal?.throwIfAborted()
          sceneId = undefined
          const previous = results.length ? runDigest(results.at(-1)) : null
          const planKey = `scene-manager.${storyId}.handoff.${order}`
          let handoff = await records.read(runId, planKey, handoffSchema)
          const setups = await story.store.listSceneSetups(runId, storyId)
          if (setups.some((setup, index) => setup.order !== index + 1)) throw new Error('场景顺序不连续')
          const existing = setups[order - 1]
          if (!handoff && !existing) {
            const last = results.at(-1)
            const director = last && await records.read(runId, managedKey(last.sceneId), sessionSchema)
            const adjustments = readAdjustments?.()
            const context = { runId, storyId, task: story.node.task, preparation: story.decision.preparation,
              remaining, results: [...results], directorSessionId: director?.sessionId, ...(adjustments?.length ? { adjustments } : {}) }
            const plan = sceneContinuationSchema.parse(await planNext(context, signal))
            signal?.throwIfAborted()
            if (!plan.next && !results.length) throw new Error('场景导演必须为直接演绎的故事安排首场')
            handoff = await records.save(runId, planKey, handoffSchema, { previous, plan })
          }
          if (handoff && handoff.previous !== previous) throw new Error('后续场景安排的前场结算不匹配')
          if (handoff && !handoff.plan.next) {
            if (existing) throw new Error('场景结束决定与已有场景设置冲突')
            return { status: 'completed' as const, results }
          }
          const planned = handoff?.plan.next
          if (handoff && planned) remaining = handoff.plan.remaining.slice(1)
          if (planned && !existing) {
            signal?.throwIfAborted()
            const input = { ...planned, order }
            await story.store.saveSceneSetup({ ...task, ...input })
          }
          const setup = existing ?? (await story.store.listSceneSetups(runId, storyId)).find(scene => scene.order === order)
          if (!setup || (planned && (setup.situation !== planned.situation || setup.preparation !== planned.preparation))) {
            throw new Error('场景设置与已保存安排不匹配')
          }
          sceneId = setup.sceneId
          const scene = { runId, storyId, sceneId }
          const saved = await story.store.readSceneResult(setup)
          if (saved?.status === 'unresolved') return blocked(sceneId, '现有场景结果尚未结算')
          if (!saved) {
            const denied = await checkPermit?.(scene, [...results])
            signal?.throwIfAborted()
            if (denied) return { status: 'blocked' as const, reason: denied, scene }
          }
          const continueScene = (permitSignal?: AbortSignal, permit?: SceneCharacterPermit) => withSceneCharacterPermit(permit, async () => {
            if (!saved) {
              const activeSignal = permitSignal && signal ? AbortSignal.any([permitSignal, signal]) : permitSignal ?? signal
              return runScene(scene, activeSignal)
            }
            const { claim } = await readClaim(scene, await loadSceneContext(storyRoots, scene))
            return claim ? await (await openSceneExecution(storyRoots, scene, { allowSettlement: true })).recoverSettlement() ?? saved : saved
          })
          if (withScenePermit) {
            const receiptKey = permitKey(sceneId)
            const receipt = await records.read(runId, receiptKey, permitReceiptSchema)
            if (!receipt) {
              const result = await withScenePermit(scene, continueScene, signal)
              const persisted = await story.store.readSceneResult(setup)
              if (!persisted || runDigest(persisted) !== runDigest(result)) throw new Error('排期返回的结算与本场记录不匹配')
              await records.save(runId, receiptKey, permitReceiptSchema, { resultDigest: runDigest(persisted) })
              results.push(persisted)
              if (persisted.status === 'terminated') return { status: 'completed' as const, results }
              continue
            }
            if (!saved || receipt.resultDigest !== runDigest(saved)) throw new Error('排期结算回执与本场记录不匹配')
          }
          const result = await continueScene()
          results.push(result)
          if (result.status === 'terminated') return { status: 'completed' as const, results }
        }
      } catch (error) {
        if (error instanceof SceneRecoveryBlocked) return blocked(error.reference, error.message)
        failure = { error }
        if (error instanceof SceneRuntimeCleanupError) exit = 'cleanup-unknown'
        else if (signal?.aborted && error === signal.reason ||
          error instanceof LlmError && error.code === 'ABORTED' || error instanceof DOMException && error.name === 'AbortError') exit = 'cancelled'
        else exit = 'failed'
        throw error
      } finally {
        try { await records.save(runId, `${key}.exit`, exitSchema, { sceneId, status: exit }) }
        catch (error) {
          if (failure) throw new AggregateError([failure.error, error], '场景执行和退出记录写入失败')
          throw error
        }
      }
    },
  })
}
