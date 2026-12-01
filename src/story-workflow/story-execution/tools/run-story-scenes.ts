import { defineTool } from '@fly-novel/tools'
import type { Simulation } from '../../records/story-record-formats.js'

/** 应用绑定当前故事任务，导演调用时无需提供故事或场景身份。 */
export function createRunStoryScenesTool(run: (signal: AbortSignal) => Promise<Simulation>) {
  const tool = defineTool({
    name: 'run_story_scenes',
    description: '启动或继续当前子故事的场景演绎，并返回核对后的场景结算、变化、未决事项和证据。参数传空对象。',
    parameters: {},
    output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
    async execute(args, execution) {
      if (Object.keys(args).length) throw new Error('场景演绎工具只接受空对象')
      return JSON.stringify(await run(execution.signal))
    },
  })
  return { ...tool, parameters: { ...tool.parameters, additionalProperties: false } }
}
