import type { Context } from '@deepseek-ai/cordis'
import type {} from '@fly-novel/system-prompt'

/** 由应用提供本场已核验的角色档案。 */
export interface CharacterSystemPromptConfig {
  readonly name: string
  readonly profile: string
}

/** 为角色 Agent 注册角色职责提示词，随插件作用域注销。 */
export const characterSystemPromptPlugin = Object.assign(function characterSystemPromptPlugin(ctx: Context, config?: CharacterSystemPromptConfig): void {
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'character:identity',
    order: 0,
    text: '你是一个角色扮演 Agent。请根据当前提供的角色信息和场景，以角色的视角作出符合其认知和性格的反应。',
  }))
  if (config === undefined) return
  const { name, profile } = config
  if (typeof name !== 'string' || !name.trim() || typeof profile !== 'string') throw new Error('角色提示词档案配置无效')
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'character:profile',
    order: 10,
    interpolate: false,
    text: `你扮演${name}。请以角色视角用自然语言回应，这段回应会交给场景导演。只描述你想说或尝试做的事。\n角色档案：${profile}`,
  }))
}, { inject: ['systemPrompt'] })

/** 角色提示词插件的 Harness 注册定义。 */
export const characterSystemPromptPluginDefinition = {
  id: 'character-system-prompt',
  version: '1.0.0',
  description: '注册角色 Agent 的系统提示词',
  plugin: characterSystemPromptPlugin,
}
