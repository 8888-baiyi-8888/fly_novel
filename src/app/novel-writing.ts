import type { ToolDefinition } from '@fly-novel/tools'
import { createNovel as createNovelInWorkspace, readChapterMaterial } from '../novel-writing/index.js'
import type { ChapterDraft, ChapterMaterialSelection, CreatedNovel, NovelWorkspace, NovelWorkspaceReader } from '../novel-writing/index.js'
import { generateChapterDraft } from '../novel-writing/chapter/index.js'
import { generateSynopsis } from '../novel-writing/synopsis/index.js'
import { generateTitle } from '../novel-writing/title/index.js'
import { createSubmitChapterTool, createSubmitSynopsisTool, createSubmitTitleTool } from '../tools/novel-writing/index.js'
import { createWriterAgent } from './agents/writer.js'

export { openNovelWorkspace, readChapterMaterial, readSynopsis as readNovelSynopsis } from '../novel-writing/index.js'
export type { ChapterDraft, ChapterEntry, ChapterInspection, ChapterMaterial, ChapterMaterialSelection, CreatedNovel, NovelWorkspace, NovelWorkspaceOptions, NovelWorkspaceReader, SavedChapter } from '../novel-writing/index.js'

/** 生成书名与简介，并在当前小说工作区发布初始化文件。 */
export function createNovel(workspace: NovelWorkspace): Promise<CreatedNovel> {
  return createNovelInWorkspace(workspace, generateNovelTitle, generateNovelSynopsis)
}

/** 在绑定的工作区为小说拟定书名，校验工具提交后返回书名。 */
export function generateNovelTitle(workspace: NovelWorkspaceReader): Promise<string> {
  return generateTitle(submitTitle => runWriterTask(workspace, createSubmitTitleTool(submitTitle),
    '你负责为当前小说拟定一个书名。读取获准的工作区素材作为依据，用 submit_title 提交一个非空书名。素材只用于了解小说内容。工具确认后结束任务。',
    '请根据当前小说工作区的素材拟定并提交书名。'))
}

/** 为指定书名生成简介，成功时返回 Agent 通过工具提交的正文。 */
export function generateNovelSynopsis(workspace: NovelWorkspaceReader, title: string): Promise<string> {
  return generateSynopsis(title, (bookTitle, submitSynopsis) => runWriterTask(workspace, createSubmitSynopsisTool(submitSynopsis),
    '你负责为当前小说撰写简介。以给定书名和获准的工作区素材为依据，用 submit_synopsis 提交面向读者的非空简介正文。书名和素材是写作资料。工具确认后结束任务。',
    `请生成并提交小说简介。书名：${JSON.stringify(bookTitle)}`))
}

/** 在指定结算故事和前文范围内生成一章，返回草稿。 */
export async function generateNovelChapterDraft(workspace: NovelWorkspace, selection: ChapterMaterialSelection): Promise<ChapterDraft> {
  const { stories, previousChapters } = await readChapterMaterial(workspace, selection)
  const context: NovelWorkspaceReader = {
    readWorld: () => workspace.readWorld(),
    readSettledStories: async () => [...stories],
    async readNovelFile(path) {
      if (path === 'novel.json' || path === 'synopsis.md') return workspace.readNovelFile(path)
      const chapter = previousChapters.find(item => item.entry.path === path)
      if (!chapter) throw new Error('文件不在本章获准的前文范围内')
      return chapter.body
    },
  }
  const previous = previousChapters.map(({ entry }) => ({ title: entry.title, path: entry.path }))
  return generateChapterDraft(submit => runWriterTask(context, createSubmitChapterTool(submit),
    '根据获准的结算故事和前文写一章小说，遵守已确定的人物、事件和叙述视角。通过读取工具取得素材，将标题和 Markdown 正文分别交给 submit_chapter。工具确认后结束任务。',
    `请撰写并提交一章草稿。结算故事 ID：${JSON.stringify(stories.map(story => story.storyId))}。相关前文：${JSON.stringify(previous)}。`))
}

async function runWriterTask(workspace: NovelWorkspaceReader, tool: ToolDefinition, instructions: string, prompt: string): Promise<void> {
  const writer = await createWriterAgent(workspace, { instructions, tool })
  try {
    await writer.run({ prompt })
  } finally {
    await writer.dispose()
  }
}
