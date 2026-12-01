import { defineTool } from '@fly-novel/tools'
import type { z } from 'zod'
import { sceneContinuationSchema } from '../../story-workflow/index.js'

/** 保存本轮安排。已有场景结算后，空列表才可用于结束演绎。 */
export function createSceneContinuationTool(hasSettledScene: boolean, save: (plan: z.output<typeof sceneContinuationSchema>) => void) {
  return defineTool({
    name: 'plan_scene_continuation',
    description: hasSettledScene
      ? '根据已结算场景提交剩余场景及下一场设置。只有已经完成子故事任务时才提交空列表。'
      : '提交首场及后续场景列表。首场尚未演绎，必须把首场作为列表首项，并提供首场处境与准备。',
    parameters: {
      remaining: { type: 'array', items: { type: 'string' }, required: true },
      situation: { type: 'string', description: '下一场开场处境。有下一场时填写。' },
      preparation: { type: 'string', description: '下一场任务和演绎准备。有下一场时填写。' },
    },
    output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
    async execute({ remaining, situation, preparation }) {
      if (!hasSettledScene && remaining.length === 0) {
        throw new Error('尚无已结算场景，请提交包含首场的列表及首场设置')
      }
      const next = situation === undefined && preparation === undefined ? undefined : { situation, preparation }
      save(sceneContinuationSchema.parse({ remaining, next }))
      return '场景安排已提交。'
    },
  })
}
