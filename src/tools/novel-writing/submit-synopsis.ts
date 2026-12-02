import { defineTool } from '@fly-novel/tools'
import type { SubmitNovelSynopsis } from '../../novel-writing/synopsis/index.js'

/** 将写作 Agent 的简介提交绑定到本次任务。 */
export function createSubmitSynopsisTool(submitSynopsis: SubmitNovelSynopsis) {
  return defineTool({
    name: 'submit_synopsis',
    description: '提交当前小说的非空简介正文。工具确认后结束本次简介任务。',
    parameters: { synopsis: { type: 'string', required: true, description: '简介正文，可包含多段。' } },
    output: { schema: { type: 'string' }, render: (_args, synopsis) => [{ type: 'text', text: synopsis }] },
    async execute({ synopsis }, { signal }) {
      signal.throwIfAborted()
      return submitSynopsis(synopsis)
    },
  })
}
