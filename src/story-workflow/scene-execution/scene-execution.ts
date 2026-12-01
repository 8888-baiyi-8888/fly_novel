import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import { openStoryRunRecords, runDigest } from '../run/run-records.js'
import type { SceneResultInput, SceneResultRecord } from '../records/scene-record-formats.js'
import { bindSceneExecutionRecords, changeOutcomeSchema, changeRequestSchema, endRequestSchema, type ExecutionEvent } from './scene-execution-records.js'
import { loadSceneContext, readSceneRuntimeClaim, type SceneRuntimeTask } from '../scene-runtime/scene-runtime.js'

type Roots = Parameters<typeof loadSceneContext>[0]
export type SceneChangeRequest = z.input<typeof changeRequestSchema>
export type SceneEndRequest = z.input<typeof endRequestSchema>
export type SceneChangeOutcome = z.output<typeof changeOutcomeSchema>
type ExecutionRecords = ReturnType<typeof bindSceneExecutionRecords>
type SettlementRequest = Extract<ExecutionEvent, { kind: 'settlement-request' }>

export type SceneOperationHandler = (scene: Readonly<SceneRuntimeTask>, request: Readonly<SceneChangeRequest>) => Promise<SceneChangeOutcome>

export interface SceneExecutionOptions {
  /** 可信装配授权给本场的操作。处理器校验自己的输入并返回实际结果。 */
  readonly operations?: ReadonlyMap<string, SceneOperationHandler>
  readonly allowSettlement?: boolean
}

async function readExecutionState(records: ExecutionRecords) {
  const entries = await records.read()
  const changes = new Map<string, { request: SceneChangeRequest; outcome?: SceneChangeOutcome }>()
  let pending: string | undefined
  let settlement: SettlementRequest | undefined
  let resultDigest: string | undefined
  for (const { event } of entries) {
    if (event.kind === 'change-request') {
      const { request } = event
      if (settlement || pending || changes.has(request.requestId)) throw new Error('场景变更请求顺序无效')
      changes.set(request.requestId, { request })
      pending = request.requestId
    } else if (event.kind === 'change-outcome') {
      const change = changes.get(event.requestId)
      if (!change || pending !== event.requestId) throw new Error('场景变更结果缺少对应请求')
      change.outcome = event.outcome
      pending = undefined
    } else if (event.kind === 'settlement-request') {
      if (pending || settlement || changes.has(event.request.requestId)) throw new Error('场景结算请求顺序无效')
      settlement = event
    } else {
      if (!settlement || resultDigest || settlement.request.requestId !== event.requestId) throw new Error('场景结算结果缺少对应请求')
      resultDigest = event.resultDigest
    }
  }
  const confirmed = [...changes.values()].flatMap(({ request, outcome }) =>
    outcome?.status === 'completed' ? [{ request, outcome }] : [])
  if (settlement && !isDeepStrictEqual(settlement.result, buildResult(confirmed, settlement.request))) {
    throw new Error('场景结算请求与已确认变化不匹配')
  }
  return { changes, confirmed, pending, settlement, resultDigest, last: entries.at(-1) }
}

function buildResult(
  confirmed: readonly { request: SceneChangeRequest; outcome: Extract<SceneChangeOutcome, { status: 'completed' }> }[],
  request: SettlementRequest['request'],
): SceneResultInput {
  const changes = confirmed.flatMap(({ outcome }) => outcome.changes)
  return {
    status: request.terminated ? 'terminated' : 'completed',
    simulation: {
      kind: 'simulation',
      summary: changes.length ? `本场已确认 ${changes.length} 项变化。` : '本场没有已确认的场景变更。',
      changes,
      unresolved: request.unresolved,
      evidence: confirmed.length ? `场景变更请求 ${confirmed.map(change => change.request.requestId).join('、')}` : '本场结束请求',
    },
  }
}

function verifySettlement(state: Awaited<ReturnType<typeof readExecutionState>>, result: SceneResultRecord | undefined) {
  if (state.resultDigest && (!result || runDigest(result) !== state.resultDigest)) throw new Error('场景结果与结算回执不匹配')
  if (state.settlement && result && (result.formatVersion !== 1 ||
    !isDeepStrictEqual({ status: result.status, simulation: result.simulation }, state.settlement.result))) {
    throw new Error('场景结果与结算请求不匹配')
  }
}

