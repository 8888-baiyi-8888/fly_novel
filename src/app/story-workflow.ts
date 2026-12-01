import {
  bindStorySceneExecution, createStoryPlan as createPlan, openSceneRuntime as openRuntime,
  openSceneRuntimeManager as openRuntimeManager, openStoryTreeExecution,
  type OpenStoryScenes, type PlanInput, type SceneRuntimeManagerOptions, type StoryPlanningOptions, type StoryTreeOptions,
} from '../story-workflow/index.js'
import { bindSceneContinuation, bindSceneDirector, bindSceneDirectorInspection, readSceneDirectorNarration, type SceneDirectorConfig } from './agents/scene-director.js'
import { openStoryDirectors, type StoryDirectorOutputOptions } from './agents/story-director.js'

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

/** 装配故事导演，生成并保存初步规划。 */
export function createStoryPlan(options: StoryPlanningOptions & StoryDirectorOutputOptions, input: PlanInput, signal?: AbortSignal) {
  return createPlan(options, openStoryDirectors(options), input, signal)
}
