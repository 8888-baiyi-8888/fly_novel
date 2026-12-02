import { defineTool } from '@fly-novel/tools'
import { z } from 'zod'
import type { NovelOperations } from '../../novel-writing/index.js'

const empty = z.object({}).strict()

/** 创建当前工作区的小说。 */
export function createNovelOperationTool(operations: NovelOperations) {
  return defineTool({
    name: 'create_novel',
    description: '在当前小说工作区生成书名和简介并创建小说。',
    parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, { signal }) {
      empty.parse(args)
      return JSON.stringify(await operations.createNovel(signal))
    },
  })
}
