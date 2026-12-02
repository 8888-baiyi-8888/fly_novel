import { randomUUID } from 'node:crypto'
import { bootstrapAgents, writerAgentPreset, type Agent } from '@fly-novel/agents'
import { loadConfiguredAdapter } from '../call-llm.js'
import { createNovelWorkspaceReadTool, type NovelWorkspaceReader } from '../novel-writing.js'

/** 使用本机模型配置创建写作 Agent，可绑定当前小说的读取工具；调用方负责销毁返回的实例。 */
export async function createWriterAgent(workspace?: NovelWorkspaceReader): Promise<Agent> {
  const { provider, model, adapter } = await loadConfiguredAdapter('deepseek')
  const { factory, presets } = await bootstrapAgents()
  const preset = workspace ? {
    ...writerAgentPreset,
    id: 'writer-with-novel-workspace',
    plugins: [...writerAgentPreset.plugins, { pluginId: 'tools' }],
  } : writerAgentPreset
  if (workspace) presets.register(preset)
  const agent = await factory.create({
    id: `writer-${randomUUID()}`,
    presetId: preset.id,
    pluginConfigs: {
      'agent-loop-runtime': { provider, model, workingDirectory: process.cwd() },
      llm: { adapters: [{ providers: [provider], adapter }] },
    },
  })
  if (workspace) {
    try {
      const tools = agent.context.tools
      if (!tools) throw new Error('Agent 未装配工具服务')
      tools.register(createNovelWorkspaceReadTool(workspace))
    } catch (error) {
      await agent.dispose()
      throw error
    }
  }
  return agent
}
