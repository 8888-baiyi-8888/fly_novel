import { z } from 'zod'
import {
  type ChapterStore,
  type NovelFiles,
  type NovelOperations,
  type NovelWorkspaceOptions,
  chapterDraftVersion,
  ChapterRevisionConflict,
  listChapterBatches,
} from '@fly-novel/novel-writing'
import { reviewSavedDraft } from '@fly-novel/agents'
import { advanceChapterBatch, confirmChapterBatch, createNovel, inspectChapterBatch, openNovelWorkspace, prepareChapterBatch } from './novel-writing.js'

const chapterRequest = z.object({ chapterCount: z.number().int().positive().optional(), batchId: z.uuid().optional() }).strict()
  .refine(request => request.batchId === undefined || request.chapterCount === undefined, '推进已有批次时沿用原章数')

/** 作品自身的操作只接收已授权目录，不装配模型或素材。 */
export function novelFileOperations(workspace: NovelFiles): Pick<NovelOperations,
  'readNovel' | 'readChapter' | 'hasChapterReview' | 'reviseChapter' | 'listChapterBatches'> & Pick<NovelFiles, 'saveProfile'> & Pick<ChapterStore, 'appendBlank' | 'hasPending' | 'readDraft' | 'syncDraft'> {
  return {
    readDraft: workspace.chapters.readDraft,
    syncDraft: workspace.chapters.syncDraft,
    appendBlank: workspace.chapters.appendBlank,
    hasPending: workspace.chapters.hasPending,
    saveProfile: workspace.saveProfile,
    listChapterBatches: () => listChapterBatches(workspace),
    async readNovel() {
      const state = await workspace.readState()
      if (state.status === 'uncreated') return state
      const [profile, chapters] = await Promise.all([workspace.readProfile(), workspace.chapters.list()])
      return { status: 'existing', ...profile, chapters }
    },
    readChapter: id => workspace.chapters.read(id),
    hasChapterReview: id => workspace.chapters.hasReview(id),
    reviseChapter: (id, version, body) => workspace.chapters.revise(id, version, body),
  }
}

/** 仅由可信调用方绑定目录，为工作台与操作 Agent 返回同一套操作。 */
export async function openNovelWorkbench(options: NovelWorkspaceOptions): Promise<NovelOperations> {
  const workspace = await openNovelWorkspace(options)
  const operations: NovelOperations = {
    createNovel: signal => createNovel(workspace, signal),
    async createChapters(request = {}, signal) {
      signal?.throwIfAborted()
      const { chapterCount, batchId } = chapterRequest.parse(request)
      return batchId === undefined
        ? prepareChapterBatch(workspace, { chapterCount }, signal)
        : advanceChapterBatch(workspace, batchId, signal)
    },
    confirmChapterBatch: (id, choice) => confirmChapterBatch(workspace, id, choice),
    inspectChapterBatch: id => inspectChapterBatch(workspace, id),
    ...novelFileOperations(workspace),
    async reviewChapter(id, expectedVersion, signal) {
      signal?.throwIfAborted()
      const chapter = await workspace.chapters.read(id)
      const draft = { title: chapter.entry.title, body: chapter.body }
      if (!draft.body.trim()) throw new ChapterRevisionConflict('空白章节不能送评。')
      if (chapterDraftVersion(draft) !== expectedVersion) throw new ChapterRevisionConflict('当前章节已更新，请刷新后送评。')
      const [stories, chapters] = await Promise.all([workspace.readSettledStories(), workspace.chapters.list()])
      const index = chapters.findIndex(entry => entry.id === id)
      const previousChapters = index > 0 ? [await workspace.chapters.read(chapters[index - 1].id)] : []
      const evaluation = await reviewSavedDraft(draft, { stories, previousChapters }, signal)
      signal?.throwIfAborted()
      await workspace.chapters.saveReview(id, evaluation, chapter.entry.draft?.revision ?? 0)
    },
  }
  return Object.freeze(operations)
}
