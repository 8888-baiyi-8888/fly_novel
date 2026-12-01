import { randomUUID } from 'node:crypto'
import { bootstrapAgents, directorAgentPreset } from '@fly-novel/agents'
import type { ToolDefinition } from '@fly-novel/tools'
import type { OpenDirectors, StoryPlanningOptions } from '../../story-workflow/index.js'
import { observeAgentOutput, type AgentOutputListener } from './agent-output.js'

export interface StoryDirectorOutputOptions {
  readonly onAgentOutput?: AgentOutputListener
}

/** 为此导演作用域注册调用方已绑定的工具。工作目录须由可信调用方提供。 */
export function openStoryDirectors(options: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'> & StoryDirectorOutputOptions,
  toolScope?: { readonly workingDirectory: string; readonly tools: readonly ToolDefinition[] }): OpenDirectors {
  const tools = [...(toolScope?.tools ?? [])]
  const workingDirectory = tools.length ? toolScope?.workingDirectory : undefined
  return async () => {
    const framework = await bootstrapAgents()
    const preset = tools.length ? {
      ...directorAgentPreset, id: 'story-director-with-tools',
      plugins: [...directorAgentPreset.plugins, { pluginId: 'tools' }],
    } : directorAgentPreset
    if (tools.length) framework.presets.register(preset)
    return {
      async create(role) {
        const id = role + '-' + randomUUID()
        const agent = await framework.manager.create({ id, presetId: preset.id, pluginConfigs: {
          'agent-loop-runtime': { provider: options.provider, model: options.model, workingDirectory },
          llm: { adapters: [{ providers: [options.provider], adapter: options.adapter }] },
        } })
        try {
          for (const tool of tools) agent.context.tools.register(tool)
        } catch (error) {
          try { await framework.manager.dispose(id) }
          catch (cleanupError) { throw new AggregateError([error, cleanupError], '故事导演工具注册与实例清理失败') }
          throw error
        }
        const label = role === 'parent-director' ? '父故事导演' : role === 'child-director' ? '子故事导演' : '故事导演'
        observeAgentOutput(agent, label, options.onAgentOutput)
        return agent
      },
      dispose: () => framework.manager.disposeAll(),
    }
  }
}
