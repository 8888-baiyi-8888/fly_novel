import { defineTool } from '@fly-novel/tools'
import type { NovelOperations } from '../../novel-writing/index.js'

/** 准备或推进绑定工作区的章节批次。 */
export function createChaptersOperationTool(operations: NovelOperations) {
  return defineTool({
    name: 'create_chapters',
    description: '准备章节批次，或使用已有批次 ID 继续。将等待确认时的批次 ID、候选和期限交给用户。',
    parameters: {
      chapterCount: { type: 'integer', description: '新批次章数，省略为 1。' },
      batchId: { type: 'string', description: '推进已有批次时提供 ID，并沿用原章数。' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, { signal }) {
      return JSON.stringify(await operations.createChapters(args, signal))
    },
  })
}
