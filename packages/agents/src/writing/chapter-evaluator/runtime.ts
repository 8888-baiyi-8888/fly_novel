import { randomUUID } from 'node:crypto'
import { bootstrapAgents } from '../../bootstrap.js'
import { chapterEvaluatorPreset, chapterEvaluatorPromptPlugin } from './preset.js'
import { createSpawnAgentCreator } from '@fly-novel/harness'
import type { AgentFramework, SpawnPresetConfigs } from '@fly-novel/harness'
import { parseChapterEvaluation, type ChapterDraft, type ChapterMaterial } from '@fly-novel/novel-writing'
import { loadConfiguredAdapter } from '@fly-novel/agents/model'
import { runAgentTurn } from '../shared/run-agent-turn.js'

function registerEvaluator(framework: AgentFramework) {
  framework.plugins.register(chapterEvaluatorPromptPlugin)
  framework.presets.register(chapterEvaluatorPreset)
}

/** 只允许当前章节任务用独立会话创建评估子 Agent。 */
export function configureChapterEvaluator(framework: AgentFramework, config: SpawnPresetConfigs[string]) {
  registerEvaluator(framework)
  return createSpawnAgentCreator(framework, { [chapterEvaluatorPreset.id]: config })
}

/** 为手动送评启动独立会话，沿用写作委派评估的提示词和行号校验。 */
export async function reviewSavedDraft(draft: ChapterDraft, material: ChapterMaterial, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const { provider, model, adapter } = await loadConfiguredAdapter('deepseek')
  const framework = await bootstrapAgents()
  registerEvaluator(framework)
  const agent = await framework.factory.create({
    id: `chapter-review-${randomUUID()}`, presetId: chapterEvaluatorPreset.id,
    pluginConfigs: {
      'agent-loop-runtime': { provider, model, workingDirectory: process.cwd() },
      llm: { adapters: [{ providers: [provider], adapter }] },
    },
  })
  try {
    const sources = { stories: material.stories, previousChapters: material.previousChapters.map(({ entry, body }) => ({ title: entry.title, body })) }
    return parseChapterEvaluation(draft, await runAgentTurn(agent, JSON.stringify({ draft, sources }), signal))
  } finally { await agent.dispose() }
}
