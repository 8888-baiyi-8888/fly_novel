import type { StoryCharacterScope } from './story-character-participation.js'
import type { SceneInteractionConditions } from './scene-interaction.js'
import type { SceneWorldRuleJudge, StorySceneInteraction } from './story-scene-interaction.js'

/** 从首个角色响应或已保存的互动位置推进。遇到终态或未知结果时交回调用方。 */
export async function runStorySceneInteraction(interaction: StorySceneInteraction, options: {
  initialParticipationId: string
  choose(prompt: string): Promise<string>
  scope: StoryCharacterScope
  runtime: Parameters<StorySceneInteraction['dispatch']>[2]
  conditions(sequence: number, participationId: string): Promise<SceneInteractionConditions>
  grants(characterId: string): Promise<Parameters<StorySceneInteraction['dispatch']>[3]>
  allowObservation: Parameters<StorySceneInteraction['dispatch']>[4]
  judge?: SceneWorldRuleJudge
  maxEvents: number
  recoverUnstartedDispatch?: boolean
  /** 在进入需要等待的互动步骤前报告进度。 */
  onProgress?(message: string): void
  /** 演绎中的当前场景目标，供子导演判断是否还需要回应。 */
  sceneGoal?: string
  checkEnd?: Parameters<StorySceneInteraction['decide']>[6]
  /** 可信试跑仅安排一名角色的一次回应，行动结果仍按正常流程判断。 */
  finishAfterInitialResponse?: boolean
}, signal?: AbortSignal) {
  if (!Number.isSafeInteger(options.maxEvents) || options.maxEvents < 1 || options.maxEvents > 10000) throw new Error('互动推进数量无效')
  signal?.throwIfAborted()
  const trace = await interaction.trace()
  if (trace[0] && trace[0].event.participationId !== options.initialParticipationId) throw new Error('互动起点与已保存事件不匹配')
  const last = trace.at(-1)
  let event = last?.event
  let responseId = options.initialParticipationId
  let sequence = event?.sequence ?? 1
  if (last?.dispatch) {
    const { record } = last.dispatch
    const resumeDispatch = options.recoverUnstartedDispatch && !last.dispatch.participation
    if (resumeDispatch) options.onProgress?.(`等待角色第 ${sequence + 1} 次回应（恢复调度）`)
    const recovered = resumeDispatch
      ? await interaction.dispatch(sequence, options.scope, options.runtime, await options.grants(record.characterId), options.allowObservation, signal, true)
      : last.dispatch
    if (recovered.participation?.outcome.status !== 'responded') return { status: 'needs-review', sequence, participationId: record.participationId } as const
    responseId = record.participationId
    sequence++
    event = undefined
  }
  for (let handled = 0; handled < options.maxEvents; handled++) {
    signal?.throwIfAborted()
    if (!event) {
      const conditions = await options.conditions(sequence, responseId)
      signal?.throwIfAborted()
      event = await interaction.append(sequence, responseId, conditions)
    }
    const savedEvent = event === last?.event ? last : undefined
    if (event.actions.length) {
      if (!savedEvent?.actions) options.onProgress?.(`第 ${sequence} 次互动 · 判断 ${event.actions.length} 个行动`)
      await interaction.judgeActions(sequence, options.choose, options.judge, signal)
    }
    const { characterId, conditions } = event
    if (options.finishAfterInitialResponse && (sequence !== 1 || conditions.participants.length !== 1 ||
      conditions.participants[0]?.characterId !== characterId)) throw new Error('单人单回合场景需要唯一在场角色的首个回应')
    if (!savedEvent?.decision && !options.finishAfterInitialResponse) options.onProgress?.(`第 ${sequence} 次互动 · 判断下一步`)
    const decision = options.finishAfterInitialResponse
      ? await interaction.decide(sequence, conditions.version, async () => JSON.stringify({
        perceptions: [{ characterId, status: 'uncertain', reason: '本场景只记录这名角色自己的回应', observations: [] }],
        next: { kind: 'end', reason: '已完成本场景约定的一次角色回应' },
      }), signal)
      : await interaction.decide(sequence, conditions.version, options.choose, signal, options.recoverUnstartedDispatch,
        options.sceneGoal, options.checkEnd, options.allowObservation)
    if (decision.next.kind !== 'respond') return {
      status: decision.next.kind, sequence, ...(options.sceneGoal && decision.next.kind !== 'end' ? { reason: decision.next.reason } : {}),
    } as const
    if (options.finishAfterInitialResponse) throw new Error('已保存的调度要求下一回合，与单回合配置不符')
    options.onProgress?.(`等待角色第 ${sequence + 1} 次回应`)
    const dispatch = await interaction.dispatch(sequence, options.scope, options.runtime, await options.grants(decision.next.characterId), options.allowObservation, signal)
    if (dispatch.participation?.outcome.status !== 'responded') return { status: 'needs-review', sequence, participationId: dispatch.record.participationId } as const
    responseId = dispatch.record.participationId
    sequence++
    event = undefined
  }
  return { status: 'limit', sequence: sequence - 1 } as const
}
