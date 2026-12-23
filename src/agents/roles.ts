import type { AgentPreset as HarnessPreset } from '@fly-novel/harness'

export type AgentRole = 'character' | 'director' | 'writer' | 'world-initialization-main' | 'general'

/** 领域预设只能声明小说业务支持的角色。 */
export interface AgentPreset extends HarnessPreset {
  role: AgentRole
}
