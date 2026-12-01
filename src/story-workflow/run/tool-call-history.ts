import type { ToolCallBlock } from '@fly-novel/llm'
import type { SessionEvent } from '@fly-novel/session'

export interface StorySessionHistory {
  readonly events: readonly SessionEvent[]
  readonly checkpointed: boolean
}

/** 定位没有确定结果的原调用。缺少检查点的历史按调用已开始处理。 */
export function incompleteToolCalls({ events, checkpointed }: StorySessionHistory) {
  const calls = new Map<string, { call: ToolCallBlock; turn: number; step: number; started: boolean }>()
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
