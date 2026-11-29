import type { AgentPreset } from '../core/contracts/index.js'

/** 组织单个场景演绎的导演 Agent。 */
export const sceneDirectorAgentPreset: AgentPreset = {
  id: 'scene-director',
  version: '1.0.0',
  description: '场景导演 Agent 的基础插件配置',
  role: 'director',
  plugins: [
    { pluginId: 'agent-loop-runtime' },
    { pluginId: 'system-prompt' },
    { pluginId: 'scene-director-system-prompt' },
    { pluginId: 'llm' },
    { pluginId: 'session' },
    { pluginId: 'tools' },
  ],
}
