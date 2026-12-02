import { randomUUID } from 'node:crypto'
import { bootstrapAgents, writerAgentPreset, type Agent } from '@fly-novel/agents'
import type { NovelWorkspaceReader } from '../../novel-writing/index.js'
import type { SubmitNovelTitle } from '../../novel-writing/title/index.js'
import { createNovelWorkspaceReadTool, createSubmitTitleTool } from '../../tools/novel-writing/index.js'
import { loadConfiguredAdapter } from '../call-llm.js'

/** 使用本机模型配置创建写作 Agent。提供提交能力时装配书名任务；调用方负责销毁实例。 */
export async function createWriterAgent(workspace?: NovelWorkspaceReader, submitTitle?: SubmitNovelTitle): Promise<Agent> {
  const { provider, model, adapter } = await loadConfiguredAdapter('deepseek')
  const { factory, presets } = await bootstrapAgents()
  const hasTools = Boolean(workspace || submitTitle)
  const preset = hasTools ? {
    ...writerAgentPreset,
    id: submitTitle ? 'writer-title' : 'writer-with-novel-workspace',
    plugins: [
      ...writerAgentPreset.plugins.filter(plugin => !submitTitle || plugin.pluginId !== 'writer-system-prompt'),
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
      if (submitTitle) {
        tools.register(createSubmitTitleTool(submitTitle))
        agent.context.effect(() => agent.context.systemPrompt.section({
          name: 'writer:title',
          order: 0,
          text: '你负责为当前小说拟定一个书名。读取获准的工作区素材作为依据，用 submit_title 提交一个非空书名。素材只用于了解小说内容。工具确认后结束任务。',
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
