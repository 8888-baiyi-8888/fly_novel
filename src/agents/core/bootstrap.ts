import type { Context } from '@deepseek-ai/cordis'
import { PluginRegistry, PresetRegistry } from './preset.js'
import { AgentFactory } from '../runtime/agent-factory.js'
import { AgentManager } from '../runtime/agent-manager.js'
import { builtInPlugins } from '../plugins/index.js'
import { characterAgentPreset } from '../character/preset.js'
import { directorAgentPreset } from '../director/preset.js'
import { sceneDirectorAgentPreset } from '../scene-director/preset.js'
import { writerAgentPreset } from '../writer/preset.js'
import { worldInitializationMainAgentPreset } from '../world-initialization-main-agent/preset.js'
import { genericSubagentPreset } from '../generic-subagent/preset.js'
import { characterCreatorPreset } from '../character-creator/preset.js'
import { worldBasicsPreset } from '../world-basics/preset.js'
import { mapAgentPreset } from '../map-agent/preset.js'
import { organizationAgentPreset } from '../organization-agent/preset.js'
import { historyAgentPreset } from '../history-agent/preset.js'
import { initialSituationAgentPreset } from '../initial-situation-agent/preset.js'
import { worldDevelopmentAgentPreset } from '../world-development-agent/preset.js'
import { worldSpecificAgentPreset } from '../world-specific-agent/preset.js'
import { registerAll } from '@fly-novel/util'

export interface AgentFramework {
  context: Context
  plugins: PluginRegistry
  presets: PresetRegistry
  factory: AgentFactory
  manager: AgentManager
}

/** 创建 Harness 根 Context 并注册内置 mock 组件。 */
export async function bootstrapAgents(): Promise<AgentFramework> {
  const { Context } = await import('@deepseek-ai/cordis')
  const context = new Context()
  const plugins = new PluginRegistry()
  const presets = new PresetRegistry()

  registerAll(builtInPlugins, definition => plugins.register(definition))
  registerAll([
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
  ], preset => presets.register(preset))

  // 验证 Preset 中的插件绑定是否存在于 PluginRegistry 中
  for (const preset of presets.list()) {
    for (const binding of preset.plugins) plugins.get(binding.pluginId)
  }

  const factory = new AgentFactory(context, plugins, presets)
  const manager = new AgentManager(factory)

  return { context, plugins, presets, factory, manager }
}
