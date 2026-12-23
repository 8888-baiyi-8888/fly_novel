import { randomUUID } from 'node:crypto'
import { bootstrapAgents } from '../../bootstrap.js'
import { characterAgentPreset } from './preset.js'
import { type Agent } from '@fly-novel/harness'
import { type CharacterSystemPromptConfig } from '@fly-novel/character-system-prompt'
import type { LlmAdapter } from '@fly-novel/llm'
import { registerAll } from '@fly-novel/util'
import { loadConfiguredAdapter } from '@fly-novel/agents/model'
import type { ToolDefinition } from '@fly-novel/tools'
import type { SceneCharacterRuntime } from '@fly-novel/story-workflow'
import { observeAgentOutput, type AgentOutputListener } from '../shared/agent-output.js'

/** 角色 Agent 自身需要注册的工具。 */
const characterTools: readonly ToolDefinition[] = []

export interface SceneCharacterModel {
  readonly provider: string
  readonly model: string
  readonly adapter: LlmAdapter
}

/** 绑定单场角色响应。角色实例由本场 Agent Manager 持有并在场景退出时释放。 */
export function bindSceneCharacter(framework: Awaited<ReturnType<typeof bootstrapAgents>>, model: SceneCharacterModel,
  onAgentOutput?: AgentOutputListener): SceneCharacterRuntime {
  const presetId = 'scene-character'
  framework.presets.register({ ...characterAgentPreset, id: presetId,
    plugins: characterAgentPreset.plugins.filter(plugin => plugin.pluginId !== 'mock-memory' && plugin.pluginId !== 'character-example-memory') })

  const roles = new Map<string, Agent>()
  async function revoke(characterId: string) {
    const role = roles.get(characterId)
    if (!role) return
    roles.delete(characterId)
    await framework.manager.dispose(role.info.identity.id)
  }

  const respond: SceneCharacterRuntime['respond'] = async (input, signal) => {
    signal.throwIfAborted()
    const existing = roles.get(input.characterId)
    const sessionId = existing?.info.identity.id ?? `scene-character-${randomUUID()}`
    const character = existing ?? await framework.manager.create({ id: sessionId, presetId, pluginConfigs: {
      'agent-loop-runtime': { provider: model.provider, model: model.model, sessionId },
      'character-system-prompt': { name: input.name, profile: input.profile } satisfies CharacterSystemPromptConfig,
      llm: { adapters: [{ providers: [model.provider], adapter: model.adapter }] },
    } })
    if (!existing) {
      roles.set(input.characterId, character)
      observeAgentOutput(character, input.name, onAgentOutput)
    }
    const cancel = () => character.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      signal.throwIfAborted()
      const session = character.context.sessions.get(sessionId)
      if (!session) throw new Error('角色会话不可用')
      const previous = session.size - 1
      const prompt = [
        ...(input.context ? [`本轮交代的场景信息：${input.context}`] : []),
        `互动任务：${input.task}`,
      ].join('\n')
      const result = await character.run({ prompt })
      signal.throwIfAborted()
      const delivered = session.read({ afterIndex: previous }).find(event => event.type === 'user/message')
      if (!delivered) throw new Error('角色会话缺少本轮用户消息')
      return { text: result.content, sessionId, inputSequence: delivered.seq }
    } catch (error) {
      try { await revoke(input.characterId) }
      catch (cleanup) { throw new AggregateError([error, cleanup], '角色运行及实例清理失败') }
      throw error
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  return { respond, revoke }
}

/** 使用本机模型配置创建角色 Agent；调用方负责销毁返回的实例。 */
export async function createCharacterAgent(): Promise<Agent> {
  const { provider, model, adapter } = await loadConfiguredAdapter('deepseek')
  const { factory } = await bootstrapAgents()
  const agent = await factory.create({
    id: `character-${randomUUID()}`,
    presetId: 'character-agent',
    pluginConfigs: {
      'agent-loop-runtime': { provider, model, workingDirectory: process.cwd() },
      llm: { adapters: [{ providers: [provider], adapter }] },
    },
  })
  registerAll(characterTools, tool => {
    try {
      const tools = agent.context.tools
      if (!tools) throw new Error('Agent 未装配工具服务')
      tools.register(tool)
    } catch (error) {
      console.error(`工具 "${tool.name}" 注册失败：`, error)
    }
  })
  return agent
}
