import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAssistantMessage, type ToolCallId } from '@fly-novel/llm'
import { Session } from '@fly-novel/session'
import { interruptedTurnClosers } from '../interrupted-turn.js'

test('没有工具检查点依据的旧会话保守标记结果未知', () => {
  const session = new Session({ id: 'old' })
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('assistant/message', { turn: 1, step: 1, message: createAssistantMessage({ source: { provider: 'test', model: 'test' },
    content: [{ type: 'tool-call', id: 'call' as ToolCallId, name: 'action', arguments: '{}' }] }) })
  const results = interruptedTurnClosers(session.read(), false)
  assert.deepEqual(results.filter(event => event.type === 'tool/result').map(event => event.data.error?.code), ['TOOL_OUTCOME_UNKNOWN'])
  session.close()
})
