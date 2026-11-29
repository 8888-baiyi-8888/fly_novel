import { defineTool } from '@fly-novel/tools'
import { sceneCharacterOperation, type bindSceneCharacters } from '../story-workflow/index.js'

type Interaction = Pick<Awaited<ReturnType<typeof bindSceneCharacters>>, 'sessionId' | 'call'>

/** 把当前导演 Session 的工具请求转给已绑定的场景角色服务。 */
export function createSceneCharacterTool({ sessionId, call }: Interaction) {
  return defineTool({
    name: sceneCharacterOperation,
    description: '邀请当前场景一名获准角色回应。只传可交给该角色的任务，返回角色的自然语言回复。',
    parameters: {
      characterId: { type: 'string', required: true, description: '当前场景候选中的角色 ID。' },
      task: { type: 'string', required: true, description: '可交给该角色的互动任务。' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, text) => [{ type: 'text', text }],
    },
    async execute(input, exec) {
      const session = exec.session
      if (exec.agent?.id !== sessionId || session?.id !== sessionId) throw new Error('角色调用与场景导演 Session 不匹配')
      const event = session.read({ afterIndex: Math.max(-1, session.size - 2), limit: 1 })[0]
      if (event?.type !== 'tool/call' || event.data.name !== sceneCharacterOperation || event.data.callId !== exec.callId) {
        throw new Error('角色调用缺少本次 Session 执行记录')
      }
      return call(input, event.data, exec.signal)
    },
  })
}
