import { randomUUID } from 'node:crypto'
import { bootstrapAgents } from '@fly-novel/agents'
import type { PlanInput } from '../story-workflow/types.js'
import type { StoryCharacterScope } from './story-character-participation.js'
import type { SceneWorldRuleJudge, StorySceneInteraction } from './story-scene-interaction.js'
import type { SceneInteractionConditions } from '../story-workflow/scene-interaction.js'
import type { StoryTreeOptions } from '../story-workflow/workflow.js'
import { createNextStoryPlan as createNextPlan } from '../story-workflow/workflow.js'
export type { StoryTreeOptions } from '../story-workflow/workflow.js'
import { createStoryPlan as createPlan, runStoryCollaboration as runCollaboration, runStorySiblings as runSiblings, runStoryTree as runTree, type ManagedStoryTree, type OpenDirectors, type StoryPlanningOptions, type StoryCollaborationOptions } from '../story-workflow/workflow.js'
export type { StoryPlanningOptions, StoryCollaborationOptions } from '../story-workflow/workflow.js'
export { readStoryPlan, readStoryCollaboration, readStorySimulation, readStorySiblingDecision, readStoryRoundResult } from '../story-workflow/workflow.js'
export { readStory } from '../story-workflow/story-query.js'
export { inspectStoryProgress, readStoryReview, refreshStoryReview, settleStoryReview, submitStoryReview, type StoryReviewOptions } from '../story-workflow/progress.js'
export type { StoryReview, StoryReviewChoice, StoryReviewConfiguration, StoryReviewIdentity, StoryReviewProposals } from '../story-workflow/user-review.js'
export { createStoryScene, listStoryScenes, readStoryScene } from '../story-workflow/scenes.js'
export { bindStoryWorld, prepareStoryWorldInput } from './story-world-materials.js'
export { bindStoryCharacters, type StoryCharacterScope, type StoryCharacterCandidate } from './story-character-participation.js'
export type { CharacterKnowledgeGrant } from '../story-workflow/character-participation.js'
export { openStoryCharacterRuntime, type StoryCharacterConfig } from './story-character-runtime.js'
export { openStoryEvents } from './story-event.js'
export { openStoryWorldSchedule, type ScheduledExperience, type ScheduledScenePermit } from './story-world-schedule.js'
export type { ScheduleRoute, ScheduleSlot, WorldSchedule } from '../story-workflow/world-schedule.js'
export { openStoryConvoyState, type AuthorizeConvoyChange } from './story-convoy-state.js'
export type { ConvoyProposal } from '../story-workflow/convoy-state.js'
export type { WorldObjective } from '../story-workflow/world-progress.js'
export { openStorySceneInteraction, type SceneInteractionIdentity, type SceneWorldRuleJudge, type StorySceneInteraction } from './story-scene-interaction.js'
export type { SceneInteractionConditions } from '../story-workflow/scene-interaction.js'
export { createStorySceneWithMap, inspectStoryMapScene, readStoryMapCheck, readStoryMapProposal, readStorySceneWorldEvidence, requestStoryMapProposal, type StoryMapScope } from './story-map-scene.js'
export type { SceneResultInput, SceneSetupInput } from '../story-workflow/types.js'

function directors(options: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>): OpenDirectors {
  return async () => {
    const framework = await bootstrapAgents()
    return {
      create: role => framework.manager.create({ id: role + '-' + randomUUID(), presetId: 'director-agent', pluginConfigs: {
        'agent-loop-runtime': { provider: options.provider, model: options.model },
        llm: { adapters: [{ providers: [options.provider], adapter: options.adapter }] },
      } }),
      dispose: () => framework.manager.disposeAll(),
    }
  }
}

/** 由当前子导演为一个已保存的场景提出参与请求。 */
export function selectStoryCharacters(scope: StoryCharacterScope, sceneId: string, candidates: readonly string[],
  options: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>, signal?: AbortSignal, requireOne = false) {
  return scope.select(sceneId, candidates, childDirector(options, signal), requireOne)
}

