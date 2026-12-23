import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { bootstrapAgents, directorAgentPreset } from '@fly-novel/agents'
import { jsonlSessionPersistencePlugin } from '@fly-novel/harness'
import type { ToolDefinition } from '@fly-novel/tools'
import type { OpenDirectors, StoryPlanningOptions } from '../../story-workflow/index.js'
import { StoryDirectorSessionCleanupError, type StoryDirectorSession, type StorySessionStorage } from '../../story-workflow/story-runtime/story-task-session.js'
import { observeAgentOutput, type AgentOutputListener } from './agent-output.js'

export interface StoryDirectorOutputOptions {
  readonly onAgentOutput?: AgentOutputListener
}

/** 打开指定的故事会话历史，供运行层核对原工具调用。 */
export function storySessionStorage(root: string): StorySessionStorage {
  return {
    root,
    async read(id) {
      const context = new Context()
      const backend = context.plugin(jsonlSessionPersistencePlugin, { root })
      try {
        await backend
        if (!await context.sessionPersistence.stat(id)) return undefined
        const handle = await context.sessionPersistence.open(id, 'read')
        try { return { events: (await handle.read()).events, checkpointed: handle.header.toolCallCheckpoint === true } }
        finally { await handle.close() }
      } finally { await backend.dispose() }
    },
  }
}

/** 为此导演作用域注册调用方已绑定的工具。工作目录须由可信调用方提供。 */
export function openStoryDirectors(options: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'> & StoryDirectorOutputOptions,
  toolScope?: { readonly workingDirectory: string; readonly tools: readonly ToolDefinition[] }, session?: StoryDirectorSession): OpenDirectors {
  const tools = [...(toolScope?.tools ?? [])]
  const workingDirectory = tools.length ? toolScope?.workingDirectory : undefined
  return async () => {
    const framework = await bootstrapAgents()
    const preset = tools.length ? {
      ...directorAgentPreset, id: 'story-director-with-tools',
      plugins: [...directorAgentPreset.plugins, { pluginId: 'tools' }],
    } : directorAgentPreset
    if (tools.length) framework.presets.register(preset)
    const backend = session && framework.context.plugin(jsonlSessionPersistencePlugin, { root: session.root })
    if (backend) {
      try { await backend }
      catch (error) {
        try { await backend.dispose() }
        catch (cleanup) { throw new StoryDirectorSessionCleanupError([error, cleanup], '故事导演会话初始化与清理失败') }
        throw error
      }
    }
    return {
      async create(role) {
        const id = role + '-' + randomUUID()
        const agent = await framework.manager.create({ id, presetId: preset.id, pluginConfigs: {
          'agent-loop-runtime': { provider: options.provider, model: options.model, workingDirectory,
            ...(session && (session.resume ? { resumeSessionId: session.id } : { sessionId: session.id })) },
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
      async dispose() {
        const failures: unknown[] = []
        try { await framework.manager.disposeAll() } catch (error) { failures.push(error) }
        if (backend) {
          try { await backend.dispose() } catch (error) { failures.push(error) }
        }
        if (session && failures.length) throw new StoryDirectorSessionCleanupError(failures, '故事导演实例与会话后端清理失败')
        if (failures.length) throw failures[0]
      },
    }
  }
}
