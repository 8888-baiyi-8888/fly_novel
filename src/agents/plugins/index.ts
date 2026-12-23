import { harnessPlugins, type AgentPluginDefinition } from '@fly-novel/harness'
import { characterPluginDefinitions } from '../character/plugins.js'
import { characterCreatorSystemPromptPluginDefinition } from '@fly-novel/character-creator-system-prompt'
import { worldBasicsSystemPromptPluginDefinition } from '@fly-novel/world-basics-system-prompt'
import { directorSystemPromptPluginDefinition } from '@fly-novel/director-system-prompt'
import { sceneDirectorSystemPromptPluginDefinition } from '../scene-director/system-prompt.js'
import { writerSystemPromptPluginDefinition } from '../writer/system-prompt-plugin.js'
import { worldInitializationSystemPromptPluginDefinition } from '@fly-novel/world-initialization-system-prompt'
import { mapAgentSystemPromptPluginDefinition } from '../map-agent/system-prompt.js'
import { organizationAgentSystemPromptPluginDefinition } from '../organization-agent/system-prompt.js'
import { historyAgentSystemPromptPluginDefinition } from '../history-agent/system-prompt.js'
import { initialSituationAgentSystemPromptPluginDefinition } from '../initial-situation-agent/system-prompt.js'
import { worldDevelopmentAgentSystemPromptPluginDefinition } from '../world-development-agent/system-prompt.js'
import { worldSpecificAgentSystemPromptPluginDefinition } from '../world-specific-agent/system-prompt.js'

/** 启动时可用的内置插件定义；具体 Agent 由各自 Preset 选择。 */
export const builtInPlugins: AgentPluginDefinition[] = [
  ...harnessPlugins,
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
