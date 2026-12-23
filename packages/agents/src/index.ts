/** 写作 Agent 包公共入口；导入包不创建 Agent 或启动模型调用。 */
export { BaseAgent } from "./shared/runtime/base-agent.js";
export { WriterAgent, type WriterAgentOptions } from "./writing/writer/writer-agent.js";
export { bootstrapAgents } from './bootstrap.js'
export type { AgentRole, AgentPreset } from './roles.js'
export { characterAgentPreset } from './story/character/preset.js'
export { characterCreatorPreset } from './world/character-creator/preset.js'
export { worldBasicsPreset } from './world/world-basics/preset.js'
export { mapAgentPreset } from './world/map/preset.js'
export { organizationAgentPreset } from './world/organization/preset.js'
export { historyAgentPreset } from './world/history/preset.js'
export { initialSituationAgentPreset } from './world/initial-situation/preset.js'
export { worldDevelopmentAgentPreset } from './world/world-development/preset.js'
export { worldSpecificAgentPreset } from './world/world-specific/preset.js'
export { directorAgentPreset } from './story/director/preset.js'
export { sceneDirectorAgentPreset } from './story/scene-director/preset.js'
export { writerAgentPreset } from './writing/writer/preset.js'
export { chapterEvaluatorPreset, chapterEvaluatorPromptPlugin } from './writing/chapter-evaluator/index.js'
export { worldInitializationMainAgentPreset } from './world/world-initialization/preset.js'
