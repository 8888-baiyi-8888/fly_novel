import type { AgentPluginDefinition } from '../core/contracts/agent.js'
import { characterPluginDefinitions } from '../character/plugins.js'
import { characterCreatorSystemPromptPluginDefinition } from '@fly-novel/character-creator-system-prompt'
import { worldBasicsSystemPromptPluginDefinition } from '@fly-novel/world-basics-system-prompt'
import { directorSystemPromptPluginDefinition } from '@fly-novel/director-system-prompt'
import { sceneDirectorSystemPromptPluginDefinition } from '../scene-director/system-prompt.js'
import { writerSystemPromptPluginDefinition } from '../writer/system-prompt-plugin.js'
import { worldInitializationSystemPromptPluginDefinition } from '@fly-novel/world-initialization-system-prompt'
import { agentLoopRuntimePluginDefinition } from '@fly-novel/agent-loop'
import { mockMemoryPluginDefinition } from './memory/index.js'
import { llmPluginDefinition } from './llm/index.js'
import { sessionPluginDefinition } from '@fly-novel/session'
import { systemPromptPluginDefinition } from '@fly-novel/system-prompt'
import { toolsPluginDefinition } from '@fly-novel/tools'
import { skillPluginDefinition } from '@fly-novel/skill'
import { filesystemSkillPluginDefinition } from '@fly-novel/skill-filesystem'
import { toolSkillPluginDefinition } from '@fly-novel/tool-skill'
import { subagentPluginDefinition } from '@fly-novel/subagent'
import { spawnInProcessPluginDefinition } from '@fly-novel/subagent-spawn-in-process'
import { persistentInProcessPluginDefinition } from '@fly-novel/subagent-persistent-in-process'
import { forkInProcessPluginDefinition } from '@fly-novel/subagent-fork-in-process'
import { genericSubagentSystemPromptDefinition } from '../generic-subagent/system-prompt.js'
import { toolSubagentPluginDefinition } from '@fly-novel/tool-subagent'
import { mapAgentSystemPromptPluginDefinition } from '../map-agent/system-prompt.js'
import { organizationAgentSystemPromptPluginDefinition } from '../organization-agent/system-prompt.js'
import { historyAgentSystemPromptPluginDefinition } from '../history-agent/system-prompt.js'
import { initialSituationAgentSystemPromptPluginDefinition } from '../initial-situation-agent/system-prompt.js'
import { worldDevelopmentAgentSystemPromptPluginDefinition } from '../world-development-agent/system-prompt.js'
import { worldSpecificAgentSystemPromptPluginDefinition } from '../world-specific-agent/system-prompt.js'

/** 启动时可用的内置插件定义；具体 Agent 由各自 Preset 选择。 */
export const builtInPlugins: AgentPluginDefinition[] = [
  agentLoopRuntimePluginDefinition,
  mockMemoryPluginDefinition,
  llmPluginDefinition,
  sessionPluginDefinition,
  systemPromptPluginDefinition,
  toolsPluginDefinition,
  skillPluginDefinition,
  filesystemSkillPluginDefinition,
  toolSkillPluginDefinition,
  subagentPluginDefinition,
  spawnInProcessPluginDefinition,
  persistentInProcessPluginDefinition,
  forkInProcessPluginDefinition,
  genericSubagentSystemPromptDefinition,
  toolSubagentPluginDefinition,
  ...characterPluginDefinitions,
  characterCreatorSystemPromptPluginDefinition,
  worldBasicsSystemPromptPluginDefinition,
  mapAgentSystemPromptPluginDefinition,
  organizationAgentSystemPromptPluginDefinition,
  historyAgentSystemPromptPluginDefinition,
  initialSituationAgentSystemPromptPluginDefinition,
  worldDevelopmentAgentSystemPromptPluginDefinition,
  worldSpecificAgentSystemPromptPluginDefinition,
  directorSystemPromptPluginDefinition,
  sceneDirectorSystemPromptPluginDefinition,
  writerSystemPromptPluginDefinition,
  worldInitializationSystemPromptPluginDefinition,
]
