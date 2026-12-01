import { defineTool } from '@fly-novel/tools'
import { sceneCharacterOperation, type bindSceneCharacters } from '../../story-workflow/index.js'

type Interaction = Pick<Awaited<ReturnType<typeof bindSceneCharacters>>, 'sessionId' | 'call'>

/** 把当前导演 Session 的工具请求转给已绑定的场景角色服务。 */
export function createSceneCharacterTool({ sessionId, call }: Interaction) {
  return defineTool({
    name: sceneCharacterOperation,
    description: '邀请当前场景一名获准角色回应。可随任务交代该角色本轮获知的新信息，工具返回自然语言回复。',
    parameters: {
      characterId: { type: 'string', required: true, description: '当前场景候选中的角色 ID。' },
      task: { type: 'string', required: true, description: '可交给该角色的互动任务。' },
      context: { type: 'string', description: '这次才交给该角色的场景信息。已交代过的信息由角色自己的会话保留。' },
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
