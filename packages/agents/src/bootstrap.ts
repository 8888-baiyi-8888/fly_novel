import { createHarness, genericSubagentPreset, type AgentFramework } from '@fly-novel/harness'
import { builtInPlugins } from './plugins/index.js'
import { characterAgentPreset } from './story/character/preset.js'
import { directorAgentPreset } from './story/story-director/preset.js'
import { sceneDirectorAgentPreset } from './story/scene-director/preset.js'
import { writerAgentPreset } from './writing/writer/preset.js'
import { worldInitializationMainAgentPreset } from './world/world-initialization/preset.js'
import { characterCreatorPreset } from './world/character-creator/preset.js'
import { worldBasicsPreset } from './world/world-basics/preset.js'
import { mapAgentPreset } from './world/map/preset.js'
import { organizationAgentPreset } from './world/organization/preset.js'
import { historyAgentPreset } from './world/history/preset.js'
import { initialSituationAgentPreset } from './world/initial-situation/preset.js'
import { worldDevelopmentAgentPreset } from './world/world-development/preset.js'
import { worldSpecificAgentPreset } from './world/world-specific/preset.js'

/** 按固定顺序注册通用服务与内置小说角色。 */
export function bootstrapAgents(): Promise<AgentFramework> {
  return createHarness([
    characterAgentPreset,
    directorAgentPreset,
    sceneDirectorAgentPreset,
    writerAgentPreset,
    worldInitializationMainAgentPreset,
    genericSubagentPreset,
    characterCreatorPreset,
    worldBasicsPreset,
    mapAgentPreset,
    organizationAgentPreset,
    historyAgentPreset,
    initialSituationAgentPreset,
    worldDevelopmentAgentPreset,
    worldSpecificAgentPreset,
  ], builtInPlugins)
}
