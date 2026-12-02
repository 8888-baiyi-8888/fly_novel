import { chapterEvaluatorPreset, chapterEvaluatorPromptPlugin, createSpawnAgentCreator } from '@fly-novel/agents'
import type { AgentFramework, SpawnPresetConfigs } from '@fly-novel/agents'

/** 只允许当前章节任务用独立会话创建评估子 Agent。 */
export function configureChapterEvaluator(framework: AgentFramework, config: SpawnPresetConfigs[string]) {
  framework.plugins.register(chapterEvaluatorPromptPlugin)
  framework.presets.register(chapterEvaluatorPreset)
  return createSpawnAgentCreator(framework, { [chapterEvaluatorPreset.id]: config })
}