export function decideStorySceneInteraction(interaction: StorySceneInteraction, sequence: number, conditionsVersion: string,
  options: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>, signal?: AbortSignal, repair = false,
  sceneGoal?: string, checkEnd?: Parameters<StorySceneInteraction['decide']>[6], allowObservation?: Parameters<StorySceneInteraction['dispatch']>[4]) {
  return interaction.decide(sequence, conditionsVersion, childDirector(options, signal), signal, repair, sceneGoal, checkEnd, allowObservation)
}

export function judgeStorySceneActions(interaction: StorySceneInteraction, sequence: number,
  options: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>, judge?: SceneWorldRuleJudge, signal?: AbortSignal) {
  return interaction.judgeActions(sequence, childDirector(options, signal), judge, signal)
}

/** 从首个角色响应或已保存的互动位置推进。遇到终态或未知结果时交回调用方。 */
export async function runStorySceneInteraction(interaction: StorySceneInteraction, options: {
  initialParticipationId: string
  director: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>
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
      await judgeStorySceneActions(interaction, sequence, options.director, options.judge, signal)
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
      : await decideStorySceneInteraction(interaction, sequence, conditions.version, options.director, signal, options.recoverUnstartedDispatch,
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

/** 装配一次子导演调用并在返回、失败或取消后释放实例。 */
export function childDirector(options: Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>, signal?: AbortSignal) {
  return async (prompt: string) => {
    signal?.throwIfAborted()
    const framework = await directors(options)()
    try {
      const director = await framework.create('child-director')
      const cancel = () => director.cancel()
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        signal?.throwIfAborted()
        const output = await director.run({ prompt })
        signal?.throwIfAborted()
        return output.content
      } finally { signal?.removeEventListener('abort', cancel) }
    } finally { await framework.dispose() }
  }
}
export function createStoryPlan(options: StoryPlanningOptions, input: PlanInput, signal?: AbortSignal) {
  return createPlan(options, directors(options), input, signal)
}
/** 正式运行已保存启动意图时，沿其规划身份保存导演结果。 */
export function createReservedStoryPlan(options: StoryPlanningOptions, planId: string, input: PlanInput, signal?: AbortSignal) {
  return createPlan(options, directors(options), input, signal, planId)
}
export function runStoryCollaboration(options: StoryCollaborationOptions, planId: string, eventId: string, signal?: AbortSignal) {
  return runCollaboration(options, directors(options), planId, eventId, signal)
}

/** 顺序推进规划中的兄弟故事。 */
export function runStorySiblings(options: StoryCollaborationOptions, planId: string, signal?: AbortSignal) {
  return runSiblings(options, directors(options), planId, signal)
}

/** 逐层推进一轮故事，演绎仍由调用方提供模拟器。 */
export function runStoryTree(options: StoryTreeOptions, planId: string, signal?: AbortSignal) {
  return runTree(options, directors(options), planId, signal)
}

/** 从上次返回的暂停批次继续。本次可重新指定演绎数量。 */
export function continueStoryTree(options: StoryTreeOptions, planId: string, batch: number, signal?: AbortSignal) {
  return runTree(options, directors(options), planId, signal, batch)
}
/** 统一入口独占运行后使用其持久化导演输出及恢复配置。 */
export function runManagedStoryTree(options: StoryTreeOptions, planId: string, managed: ManagedStoryTree, signal: AbortSignal, batch?: number) {
  return runTree(options, directors(options), planId, signal, batch, managed)
}

/** 上一轮结束后，用更新的输入开启新一轮规划。 */
export function createNextStoryPlan(options: StoryPlanningOptions & { collaborationRoot: string }, previousPlanId: string, input: PlanInput, signal?: AbortSignal) {
  return createNextPlan(options, directors(options), previousPlanId, input, signal)
}
