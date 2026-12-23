import type { ToolCallBlock } from '@fly-novel/llm'
import { z } from 'zod'
import { openStoryRunRecords, runDigest } from '../run/run-records.js'
import { incompleteToolCalls, type StorySessionHistory } from '../run/tool-call-history.js'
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
const attemptSchema = z.object({ digest: z.string().length(64) }).strict()
type RecoverWorld = (identity: SceneToolCall) => Promise<RecoveredResult | undefined>

async function* readRecovery(
  roots: Parameters<typeof openSceneExecution>[0], scene: SceneRuntimeTask, sessionId: string,
  history: StorySessionHistory, recoverWorld?: RecoverWorld,
) {
  const calls = incompleteToolCalls(history)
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
  roots: Parameters<typeof openSceneExecution>[0], scene: SceneRuntimeTask, sessionId: string, history: StorySessionHistory, recoverWorld?: RecoverWorld,
) {
  for await (const { blocked } of readRecovery(roots, scene, sessionId, history, recoverWorld)) {
    if (blocked) return { reference: blocked.reference, reason: blocked.message }
  }
}

/** 只恢复原调用。完成结果从业务记录取得，未开始的调用在重新分派前独占登记。 */
export async function recoverSceneToolCalls(
  roots: Parameters<typeof openSceneExecution>[0], scene: SceneRuntimeTask, sessionId: string, history: StorySessionHistory,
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
