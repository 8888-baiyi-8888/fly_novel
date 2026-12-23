import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import type { MessageId, UserMessage } from '@fly-novel/llm'
import { bootstrapAgents } from '../core/bootstrap.js'
import { createTestAgent, withAgentLoop } from './agent-loop-fixtures.js'
import type { AgentFramework } from '../core/bootstrap.js'

function userMessage(text: string): UserMessage {
  return {
    id: 'message-user-1' as MessageId,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

describe('Session Harness 插件', () => {
  let framework: AgentFramework | undefined

  afterEach(async () => {
    await framework?.manager.disposeAll()
    framework = undefined
  })

  it('通过 Preset 装配 Agent 隔离的 Session Manager，并在 Agent 销毁时关闭所有会话', async () => {
    framework = await bootstrapAgents()
    assert.ok(framework.plugins.get('session'))
    framework.presets.register({
      id: 'session-test', version: '1', role: 'character',
      plugins: withAgentLoop([]),
    })

    const first = await createTestAgent(framework, { id: 'agent-a', presetId: 'session-test' })
    const second = await createTestAgent(framework, { id: 'agent-b', presetId: 'session-test' })
    const firstSessions = first.context.get('sessions')
    const secondSessions = second.context.get('sessions')
    assert.ok(firstSessions)
    assert.ok(secondSessions)
    assert.notEqual(firstSessions, secondSessions)
    const firstSession = firstSessions.create('session-agent-a')
    const secondSession = secondSessions.create('session-agent-b')
    firstSession.append('user/message', userMessage('只属于 A'))
    assert.equal(secondSession.size, 0)

    await framework.manager.dispose('agent-a')
    assert.equal(first.context.get('sessions'), undefined)
    assert.equal(firstSession.size, 0)
    assert.equal(secondSession.size, 0)
    assert.deepEqual(firstSessions.list(), [])
    assert.equal(secondSessions.get('session-agent-b'), secondSession)
  })
})
