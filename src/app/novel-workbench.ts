import { z } from 'zod'
import type { NovelOperations, NovelWorkspaceOptions } from '../novel-writing/index.js'
import { listChapterBatches } from '../novel-writing/index.js'
import { advanceChapterBatch, confirmChapterBatch, createNovel, inspectChapterBatch, openNovelWorkspace, prepareChapterBatch, readNovelSynopsis } from './novel-writing.js'

const chapterRequest = z.object({ chapterCount: z.number().int().positive().optional(), batchId: z.uuid().optional() }).strict()
  .refine(request => request.batchId === undefined || request.chapterCount === undefined, '推进已有批次时沿用原章数')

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
    listChapterBatches: () => listChapterBatches(workspace),
    async readNovel() {
      const state = await workspace.readState()
      if (state.status === 'uncreated') return state
      const [synopsis, chapters] = await Promise.all([readNovelSynopsis(workspace), workspace.chapters.list()])
      return { ...state, synopsis, chapters }
    },
    readChapter: id => workspace.chapters.read(id),
  }
  return Object.freeze(operations)
}
