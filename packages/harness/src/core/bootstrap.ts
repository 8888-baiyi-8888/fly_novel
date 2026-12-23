import type { Context } from '@deepseek-ai/cordis'
import { PluginRegistry, PresetRegistry } from './preset.js'
import { AgentFactory } from '../runtime/agent-factory.js'
import { AgentManager } from '../runtime/agent-manager.js'
import type { AgentPreset, AgentPluginDefinition } from './contracts/index.js'
import { harnessPlugins } from '../plugins/index.js'
import { genericSubagentPreset } from '../generic-subagent/preset.js'
import { registerAll } from '@fly-novel/util'

export interface AgentFramework {
  context: Context
  plugins: PluginRegistry
  presets: PresetRegistry
  factory: AgentFactory
  manager: AgentManager
}

/** 创建隔离的框架实例。传入完整的注册清单，返回前检查每个预设的插件绑定。 */
export async function createHarness(
  definitions: readonly AgentPreset[] = [genericSubagentPreset],
  pluginsToRegister: readonly AgentPluginDefinition[] = harnessPlugins,
): Promise<AgentFramework> {
  const { Context } = await import('@deepseek-ai/cordis')
  const context = new Context()
  const plugins = new PluginRegistry()
  const presets = new PresetRegistry()

  registerAll(pluginsToRegister, definition => plugins.register(definition))
  registerAll(definitions, preset => presets.register(preset))

  // 验证 Preset 中的插件绑定是否存在于 PluginRegistry 中
  for (const preset of presets.list()) {
    for (const binding of preset.plugins) plugins.get(binding.pluginId)
  }

  const factory = new AgentFactory(context, plugins, presets)
  const manager = new AgentManager(factory)

  return { context, plugins, presets, factory, manager }
}
