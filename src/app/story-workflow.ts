import {
  bindStorySceneExecution, childDirector, createNextStoryPlan as createNextPlan, createStoryPlan as createPlan, openSceneRuntime as openRuntime, openSceneRuntimeManager as openRuntimeManager,
  runStoryCollaboration as runCollaboration, runStorySiblings as runSiblings, runStoryTree as runTree,
  runStorySceneInteraction as runInteraction, type PlanInput, type SceneWorldRuleJudge,
  type StoryCharacterScope, type StorySceneInteraction, type StoryTreeOptions,
  type StoryPlanningOptions, type StoryCollaborationOptions, type SceneRuntimeManagerOptions, type OpenStoryScenes,
  openStoryTreeExecution,
} from '../story-workflow/index.js'
import { bindSceneContinuation, bindSceneDirector, bindSceneDirectorInspection, readSceneDirectorNarration, type SceneDirectorConfig } from './agents/scene-director.js'
import { openStoryDirectors, type StoryDirectorOutputOptions } from './agents/story-director.js'

export {
  type StoryTreeOptions,
  type StoryPlanningOptions,
  type StoryCollaborationOptions,
  readStoryPlan,
  readStoryCollaboration,
  readStorySimulation,
  readStorySiblingDecision,
  readStoryRoundResult,
  readStory,
  inspectStoryProgress,
  readStoryReview,
  refreshStoryReview,
  settleStoryReview,
  submitStoryReview,
  type StoryReviewOptions,
  type StoryReview,
  type StoryReviewChoice,
  type StoryReviewConfiguration,
  type StoryReviewIdentity,
  type StoryReviewProposals,
  createStoryScene,
  listStoryScenes,
  readStoryScene,
  bindStoryWorld,
  prepareStoryWorldInput,
  bindStoryCharacters,
  type StoryCharacterScope,
  type StoryCharacterCandidate,
  type CharacterKnowledgeGrant,
  openStoryCharacterRuntime,
  type StoryCharacterConfig,
  openStoryEvents,
  openStoryWorldSchedule,
  type ScheduledExperience,
  type ScheduledScenePermit,
  type ScheduleRoute,
  type ScheduleSlot,
  type WorldSchedule,
  openStoryConvoyState,
  type AuthorizeConvoyChange,
  type ConvoyProposal,
  type WorldObjective,
  openStorySceneInteraction,
  type SceneInteractionIdentity,
  type SceneWorldRuleJudge,
  type StorySceneInteraction,
  type SceneInteractionConditions,
  createStorySceneWithMap,
  inspectStoryMapScene,
  readStoryMapCheck,
  readStoryMapProposal,
  readStorySceneWorldEvidence,
  requestStoryMapProposal,
  type StoryMapScope,
  type SceneResultInput,
  type SceneSetupInput,
} from '../story-workflow/index.js'

type DirectorModel = Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>

/** 为独立场景入口绑定应用提供的导演模型与会话装配。 */
export function openSceneRuntime(roots: Parameters<typeof openRuntime>[0], config: SceneDirectorConfig) {
  return openRuntime(roots, { sessionRoot: config.sessionRoot, runDirector: bindSceneDirector(config, roots) })
}

/** 为新的最小子故事场景入口绑定导演、会话恢复和续场计划。 */
export function openSceneRuntimeManager(roots: Parameters<typeof openRuntimeManager>[0], config: SceneDirectorConfig,
  options: Pick<SceneRuntimeManagerOptions, 'checkPermit' | 'withScenePermit' | 'unresolved' | 'isTerminated' | 'readAdjustments' | 'saveSetup'> = {}) {
  const binding = { ...config }
  return openRuntimeManager(roots, { ...options, sessionRoot: binding.sessionRoot,
    ...bindSceneDirectorInspection(binding, roots), runDirector: bindSceneDirector(binding, roots), planNext: bindSceneContinuation(binding, roots) })
}

export type StorySceneManagerOptions = Parameters<typeof openSceneRuntimeManager>[2]
export type ConfigureStoryScenes = (input: Parameters<OpenStoryScenes>[0], signal: AbortSignal) =>
  { director: SceneDirectorConfig; options?: StorySceneManagerOptions } |
  Promise<{ director: SceneDirectorConfig; options?: StorySceneManagerOptions }>

