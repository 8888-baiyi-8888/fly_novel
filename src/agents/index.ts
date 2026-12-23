/** 写作 Agent 包公共入口；导入包不创建 Agent 或启动模型调用。 */
export { BaseAgent } from "./core/base-agent.js";
export { WriterAgent, type WriterAgentOptions } from "./writer/writer-agent.js";
export { bootstrapAgents } from './bootstrap.js'
export type { AgentRole, AgentPreset } from './roles.js'
export { characterAgentPreset } from './character/preset.js'
export { characterCreatorPreset } from './character-creator/preset.js'
export { worldBasicsPreset } from './world-basics/preset.js'
export { mapAgentPreset } from './map-agent/preset.js'
export { organizationAgentPreset } from './organization-agent/preset.js'
export { historyAgentPreset } from './history-agent/preset.js'
export { initialSituationAgentPreset } from './initial-situation-agent/preset.js'
export { worldDevelopmentAgentPreset } from './world-development-agent/preset.js'
export { worldSpecificAgentPreset } from './world-specific-agent/preset.js'
export { directorAgentPreset } from './director/preset.js'
export { sceneDirectorAgentPreset } from './scene-director/preset.js'
export { writerAgentPreset } from './writer/preset.js'
export { chapterEvaluatorPreset, chapterEvaluatorPromptPlugin } from './chapter-evaluator/index.js'
export { worldInitializationMainAgentPreset } from './world-initialization-main-agent/preset.js'
