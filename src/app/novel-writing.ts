import {
  advanceChapterBatch as advanceBatch,
  createNovel as createNovelInWorkspace,
  prepareChapterBatch as prepareBatch,
  readChapterMaterial,
  type ChapterBatchOptions,
  type ChapterBatchResult,
  type ChapterMaterial,
  type ChapterMaterialSelection,
  type ChapterWritingChoices,
  type CreatedNovel,
  type EvaluatedChapterDraft,
  type NovelWorkspace,
  type NovelWorkspaceReader,
} from '@fly-novel/novel-writing'
import { generateNovelTitle, generateNovelSynopsis, generateChapterStyles, writeChapterDraft } from '@fly-novel/agents'

export { confirmChapterBatch, inspectChapterBatch, openNovelWorkspace, readChapterMaterial, readSynopsis as readNovelSynopsis } from '@fly-novel/novel-writing'
export type { ChapterDraft, ChapterEntry, ChapterEvaluation, ChapterInspection, ChapterMaterial, ChapterMaterialSelection, CreatedNovel, EvaluatedChapterDraft, NovelWorkspace, NovelWorkspaceOptions, NovelWorkspaceReader, SavedChapter } from '@fly-novel/novel-writing'
export type { ChapterBatchChoice, ChapterBatchOptions, ChapterBatchResult, ChapterWritingChoices, ProtagonistCandidate } from '@fly-novel/novel-writing'

/** 生成书名与简介，并在当前小说工作区发布初始化文件。 */
export function createNovel(workspace: NovelWorkspace, signal?: AbortSignal): Promise<CreatedNovel> {
  return createNovelInWorkspace(workspace, reader => generateNovelTitle(reader, signal),
    (reader, title) => generateNovelSynopsis(reader, title, signal), signal)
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
    return generateChapterStyles(reader, material, protagonists, signal)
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
  return writeChapterDraft(context, material, choices, signal)
}
