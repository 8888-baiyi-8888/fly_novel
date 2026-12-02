import { defineTool } from '@fly-novel/tools'
import { z } from 'zod'
import type { NovelOperations } from '../../novel-writing/index.js'

const request = z.object({ chapterId: z.uuid().optional(), batchId: z.uuid().optional() }).strict()

/** 按业务 ID 读取当前小说或已登记成果。 */
export function createReadNovelTool(operations: NovelOperations) {
  return defineTool({
    name: 'read_novel',
    description: '读取当前小说简介和目录。提供章节 ID 可读取正文和评估，提供批次 ID 可读取确认和创作进度。',
    parameters: {
      chapterId: { type: 'string', description: '目录中的章节 ID。' },
      batchId: { type: 'string', description: '创作批次 ID。' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, { signal }) {
      signal.throwIfAborted()
      const { chapterId, batchId } = request.parse(args)
      if (chapterId && batchId) throw new Error('请指定章节或批次其中一项')
      if (chapterId) return JSON.stringify(await operations.readChapter(chapterId))
      if (batchId) return JSON.stringify(await operations.inspectChapterBatch(batchId))
      return JSON.stringify(await operations.readNovel())
    },
  })
}