/** 绑定已领取的单场，只授予可信调用方显式开启的写操作。 */
export async function openSceneExecution(roots: Roots, scope: SceneRuntimeTask, { operations, allowSettlement }: SceneExecutionOptions = {}) {
  const { runId, storyId, sceneId } = scope
  const scene = { runId, storyId, sceneId }
  const handlers = new Map(operations)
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
      verifySettlement(state, result)
      return { setup: current.setup, sessionId, status: result?.status ?? 'pending' as const, result,
        operationResults: [...state.changes.values()].flatMap(({ request, outcome }) => outcome ? [{ request, outcome }] : []),
        pendingChange: state.pending,
        pendingSettlement: result ? undefined : state.settlement?.request.requestId }
    },
    /** 由持有场景执行权的 Manager 核对并续写已冻结的结算。 */
    async recoverSettlement(signal?: AbortSignal) {
      if (!allowSettlement) throw new Error('调用方无权请求场景结算')
      for (;;) {
        const current = await load(sessionId)
        const state = await readExecutionState(executionRecords)
        const result = await current.store.readSceneResult(current.setup)
        verifySettlement(state, result)
        if (!state.settlement || state.resultDigest) return result
        if (!result) {
          signal?.throwIfAborted()
          await current.store.saveSceneResult(runId, storyId, sceneId, state.settlement.result)
          continue
        }
        await current.store.syncSubstoryDocument(runId, storyId)
        if (await executionRecords.publish(state.last, { kind: 'settlement-outcome', requestId: state.settlement.request.requestId, resultDigest: runDigest(result) })) return result
      }
    },
    async submitChange(input: SceneChangeRequest) {
      const request = changeRequestSchema.parse(input)
      const execute = handlers.get(request.operation)
      if (!execute) throw new Error(`本场无权执行场景操作：${request.operation}`)
      for (;;) {
        const current = await load(sessionId)
        const state = await readExecutionState(executionRecords)
        const existing = state.changes.get(request.requestId)
        if (existing) {
          if (!isDeepStrictEqual(existing.request, request)) throw new Error('场景变更请求 ID 已绑定不同内容')
          return existing.outcome ?? { status: 'pending-verification' as const, requestId: request.requestId }
        }
        if (state.settlement?.request.requestId === request.requestId) throw new Error('场景结算请求已使用此 ID')
        if (await current.store.readSceneResult(current.setup)) throw new Error('场景已有结果，不能提交变更')
        if (state.settlement) throw new Error('场景结算已领取，不能提交变更')
        if (state.pending) return { status: 'pending-verification' as const, requestId: state.pending }
        const intent = await executionRecords.publish(state.last, { kind: 'change-request', request })
        if (!intent) continue
        const outcome = changeOutcomeSchema.parse(await execute({ ...scene }, { ...request }))
        if (!await executionRecords.publish(intent, { kind: 'change-outcome', requestId: request.requestId, outcome })) {
          throw new Error('场景变更结果发布冲突')
        }
        return outcome
      }
    },
    async requestEnd(input: SceneEndRequest, signal?: AbortSignal) {
      if (!allowSettlement) throw new Error('调用方无权请求场景结算')
      const request = endRequestSchema.parse(input)
      let wroteResult = false
      for (;;) {
        const current = await load(sessionId)
        const state = await readExecutionState(executionRecords)
        const result = await current.store.readSceneResult(current.setup)
        verifySettlement(state, result)
        if (state.settlement) {
          if (!isDeepStrictEqual(state.settlement.request, request)) throw new Error('场景已接受不同的结算请求')
          if (!result) return { status: 'pending-verification' as const, reason: 'settlement-result-missing' as const, requestId: request.requestId }
          if (!state.resultDigest) {
            if (!wroteResult) await current.store.syncSubstoryDocument(runId, storyId)
            if (!await executionRecords.publish(state.last, { kind: 'settlement-outcome', requestId: request.requestId, resultDigest: runDigest(result) })) continue
          }
          return { status: 'settled' as const, result }
        }
        if (state.changes.has(request.requestId)) throw new Error('场景变更请求已使用此 ID')
        if (result) throw new Error('场景已有结果，不能重复结算')
        if (state.pending) return { status: 'needs-completion' as const, reason: 'change-result-missing' as const, requestId: state.pending }
        const candidate = buildResult(state.confirmed, request)
        signal?.throwIfAborted()
        if (await executionRecords.publish(state.last, { kind: 'settlement-request', request, result: candidate })) {
          signal?.throwIfAborted()
          await current.store.saveSceneResult(runId, storyId, sceneId, candidate)
          wroteResult = true
        }
      }
    },
  })
}
