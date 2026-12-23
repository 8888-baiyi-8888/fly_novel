import type { AgentPluginDefinition } from '../core/contracts/agent.js'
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

// 显式保留内置服务对 Cordis Context 的类型扩展，供仅消费声明文件的调用方使用。
export type {} from '@fly-novel/system-prompt'
export type {} from '@fly-novel/skill'
export type {} from '@fly-novel/subagent'
export type {} from '@fly-novel/session'
export type {} from '@fly-novel/tools'
export type {} from '@fly-novel/agent-loop'

/** 仅登记通用能力，实例的授权与绑定由预设决定。 */
export const harnessPlugins: readonly AgentPluginDefinition[] = [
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
]
