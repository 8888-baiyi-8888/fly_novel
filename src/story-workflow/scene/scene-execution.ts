import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import { openStoryRunRecords } from '../legacy/run/run-records.js'
import { bindSceneExecutionRecords, sideGateOutcomeSchema, sideGateRequestSchema } from './scene-execution-records.js'
import { loadSceneContext, readSceneRuntimeClaim, type SceneRuntimeTask } from './scene-runtime.js'

type Roots = Parameters<typeof loadSceneContext>[0]
export type SceneChangeRequest = z.input<typeof sideGateRequestSchema>
type SceneChangeOutcome = z.output<typeof sideGateOutcomeSchema>
type ExecutionRecords = ReturnType<typeof bindSceneExecutionRecords>

export interface SceneExecutionOptions {
  /** 核对本场的开门证据。只读检查，执行器负责保存场景变化。 */
  readonly confirmSideGate?: (scene: SceneRuntimeTask, evidenceRef: string) => Promise<SceneChangeOutcome>
}

async function readExecutionState(records: ExecutionRecords) {
  const entries = await records.read()
  const changes = new Map<string, { request: SceneChangeRequest; outcome?: SceneChangeOutcome }>()
  let pending: string | undefined
  for (const { event } of entries) {
    if (event.kind === 'change-request') {
      const { request } = event
      if (pending || changes.has(request.requestId)) throw new Error('场景变更请求顺序无效')
      changes.set(request.requestId, { request })
      pending = request.requestId
    } else {
      const change = changes.get(event.requestId)
      if (!change || pending !== event.requestId) throw new Error('场景变更结果缺少对应请求')
      change.outcome = event.outcome
      pending = undefined
    }
  }
  const confirmed = [...changes.values()].flatMap(({ request, outcome }) =>
    outcome?.status === 'confirmed' ? [{ request, basis: outcome.basis }] : [])
  return { changes, confirmed, pending, last: entries.at(-1) }
}

/** 绑定已领取的单场。提供确认函数时允许提交本场开门请求。 */
export async function openSceneExecution(roots: Roots, scope: SceneRuntimeTask, { confirmSideGate }: SceneExecutionOptions = {}) {
  const { runId, storyId, sceneId } = scope
  const scene = { runId, storyId, sceneId }
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  const records = await openStoryRunRecords(storyRoots.collaborationRoot, [storyRoots.planRoot, ...storyRoots.protectedRoots])

  async function load(expectedSessionId?: string) {
    const { store, context } = await loadSceneContext(storyRoots, scene)
    const claim = await readSceneRuntimeClaim(records, context)
    if (!claim) throw new Error('场景尚未被 Scene Runtime 领取')
    if (expectedSessionId !== undefined && claim.sessionId !== expectedSessionId) throw new Error('场景执行的导演 Session 已变化')
    return { store, setup: context.setup, sessionId: claim.sessionId }
  }

  const { sessionId } = await load()
  const executionRecords = bindSceneExecutionRecords(records, { ...scene, sessionId })
  return Object.freeze({
    async inspect() {
      const current = await load(sessionId)
      const state = await readExecutionState(executionRecords)
      const result = await current.store.readSceneResult(current.setup)
      return { setup: current.setup, sessionId, status: result?.status ?? 'pending' as const, result,
        confirmedChanges: state.confirmed, pendingChange: state.pending }
    },
    async submitChange(input: SceneChangeRequest) {
      if (!confirmSideGate) throw new Error('调用方无权提交场景变更')
      const request = sideGateRequestSchema.parse(input)
      for (;;) {
        const current = await load(sessionId)
        const state = await readExecutionState(executionRecords)
        const existing = state.changes.get(request.requestId)
        if (existing) {
          if (!isDeepStrictEqual(existing.request, request)) throw new Error('场景变更请求 ID 已绑定不同内容')
          return existing.outcome ?? { status: 'pending-verification' as const, requestId: request.requestId }
        }
        if (await current.store.readSceneResult(current.setup)) throw new Error('场景已有结果，不能提交变更')
        if (state.pending) return { status: 'pending-verification' as const, requestId: state.pending }
        if (state.confirmed.length) throw new Error('本场侧门已确认打开')
        if (await executionRecords.publish(state.last, { kind: 'change-request', request })) break
      }
      const state = await readExecutionState(executionRecords)
      const outcome = sideGateOutcomeSchema.parse(await confirmSideGate({ ...scene }, request.evidenceRef))
      if (!await executionRecords.publish(state.last, { kind: 'change-outcome', requestId: request.requestId, outcome })) {
        throw new Error('场景变更结果发布冲突')
      }
      return outcome
    },
  })
}