/** 以故事树的直接演绎任务装配场景导演与地图、角色和排期授权。 */
export function bindStoryScenes(roots: Parameters<typeof openRuntimeManager>[0], configure: ConfigureStoryScenes) {
  return bindStorySceneExecution(roots, async (input, signal) => {
    const { director, options } = await configure(input, signal)
    if (input.mapNeed && !options?.saveSetup) throw new Error('子故事的地图需求尚未绑定核对与场景保存入口')
    const manager = await openSceneRuntimeManager(roots, { ...director, requestAssistance: input.requestAssistance },
      { ...options, isTerminated: input.isTerminated, readAdjustments: input.readAdjustments })
    return { run: manager.run, readNarration: sessionId => readSceneDirectorNarration(director, sessionId) }
  })
}

/** 装配可恢复的故事树和实际场景执行。规划仍从 createStoryPlan 开始。 */
export function openStoryExecution(options: Omit<StoryTreeOptions, 'simulate'> & StoryDirectorOutputOptions, planId: string,
  configure: ConfigureStoryScenes) {
  const { simulate } = bindStoryScenes(options, configure)
  return openStoryTreeExecution({ ...options, simulate }, openStoryDirectors(options), planId)
}

function chooseWithChildDirector(options: DirectorModel, signal?: AbortSignal) {
  return childDirector(openStoryDirectors(options), signal)
}

/** 由当前子导演为一个已保存的场景提出参与请求。 */
export function selectStoryCharacters(scope: StoryCharacterScope, sceneId: string, candidates: readonly string[],
  options: DirectorModel, signal?: AbortSignal, requireOne = false) {
  return scope.select(sceneId, candidates, chooseWithChildDirector(options, signal), requireOne)
}

export function decideStorySceneInteraction(interaction: StorySceneInteraction, sequence: number, conditionsVersion: string,
  options: DirectorModel, signal?: AbortSignal, repair = false,
  sceneGoal?: string, checkEnd?: Parameters<StorySceneInteraction['decide']>[6], allowObservation?: Parameters<StorySceneInteraction['dispatch']>[4]) {
  return interaction.decide(sequence, conditionsVersion, chooseWithChildDirector(options, signal), signal, repair, sceneGoal, checkEnd, allowObservation)
}

export function judgeStorySceneActions(interaction: StorySceneInteraction, sequence: number,
  options: DirectorModel, judge?: SceneWorldRuleJudge, signal?: AbortSignal) {
  return interaction.judgeActions(sequence, chooseWithChildDirector(options, signal), judge, signal)
}

export function runStorySceneInteraction(interaction: StorySceneInteraction,
  options: Omit<Parameters<typeof runInteraction>[1], 'choose'> & { director: DirectorModel }, signal?: AbortSignal) {
  return runInteraction(interaction, { ...options, choose: chooseWithChildDirector(options.director, signal) }, signal)
}

export function createStoryPlan(options: StoryPlanningOptions & StoryDirectorOutputOptions, input: PlanInput, signal?: AbortSignal) {
  return createPlan(options, openStoryDirectors(options), input, signal)
}
export function runStoryCollaboration(options: StoryCollaborationOptions, planId: string, eventId: string, signal?: AbortSignal) {
  return runCollaboration(options, openStoryDirectors(options), planId, eventId, signal)
}

/** 顺序推进规划中的兄弟故事。 */
export function runStorySiblings(options: StoryCollaborationOptions, planId: string, signal?: AbortSignal) {
  return runSiblings(options, openStoryDirectors(options), planId, signal)
}

/** 逐层推进一轮故事，演绎仍由调用方提供模拟器。 */
export function runStoryTree(options: StoryTreeOptions & StoryDirectorOutputOptions, planId: string, signal?: AbortSignal) {
  return runTree(options, openStoryDirectors(options), planId, signal)
}

/** 从上次返回的暂停批次继续。本次可重新指定演绎数量。 */
export function continueStoryTree(options: StoryTreeOptions & StoryDirectorOutputOptions, planId: string, batch: number, signal?: AbortSignal) {
  return runTree(options, openStoryDirectors(options), planId, signal, batch)
}
/** 上一轮结束后，用更新的输入开启新一轮规划。 */
export function createNextStoryPlan(options: StoryPlanningOptions & { collaborationRoot: string }, previousPlanId: string, input: PlanInput, signal?: AbortSignal) {
  return createNextPlan(options, openStoryDirectors(options), previousPlanId, input, signal)
}
