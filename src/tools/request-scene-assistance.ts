import { defineTool } from '@fly-novel/tools'

/** 向本次故事运行所绑定的上级 Agent 询问，返回其原文。 */
export function createSceneAssistanceTool(request: (task: string, signal: AbortSignal) => Promise<string>) {
  return defineTool({
    name: 'request_scene_assistance',
    description: '请当前最小子故事的上级 Agent 协助判断。请交代当前处境及你希望对方回答的问题，收到答复后继续本场。',
    parameters: { task: { type: 'string', required: true } },
    output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
    async execute({ task }, execution) {
      const question = task.trim()
      if (!question) throw new Error('场景协助任务不能为空')
      return request(question, execution.signal)
    },
  })
}
