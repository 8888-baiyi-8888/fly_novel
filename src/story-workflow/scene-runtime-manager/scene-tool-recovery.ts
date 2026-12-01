import type { ToolCallBlock } from '@fly-novel/llm'
import type { SessionEvent } from '@fly-novel/session'
import { z } from 'zod'
import { openStoryRunRecords, runDigest } from '../run/run-records.js'
import { sceneCharacterOperation, sceneCharacterRequestId } from '../scene-execution/scene-character-interaction.js'
import { openSceneExecution } from '../scene-execution/scene-execution.js'
import { SceneRecoveryBlocked } from './scene-recovery-errors.js'
import type { SceneRuntimeTask } from '../scene-runtime/scene-runtime.js'

export interface SceneToolCall {
  readonly sessionId: string
  readonly turn: number
  readonly step: number
  readonly callId: string
  readonly name: string
  readonly arguments: string
}

const resultSchema = z.object({ text: z.string(), isError: z.boolean() }).strict()
type RecoveredResult = z.infer<typeof resultSchema>
type PendingCall = { call: ToolCallBlock; turn: number; step: number; started: boolean }
const attemptSchema = z.object({ digest: z.string().length(64) }).strict()
type History = { events: readonly SessionEvent[]; checkpointed: boolean }
type RecoverWorld = (identity: SceneToolCall) => Promise<RecoveredResult | undefined>

function incompleteCalls(events: readonly SessionEvent[], checkpointed: boolean) {
  const calls = new Map<string, PendingCall>()
  const key = (turn: number, step: number, id: string) => JSON.stringify([turn, step, id])
  for (const event of events) {
    if (event.type === 'assistant/message') {
      const { turn, step } = event.data
      for (const call of event.data.message.content) {
        if (call.type === 'tool-call') calls.set(key(turn, step, call.id), { call, turn, step, started: !checkpointed })
      }
    } else if (event.type === 'tool/call') {
      const call = calls.get(key(event.data.turn, event.data.step, event.data.callId))
      if (call) call.started = true
    } else if (event.type === 'tool/result') {
      const { turn, step, message, error } = event.data
      const id = key(turn, step, message.source.callId)
      const call = calls.get(id)
      if (!call) continue
      if (error?.code === 'TOOL_NOT_STARTED' || error?.code === 'ABORTED_BEFORE_DISPATCH') call.started = false
      else if (error?.code === 'TOOL_OUTCOME_UNKNOWN' || error?.code === 'ABORTED') call.started = true
      else calls.delete(id)
    }
  }
  return [...calls.values()]
}

async function* readRecovery(
  roots: Parameters<typeof openSceneExecution>[0], scene: SceneRuntimeTask, sessionId: string,
  history: History, recoverWorld?: RecoverWorld,
) {
  const calls = incompleteCalls(history.events, history.checkpointed)
  if (!calls.length) return
  const records = await openStoryRunRecords(roots.collaborationRoot, [roots.planRoot, ...roots.protectedRoots])
  const execution = await openSceneExecution(roots, scene)
  const state = await execution.inspect()
  for (const { call, turn, step, started } of calls) {
    const identity = { sessionId, turn, step, callId: call.id, name: call.name, arguments: call.arguments }
    const key = `scene-tool-recovery.${runDigest([scene, sessionId, turn, step, call.id])}`
    const digest = runDigest(identity)
    const attempt = await records.read(scene.runId, `${key}.start`, attemptSchema)
    if (attempt && attempt.digest !== digest) throw new Error('恢复工具的参数与原调用不匹配')
    let result = await records.read(scene.runId, `${key}.result`, resultSchema)
    const requestId = call.name === sceneCharacterOperation ? sceneCharacterRequestId(scene, sessionId, identity) : undefined
    if (!result && requestId) {
      const operation = state.operationResults.find(item => item.request.requestId === requestId)
      if (operation?.outcome.status === 'completed') result = { text: z.string().parse(operation.outcome.result), isError: false }
      if (operation?.outcome.status === 'rejected') result = { text: operation.outcome.reason, isError: true }
    }
    if (!result && !requestId && (started || attempt)) result = await recoverWorld?.(identity)
    const blocked = !result && (started || attempt || state.pendingChange)
      ? new SceneRecoveryBlocked(requestId ?? `${sessionId}:${turn}:${step}:${call.id}`, `工具 ${call.name} 的执行结果需要核查`)
      : undefined
    yield { result, call, identity, key, digest, blocked, records }
  }
}

/** 只读查找目前缺少可核对结果的调用。 */
export async function inspectSceneToolRecovery(
  roots: Parameters<typeof openSceneExecution>[0], scene: SceneRuntimeTask, sessionId: string, history: History, recoverWorld?: RecoverWorld,
) {
  for await (const { blocked } of readRecovery(roots, scene, sessionId, history, recoverWorld)) {
    if (blocked) return { reference: blocked.reference, reason: blocked.message }
  }
}

/** 只恢复原调用。完成结果从业务记录取得，未开始的调用在重新分派前独占登记。 */
export async function recoverSceneToolCalls(
  roots: Parameters<typeof openSceneExecution>[0], scene: SceneRuntimeTask, sessionId: string, history: History,
  dispatch: (call: ToolCallBlock, identity: SceneToolCall) => Promise<RecoveredResult>,
  recoverWorld: RecoverWorld | undefined, signal: AbortSignal,
) {
  const recovered = []
  for await (const entry of readRecovery(roots, scene, sessionId, history, recoverWorld)) {
    signal.throwIfAborted()
    const { call, identity, key, digest, blocked, records } = entry
    let { result } = entry
    if (!result) {
      if (blocked) throw blocked
      if (!await records.publish(scene.runId, `${key}.start`, attemptSchema, { digest })) {
        throw new SceneRecoveryBlocked(key, '工具恢复已被领取')
      }
      result = await dispatch(call, identity)
    }
    const saved = await records.save(scene.runId, `${key}.result`, resultSchema, result)
    signal.throwIfAborted()
    recovered.push({ turn: identity.turn, step: identity.step, callId: call.id, tool: call.name, ...saved })
  }
  return recovered
}
