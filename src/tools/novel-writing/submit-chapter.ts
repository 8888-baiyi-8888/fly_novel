import { defineTool } from '@fly-novel/tools'
import type { SubmitChapter } from '../../novel-writing/chapter/index.js'

/** 提交当前一章的草稿，由调用方决定何时保存。 */
export function createSubmitChapterTool(submit: SubmitChapter) {
  return defineTool({
    name: 'submit_chapter',
    description: '提交当前一章的标题和 Markdown 正文，各项均须有内容。',
    parameters: {
      title: { type: 'string', required: true, description: '本章标题。' },
      body: { type: 'string', required: true, description: '本章正文。' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute({ title, body }, { signal }) {
      signal.throwIfAborted()
      const draft = submit({ title, body })
      return `已接收章节草稿：${draft.title}`
    },
  })
}
