import type { ToolDefinition } from '@fly-novel/tools'
import {
  generateEvaluatedChapterDraft, generateSynopsis, generateTitle, validateChapterStyles,
  type ChapterMaterial, type ChapterWritingChoices, type EvaluatedChapterDraft,
  type NovelWorkspaceReader, type ProtagonistCandidate,
} from '@fly-novel/novel-writing'
import { createWriterAgent, type WriterTask } from './runtime.js'
import { runAgentTurn } from '../shared/run-agent-turn.js'
import { createSubmitChapterStylesTool } from './tools/submit-chapter-styles.js'
import { createSubmitChapterTool } from './tools/submit-chapter.js'
import { createSubmitSynopsisTool } from './tools/submit-synopsis.js'
import { createSubmitTitleTool } from './tools/submit-title.js'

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

/** 基于本批次获准素材生成并验证风格候选。 */
export async function generateChapterStyles(reader: NovelWorkspaceReader, material: ChapterMaterial,
  protagonists: readonly ProtagonistCandidate[], signal?: AbortSignal): Promise<string[]> {
  let submitted: string[] | undefined
  const tool = createSubmitChapterStylesTool(styles => {
    if (submitted) throw new Error('本次风格候选已提交')
    submitted = validateChapterStyles(styles)
  })
  const stories = material.stories.map(({ storyId, description }) => ({ storyId, description }))
  const previous = material.previousChapters.map(({ entry }) => ({ title: entry.title, path: entry.path }))
  try {
    await runWriterTask(reader, tool,
      '你负责根据本批次已结算故事、相关前文和已交付世界资料拟定不同的写作风格。使用工作区读取工具查阅本次素材，再调用 submit_chapter_styles 提交按优先顺序排列的候选。每项是读者可区分的风格描述，第一项为默认建议。工具确认后结束任务。',
      `请生成并提交写作风格候选。素材索引：${JSON.stringify({ stories, previous, protagonists })}`, signal)
    if (!submitted) throw new Error('写作 Agent 未通过 submit_chapter_styles 提交风格候选')
    return submitted
  } catch (error) {
    throw new Error(`写作风格候选生成失败：${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

/** 将本章提交入口和评估工具绑定到同一份素材。 */
export function writeChapterDraft(context: NovelWorkspaceReader, material: ChapterMaterial,
  choices?: ChapterWritingChoices, signal?: AbortSignal): Promise<EvaluatedChapterDraft> {
  const { stories, previousChapters } = material
  const previous = previousChapters.map(({ entry }) => ({ title: entry.title, path: entry.path }))
  const writingBasis = choices ? ` 本批次已确认的主角和写作风格：${JSON.stringify(choices)}。请围绕这些主角并采用该风格。` : ''
  return generateEvaluatedChapterDraft((submit, record) => runWriterTask(context, createSubmitChapterTool(submit),
    '根据获准的结算故事和前文写一章小说，遵守已确定的人物、事件和叙述视角。章首接住前文章末。场景转换用动作、对话或时间地点的叙述自然承接；写清上一场的结果为什么引出下一场。正文只用自然段，禁止 Markdown 分隔线。素材中尚未决定的事保持未决。用 evaluate_chapter 评估完整稿件，解决阻碍阅读的连贯性问题，改动后重新送评，再用 submit_chapter 提交最终稿。',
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
