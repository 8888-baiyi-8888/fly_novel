import {
  bindStorySceneExecution,
  openSceneRuntime as openRuntime,
  openSceneRuntimeInspector,
  openSceneRuntimeManager as openRuntimeManager,
  openStoryTreeExecution,
  runDirectStory as runDirect,
  runStoryDecision as runDecision,
  runStoryAssessment,
  runStoryPlanning as runPlanning,
  type OpenStoryScenes,
  type PlanInput,
  type SceneRuntimeManagerOptions,
  type StoryDecisionTask,
  type StoryReviewOptions,
  type StoryTreeOptions,
  type StoryWorldEvidence,
} from '@fly-novel/story-workflow'
import { bindSceneContinuation, bindSceneDirector, bindSceneDirectorInspection, readSceneDirectorNarration, type SceneDirectorConfig } from './agents/scene-director.js'
import { openStoryDirectors, storySessionStorage, type StoryDirectorOutputOptions } from './agents/story-director.js'

type StoryRuntimeOptions = Omit<StoryTreeOptions, 'simulate' | 'limit'> & StoryDirectorOutputOptions & {
  readonly storySessionRoot?: string
}

function bindStoryDirectors(options: StoryRuntimeOptions) {
  const open: Parameters<typeof runDecision>[2] = (scope, session) => openStoryDirectors(options, scope, session)
  return { open, storage: options.storySessionRoot === undefined ? undefined : storySessionStorage(options.storySessionRoot) }
}

/** 为独立场景入口绑定应用提供的导演模型与会话装配。 */
export function openSceneRuntime(roots: Parameters<typeof openRuntime>[0], config: SceneDirectorConfig) {
  return openRuntime(roots, { sessionRoot: config.sessionRoot, runDirector: bindSceneDirector(config, roots) })
}

/** 为新的最小子故事场景入口绑定导演、会话恢复和续场计划。 */
export function openSceneRuntimeManager(roots: Parameters<typeof openRuntimeManager>[0], config: SceneDirectorConfig,
  options: Pick<SceneRuntimeManagerOptions, 'checkPermit' | 'withScenePermit' | 'unresolved' | 'isTerminated' | 'readAdjustments'> = {}) {
  const binding = { ...config }
  return openRuntimeManager(roots, { ...options, sessionRoot: binding.sessionRoot,
    ...bindSceneDirectorInspection(binding, roots), runDirector: bindSceneDirector(binding, roots), planNext: bindSceneContinuation(binding, roots) })
}

export type StorySceneManagerOptions = Parameters<typeof openSceneRuntimeManager>[2]
export type ConfigureStoryScenes = (input: Parameters<OpenStoryScenes>[0], signal: AbortSignal) =>
  { director: SceneDirectorConfig; options?: StorySceneManagerOptions } |
  Promise<{ director: SceneDirectorConfig; options?: StorySceneManagerOptions }>

/** 以故事树的直接演绎任务装配场景导演、角色和排期授权。 */
export function bindStoryScenes(roots: Parameters<typeof openRuntimeManager>[0], configure: ConfigureStoryScenes) {
  return bindStorySceneExecution(roots, async (input, signal) => {
    const { director, options } = await configure(input, signal)
    const manager = await openSceneRuntimeManager(roots, { ...director, requestAssistance: input.requestAssistance },
      { ...options, isTerminated: input.isTerminated, readAdjustments: input.readAdjustments })
    return { run: manager.run, readNarration: sessionId => readSceneDirectorNarration(director, sessionId) }
  })
}

/** 为已分派的子故事装配导演，核对并执行它的演绎决定。 */
export function runStoryDecision(options: StoryRuntimeOptions,
  task: StoryDecisionTask, signal?: AbortSignal) {
  const { open, storage } = bindStoryDirectors(options)
  return runDecision(options, task, open, signal, storage)
}

/** 在一个子故事导演轮内分派场景并接收回报。调用方持有故事树执行权。 */
export function runDirectStory(options: StoryRuntimeOptions,
  task: StoryDecisionTask, configure: ConfigureStoryScenes, signal?: AbortSignal) {
  const { simulate } = bindStoryScenes(options, configure)
  const { open, storage } = bindStoryDirectors(options)
  return runDirect(options, task, open, simulate, signal, storage)
}

/** 通过规划工具创建已保存的初步规划。 */
export function runStoryPlanning(options: StoryRuntimeOptions & { readonly planningTaskId?: string }, input: PlanInput, signal?: AbortSignal) {
  const { open, storage } = bindStoryDirectors(options)
  const taskId = options.planningTaskId
  if (Boolean(storage) !== (taskId !== undefined)) throw new Error('持久规划须同时配置会话目录和规划任务 ID')
  return runPlanning(options, input, open, signal, storage && taskId !== undefined ? { storage, taskId } : undefined)
}

export interface StoryDiagnosticsOptions {
  readonly scene?: Pick<SceneDirectorConfig, 'sessionRoot' | 'recoverWorldTool'> & Pick<SceneRuntimeManagerOptions, 'checkPermit'> & {
    readonly requirePermitReceipt?: boolean
  }
  readonly world?: StoryWorldEvidence
}

/** 打开正式故事入口，按各规划已保存的执行方式推进。 */
export async function openStoryExecution(options: StoryRuntimeOptions & Pick<StoryTreeOptions, 'limit'> & {
  readonly review?: StoryReviewOptions
  readonly diagnostics?: StoryDiagnosticsOptions
  readonly sessionRootBinding?: string
},
  planId: string, configure: ConfigureStoryScenes) {
  const { simulate } = bindStoryScenes(options, configure)
  const { open, storage } = bindStoryDirectors(options)
  const sceneDiagnostics = options.diagnostics?.scene
  const scene = sceneDiagnostics && await openSceneRuntimeInspector(options, { ...sceneDiagnostics,
    ...bindSceneDirectorInspection(sceneDiagnostics, options) })
  return openStoryTreeExecution({ ...options, simulate }, open(), planId, {
    sessionRoot: options.storySessionRoot,
    sessionRootBinding: options.sessionRootBinding,
    decide: (task, signal) => runDecision(options, task, open, signal, storage),
    perform: (task, signal) => runDirect(options, task, open, simulate, signal, storage),
    assess: (task, signal) => runStoryAssessment(options, task, open, signal, storage),
  }, options.review, {
    evidence: { scene, world: options.diagnostics?.world },
    planNext: storage && ((input, taskId, signal) => createStoryPlan({ ...options, planningTaskId: taskId }, input, signal)),
  })
}

/** 通过规划工具保存初步规划。缺少有效提交时拒绝调用。 */
export async function createStoryPlan(options: Parameters<typeof runStoryPlanning>[0], input: PlanInput, signal?: AbortSignal) {
  const result = await runStoryPlanning(options, input, signal)
  if (result.status !== 'completed') throw new Error('故事导演没有提交可核对的规划', { cause: result })
  return result.plan
}
