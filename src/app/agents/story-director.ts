import { randomUUID } from 'node:crypto'
import { bootstrapAgents } from '@fly-novel/agents'
import type { OpenDirectors, StoryPlanningOptions } from '../../story-workflow/index.js'
import { observeAgentOutput, type AgentOutputListener } from './agent-output.js'

export interface StoryDirectorOutputOptions {
  readonly onAgentOutput?: AgentOutputListener
}

export function openStoryDirectors(options: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'> & StoryDirectorOutputOptions): OpenDirectors {
  return async () => {
    const framework = await bootstrapAgents()
    return {
      async create(role) {
        const agent = await framework.manager.create({ id: role + '-' + randomUUID(), presetId: 'director-agent', pluginConfigs: {
          'agent-loop-runtime': { provider: options.provider, model: options.model },
          llm: { adapters: [{ providers: [options.provider], adapter: options.adapter }] },
        } })
        const label = role === 'parent-director' ? '父故事导演' : role === 'child-director' ? '子故事导演' : '故事导演'
        observeAgentOutput(agent, label, options.onAgentOutput)
        return agent
      },
      dispose: () => framework.manager.disposeAll(),
    }
  }
}
