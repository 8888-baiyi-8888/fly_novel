import { defineTool } from '@fly-novel/tools'
import type { SubmitNovelTitle } from '../../novel-writing/title/index.js'

/** 将写作 Agent 的书名提交绑定到本次任务。 */
export function createSubmitTitleTool(submitTitle: SubmitNovelTitle) {
  return defineTool({
    name: 'submit_title',
    description: '为当前小说题目任务提交一个非空书名。工具确认后结束本次题目任务。',
    parameters: { title: { type: 'string', required: true, description: '小说书名。' } },
    output: { schema: { type: 'string' }, render: (_args, title) => [{ type: 'text', text: title }] },
    async execute({ title }, { signal }) {
      signal.throwIfAborted()
      return submitTitle(title)
    },
  })
}
