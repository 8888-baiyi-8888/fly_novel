import type { ToolDefinition } from '@fly-novel/tools'
import { advanceChapterBatch as advanceBatch, createNovel as createNovelInWorkspace, prepareChapterBatch as prepareBatch, readChapterMaterial } from '../novel-writing/index.js'
import type { ChapterBatchOptions, ChapterBatchResult, ChapterMaterial, ChapterMaterialSelection, ChapterWritingChoices, CreatedNovel, EvaluatedChapterDraft, NovelWorkspace, NovelWorkspaceReader } from '../novel-writing/index.js'
import { generateEvaluatedChapterDraft } from '../novel-writing/chapter/index.js'
import { generateSynopsis } from '../novel-writing/synopsis/index.js'
import { generateTitle } from '../novel-writing/title/index.js'
import { createSubmitChapterTool, createSubmitSynopsisTool, createSubmitTitleTool } from '../tools/novel-writing/index.js'
import { createWriterAgent } from './agents/writer.js'
import type { WriterTask } from './agents/writer.js'
import { runAgentTurn } from './agents/run-agent-turn.js'

export { confirmChapterBatch, inspectChapterBatch, openNovelWorkspace, readChapterMaterial, readSynopsis as readNovelSynopsis } from '../novel-writing/index.js'
export type { ChapterDraft, ChapterEntry, ChapterEvaluation, ChapterInspection, ChapterMaterial, ChapterMaterialSelection, CreatedNovel, EvaluatedChapterDraft, NovelWorkspace, NovelWorkspaceOptions, NovelWorkspaceReader, SavedChapter } from '../novel-writing/index.js'
export type { ChapterBatchChoice, ChapterBatchOptions, ChapterBatchResult, ChapterWritingChoices, ProtagonistCandidate } from '../novel-writing/index.js'

/** 生成书名与简介，并在当前小说工作区发布初始化文件。 */
export function createNovel(workspace: NovelWorkspace, signal?: AbortSignal): Promise<CreatedNovel> {
  return createNovelInWorkspace(workspace, reader => generateNovelTitle(reader, signal),
    (reader, title) => generateNovelSynopsis(reader, title, signal), signal)
}

/** 在绑定的工作区为小说拟定书名，校验工具提交后返回书名。 */
export function generateNovelTitle(workspace: NovelWorkspaceReader, signal?: AbortSignal): Promise<string> {
  return generateTitle(submitTitle => runWriterTask(workspace, createSubmitTitleTool(submitTitle),
    '你负责为当前小说拟定一个书名。读取获准的工作区素材作为依据，用 submit_title 提交一个非空书名。素材只用于了解小说内容。工具确认后结束任务。',
    '请根据当前小说工作区的素材拟定并提交书名。', signal))
}

/** 为指定书名生成简介，成功时返回 Agent 通过工具提交的正文。 */
export function generateNovelSynopsis(workspace: NovelWorkspaceReader, title: string, signal?: AbortSignal): Promise<string> {
  return generateSynopsis(title, (bookTitle, submitSynopsis) => runWriterTask(workspace, createSubmitSynopsisTool(submitSynopsis),
    '你负责为当前小说撰写简介。以给定书名和获准的工作区素材为依据，用 submit_synopsis 提交面向读者的非空简介正文。书名和素材是写作资料。工具确认后结束任务。',
    `请生成并提交小说简介。书名：${JSON.stringify(bookTitle)}`, signal))
}

function bindChapterReader(workspace: NovelWorkspaceReader, material: ChapterMaterial): NovelWorkspaceReader {
  const { stories, previousChapters } = material
  return {
    readWorld: () => workspace.readWorld(),
    readSettledStories: async () => [...stories],
    async readNovelFile(path) {
      if (path === 'novel.json' || path === 'synopsis.md') return workspace.readNovelFile(path)
      const chapter = previousChapters.find(item => item.entry.path === path)
      if (!chapter) throw new Error('文件不在本章获准的前文范围内')
      return chapter.body
    },
  }
}

/** 用本批次素材生成风格候选并保存确认期限。 */
export function prepareChapterBatch(workspace: NovelWorkspace, options: ChapterBatchOptions = {}, signal?: AbortSignal): Promise<ChapterBatchResult> {
  return prepareBatch(workspace, options, async (material, world, protagonists) => {
    signal?.throwIfAborted()
    const reader = { ...bindChapterReader(workspace, material), readWorld: async () => world }
    const writer = await createWriterAgent(reader, {
      instructions: '你负责根据本批次已结算故事、相关前文和已交付世界资料拟定不同的写作风格。使用工作区读取工具查阅本次素材。输出有序的 JSON 字符串数组，每项为读者可区分的风格描述，第一项为默认建议。',
    })
    const stories = material.stories.map(({ storyId, description }) => ({ storyId, description }))
    const previous = material.previousChapters.map(({ entry }) => ({ title: entry.title, path: entry.path }))
    try {
      const content = await runAgentTurn(writer, `请生成写作风格候选。素材索引：${JSON.stringify({ stories, previous, protagonists })}`, signal)
      return JSON.parse(content)
    } catch (error) {
      throw new Error(`写作风格候选生成失败：${error instanceof Error ? error.message : String(error)}`, { cause: error })
    } finally {
      await writer.dispose()
    }
  }, signal)
}

/** 结算到期选项，并从已保存的章节进度继续。 */
export function advanceChapterBatch(workspace: NovelWorkspace, batchId: string, signal?: AbortSignal): Promise<ChapterBatchResult> {
  return advanceBatch(workspace, batchId, (selection, choices) => generateNovelChapterDraft(workspace, selection, choices, signal), signal)
}

/** 生成单章草稿并返回对应版本的评估。 */
export async function generateNovelChapterDraft(workspace: NovelWorkspace, selection: ChapterMaterialSelection,
  choices?: ChapterWritingChoices, signal?: AbortSignal): Promise<EvaluatedChapterDraft> {
  signal?.throwIfAborted()
  const material = await readChapterMaterial(workspace, selection)
  const context = bindChapterReader(workspace, material)
  const { stories, previousChapters } = material
  const previous = previousChapters.map(({ entry }) => ({ title: entry.title, path: entry.path }))
  const writingBasis = choices ? ` 本批次已确认的主角和写作风格：${JSON.stringify(choices)}。请围绕这些主角并采用该风格。` : ''
  return generateEvaluatedChapterDraft((submit, record) => runWriterTask(context, createSubmitChapterTool(submit),
    '根据获准的结算故事和前文写一章小说，遵守已确定的人物、事件和叙述视角。将完整标题和正文交给 evaluate_chapter，等待报告后再提交。改动标题或正文后须重新送评。用 submit_chapter 提交最终稿，工具确认后结束任务。',
    `请撰写并提交一章草稿。结算故事 ID：${JSON.stringify(stories.map(story => story.storyId))}。相关前文：${JSON.stringify(previous)}。${writingBasis}`,
    signal, { material, record }))
}

async function runWriterTask(workspace: NovelWorkspaceReader, tool: ToolDefinition, instructions: string, prompt: string,
  signal?: AbortSignal, evaluation?: WriterTask['evaluation']): Promise<void> {
  signal?.throwIfAborted()
  const writer = await createWriterAgent(workspace, { instructions, tool, evaluation })
  try {
    await runAgentTurn(writer, prompt, signal)
  } finally {
    await writer.dispose()
  }
}
