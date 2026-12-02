import { randomUUID } from 'node:crypto'
import { bootstrapAgents, writerAgentPreset, type Agent } from '@fly-novel/agents'
import type { ToolDefinition } from '@fly-novel/tools'
import type { NovelWorkspaceReader } from '../../novel-writing/index.js'
import { createNovelWorkspaceReadTool } from '../../tools/novel-writing/index.js'
import { loadConfiguredAdapter } from '../call-llm.js'

/** 使用本机模型配置创建写作 Agent。任务可指定专用提示词与提交工具；调用方负责销毁实例。 */
export async function createWriterAgent(
  workspace?: NovelWorkspaceReader,
  task?: { readonly instructions: string; readonly tool: ToolDefinition },
): Promise<Agent> {
  const { provider, model, adapter } = await loadConfiguredAdapter('deepseek')
  const { factory, presets } = await bootstrapAgents()
  const hasTools = Boolean(workspace || task)
  const preset = hasTools ? {
    ...writerAgentPreset,
    id: task ? 'writer-task' : 'writer-with-novel-workspace',
    plugins: [
      ...writerAgentPreset.plugins.filter(plugin => !task || plugin.pluginId !== 'writer-system-prompt'),
      { pluginId: 'tools' },
    ],
  } : writerAgentPreset
  if (hasTools) presets.register(preset)
  const agent = await factory.create({
    id: `writer-${randomUUID()}`,
    presetId: preset.id,
    pluginConfigs: {
      'agent-loop-runtime': { provider, model, workingDirectory: process.cwd() },
      llm: { adapters: [{ providers: [provider], adapter }] },
    },
  })
  if (hasTools) {
    try {
      const tools = agent.context.tools
      if (!tools) throw new Error('Agent 未装配工具服务')
      if (workspace) tools.register(createNovelWorkspaceReadTool(workspace))
      if (task) {
        tools.register(task.tool)
        agent.context.effect(() => agent.context.systemPrompt.section({
          name: 'writer:task',
          order: 0,
          text: task.instructions,
          interpolate: false,
        }))
      }
    } catch (error) {
      await agent.dispose()
      throw error
    }
  }
  return agent
}
