import { randomUUID } from 'node:crypto'
import { bootstrapAgents, characterAgentPreset, type Agent, type CharacterSystemPromptConfig } from '@fly-novel/agents'
import type { LlmAdapter } from '@fly-novel/llm'
import { registerAll } from '@fly-novel/util'
import { loadConfiguredAdapter } from '../call-llm.js'
import type { ToolDefinition } from '@fly-novel/tools'
import type { SceneCharacterTurn } from '../../story-workflow/index.js'

/** 角色 Agent 自身需要注册的工具。 */
const characterTools: readonly ToolDefinition[] = []

export interface SceneCharacterModel {
  readonly provider: string
  readonly model: string
  readonly adapter: LlmAdapter
}

/** 绑定单场角色响应。角色实例由本场 Agent Manager 持有并在场景退出时释放。 */
export function bindSceneCharacter(framework: Awaited<ReturnType<typeof bootstrapAgents>>, model: SceneCharacterModel) {
  const presetId = 'scene-character'
  framework.presets.register({ ...characterAgentPreset, id: presetId,
    plugins: characterAgentPreset.plugins.filter(plugin => plugin.pluginId !== 'mock-memory' && plugin.pluginId !== 'character-example-memory') })

  const roles = new Map<string, Agent>()
  return async (input: SceneCharacterTurn, signal: AbortSignal) => {
    signal.throwIfAborted()
    const existing = roles.get(input.characterId)
    const character = existing ?? await framework.manager.create({ id: `scene-character-${randomUUID()}`, presetId, pluginConfigs: {
      'agent-loop-runtime': { provider: model.provider, model: model.model },
      'character-system-prompt': { name: input.name, profile: input.profile } satisfies CharacterSystemPromptConfig,
      llm: { adapters: [{ providers: [model.provider], adapter: model.adapter }] },
    } })
    const cancel = () => character.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      signal.throwIfAborted()
      if (!existing) roles.set(input.characterId, character)
      const prompt = [
        ...(input.context ? [`本轮交代的场景信息：${input.context}`] : []),
        `互动任务：${input.task}`,
      ].join('\n')
      const result = await character.run({ prompt })
      signal.throwIfAborted()
      return result.content
    } catch (error) {
      roles.delete(input.characterId)
      try { await framework.manager.dispose(character.info.identity.id) }
      catch (cleanup) { throw new AggregateError([error, cleanup], '角色运行及实例清理失败') }
      throw error
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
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
