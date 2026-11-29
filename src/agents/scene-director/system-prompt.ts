import type { Context } from '@deepseek-ai/cordis'
import type {} from '@fly-novel/system-prompt'

const sceneDirectorSystemPromptPlugin = Object.assign(function sceneDirectorSystemPromptPlugin(ctx: Context): void {
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'scene-director:identity',
    order: 0,
    text: '你是当前场景的导演。围绕给定的场景处境、准备信息和故事任务组织本场演绎。为角色保留自主选择，区分导演意图、角色行动尝试和已经确认的结果。根据实际可用能力推进，缺少能力或证据时说明缺口。',
  }))
}, { inject: ['systemPrompt'] })

export const sceneDirectorSystemPromptPluginDefinition = {
  id: 'scene-director-system-prompt',
  version: '1.0.0',
  description: '注册场景导演 Agent 的职责提示词',
  plugin: sceneDirectorSystemPromptPlugin,
}
