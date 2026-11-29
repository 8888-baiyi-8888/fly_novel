import { randomUUID } from 'node:crypto'
import { bootstrapAgents, characterAgentPreset, type Agent } from '@fly-novel/agents'
import type { LlmAdapter } from '@fly-novel/llm'
import { registerAll } from '@fly-novel/util'
import { loadConfiguredAdapter } from '../call-llm.js'
import type { ToolDefinition } from '@fly-novel/tools'

/** 角色 Agent 自身需要注册的工具。 */
const characterTools: readonly ToolDefinition[] = []

export interface SceneCharacterModel {
  readonly provider: string
  readonly model: string
  readonly adapter: LlmAdapter
}

/** 为场景装配角色执行入口，每次调用复用角色 Preset 并返回 Agent 的原始文本。 */
export function bindSceneCharacter(framework: Awaited<ReturnType<typeof bootstrapAgents>>, model: SceneCharacterModel) {
  const presetId = 'scene-character'
  framework.presets.register({ ...characterAgentPreset, id: presetId,
    plugins: characterAgentPreset.plugins.filter(plugin => plugin.pluginId !== 'mock-memory' && plugin.pluginId !== 'character-example-memory') })

  return async (input: { name: string; profile: string; context?: string; task: string }, signal: AbortSignal) => {
    signal.throwIfAborted()
    const id = `scene-character-${randomUUID()}`
    const character = await framework.manager.create({ id, presetId, pluginConfigs: {
      'agent-loop-runtime': { provider: model.provider, model: model.model },
      llm: { adapters: [{ providers: [model.provider], adapter: model.adapter }] },
    } })
    const cancel = () => character.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      signal.throwIfAborted()
      const prompt = [
        `你扮演${input.name}。请以角色视角用自然语言回应，这段回应会交给场景导演。只描述你想说或尝试做的事。`,
        `角色档案：${input.profile}`,
        ...(input.context ? [`本场获准信息：${input.context}`] : []),
        `互动任务：${input.task}`,
      ].join('\n')
      const result = await character.run({ prompt })
      signal.throwIfAborted()
      return result.content
    } finally {
      signal.removeEventListener('abort', cancel)
      await framework.manager.dispose(id)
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
