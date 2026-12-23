import { defineTool } from '@fly-novel/tools'

/** 将按序生成的批次风格候选交给应用校验。 */
export function createSubmitChapterStylesTool(submit: (styles: string[]) => void) {
  return defineTool({
    name: 'submit_chapter_styles',
    description: '提交按优先顺序排列的写作风格候选，第一项为默认建议。',
    parameters: { styles: { type: 'array', items: { type: 'string' }, required: true } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute({ styles }, { signal }) {
      signal.throwIfAborted()
      submit(styles)
      return '写作风格候选已接收。'
    },
  })
}
