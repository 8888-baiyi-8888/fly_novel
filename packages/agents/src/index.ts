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
export { directorAgentPreset } from './story/story-director/preset.js'
export { sceneDirectorAgentPreset } from './story/scene-director/preset.js'
export { writerAgentPreset } from './writing/writer/preset.js'
export { chapterEvaluatorPreset, chapterEvaluatorPromptPlugin } from './writing/chapter-evaluator/preset.js'
export { worldInitializationMainAgentPreset } from './world/world-initialization/preset.js'
export { registeredModelProviders } from './shared/model/llm-adapters.js'
export { createCharacterCreator, type CharacterCreatorConfig } from './world/character-creator/runtime.js'
export { createMapAgent, type MapAgentConfig } from './world/map/runtime.js'
export { createOrganizationAgent, type OrganizationAgentConfig } from './world/organization/runtime.js'
export { createHistoryAgent, type HistoryAgentConfig } from './world/history/runtime.js'
export {
  createInitialSituationAgent,
  type InitialSituationAgentConfig,
} from './world/initial-situation/runtime.js'
export { createWorldBasicsAgent, type WorldBasicsConfig } from './world/world-basics/runtime.js'
export {
  createWorldDevelopmentAgent,
  type WorldDevelopmentAgentConfig,
} from './world/world-development/runtime.js'
export { createWorldSpecificAgent, type WorldSpecificAgentConfig } from './world/world-specific/runtime.js'
export {
  createWorldInitializationAgent,
  createWorldInitializationAgentWithWorkspace,
  createWorldInitializationAgentWithWorldWorkspaces,
  type WorkspaceCharacterCreatorConfig,
  type WorldInitializationSessionConfig,
} from './world/world-initialization/runtime.js'
export { validateWorldInitializationWorkspace } from './world/world-initialization/world-initialization-workspace.js'
export { createCharacterAgent, type SceneCharacterModel } from './story/character/runtime.js'
export {
  bindSceneContinuation,
  bindSceneDirector,
  bindSceneDirectorInspection,
  readSceneDirectorNarration,
  type SceneDirectorConfig,
} from './story/scene-director/runtime.js'
export { openStoryDirectors, storySessionStorage, type StoryDirectorOutputOptions } from './story/story-director/runtime.js'
export { createDirectorAgent } from './story/story-director/director.js'
export { type AgentOutputListener } from './story/shared/agent-output.js'
export { createSceneCharacterTool } from './story/scene-director/tools/call-scene-character.js'
export { reviewSavedDraft } from './writing/chapter-evaluator/runtime.js'
export { createWriterAgent } from './writing/writer/runtime.js'
export { generateNovelTitle, generateNovelSynopsis, generateChapterStyles, writeChapterDraft } from './writing/writer/tasks.js'
export { runNovelOperator } from './writing/novel-operator/runtime.js'
