import { createHarness, genericSubagentPreset, type AgentFramework } from '@fly-novel/harness'
import { builtInPlugins } from './plugins/index.js'
import { characterAgentPreset } from './character/preset.js'
import { directorAgentPreset } from './director/preset.js'
import { sceneDirectorAgentPreset } from './scene-director/preset.js'
import { writerAgentPreset } from './writer/preset.js'
import { worldInitializationMainAgentPreset } from './world-initialization-main-agent/preset.js'
import { characterCreatorPreset } from './character-creator/preset.js'
import { worldBasicsPreset } from './world-basics/preset.js'
import { mapAgentPreset } from './map-agent/preset.js'
import { organizationAgentPreset } from './organization-agent/preset.js'
import { historyAgentPreset } from './history-agent/preset.js'
import { initialSituationAgentPreset } from './initial-situation-agent/preset.js'
import { worldDevelopmentAgentPreset } from './world-development-agent/preset.js'
import { worldSpecificAgentPreset } from './world-specific-agent/preset.js'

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
