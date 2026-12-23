import { randomUUID } from 'node:crypto'
import { bootstrapAgents, writerAgentPreset } from '@fly-novel/agents'
import { type Agent } from '@fly-novel/harness'
import type { ToolDefinition } from '@fly-novel/tools'
import type { NovelWorkspaceReader } from '../../novel-writing/index.js'
import type { ChapterEvaluation, ChapterMaterial } from '../../novel-writing/chapter/index.js'
import { createNovelWorkspaceReadTool } from '../../tools/novel-writing/index.js'
import { createEvaluateChapterTool } from '../../tools/subagent-chapter-evaluator/index.js'
import { loadConfiguredAdapter } from '../call-llm.js'
import { configureChapterEvaluator } from './chapter-evaluator.js'

export interface WriterTask {
  readonly instructions: string
  readonly tool?: ToolDefinition
  readonly evaluation?: {
    readonly material: ChapterMaterial
    readonly record: (report: ChapterEvaluation) => void
  }
}

/** 使用本机模型配置创建写作 Agent。任务可指定专用提示词与提交工具；调用方负责销毁实例。 */
export async function createWriterAgent(
  workspace?: NovelWorkspaceReader,
  task?: WriterTask,
): Promise<Agent> {
  const { provider, model, adapter } = await loadConfiguredAdapter('deepseek')
  const framework = await bootstrapAgents()
  const { factory, presets } = framework
  const modelConfig = {
    'agent-loop-runtime': { provider, model, workingDirectory: process.cwd() },
    llm: { adapters: [{ providers: [provider], adapter }] },
  }
  const spawn = task?.evaluation && configureChapterEvaluator(framework, modelConfig)
  const hasTools = Boolean(workspace || task)
  const preset = hasTools ? {
    ...writerAgentPreset,
    id: task ? 'writer-task' : 'writer-with-novel-workspace',
    plugins: [
      ...writerAgentPreset.plugins.filter(plugin => !task || plugin.pluginId !== 'writer-system-prompt'),
      { pluginId: 'tools' },
      ...(spawn ? [{ pluginId: 'subagent' }, { pluginId: 'subagent-spawn-in-process' }] : []),
    ],
  } : writerAgentPreset
  if (hasTools) presets.register(preset)
  const agent = await factory.create({
    id: `writer-${randomUUID()}`,
    presetId: preset.id,
    pluginConfigs: {
      ...modelConfig,
      ...(spawn ? { 'subagent-spawn-in-process': { create: spawn } } : {}),
    },
  })
  if (hasTools) {
    try {
      const tools = agent.context.tools
      if (!tools) throw new Error('Agent 未装配工具服务')
      if (workspace) tools.register(createNovelWorkspaceReadTool(workspace))
      if (task) {
        if (task.tool) tools.register(task.tool)
        if (task.evaluation) tools.register(createEvaluateChapterTool(agent, task.evaluation.material, task.evaluation.record))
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
