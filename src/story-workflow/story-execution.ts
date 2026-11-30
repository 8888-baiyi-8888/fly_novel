import { isDeepStrictEqual } from 'node:util'
import { openStory, readOutcome } from './legacy/story/story-query.js'
import type { StorySimulationInput } from './legacy/story/simulation.js'
import type { openSceneRuntimeManager } from './scene/scene-runtime-manager.js'

type Roots = Parameters<typeof openStory>[0]
type SceneRunner = Pick<Awaited<ReturnType<typeof openSceneRuntimeManager>>, 'run'>

/** 可信应用根据已核对的子故事任务装配场景执行。 */
export type OpenStoryScenes = (input: Readonly<Omit<StorySimulationInput, 'recordSceneResult'>>, signal: AbortSignal) => Promise<SceneRunner>

/** 把已有故事树分派的直接演绎任务交给 Scene Runtime Manager。 */
export function bindStorySceneExecution(roots: Roots, openScenes: OpenStoryScenes) {
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  return async (input: StorySimulationInput, signal: AbortSignal) => {
    signal.throwIfAborted()
    const { runId, storyId, task, preparation, mapNeed, reportEarly } = input
    const { store, node, parent, decision } = await openStory(storyRoots, runId, storyId)
    if (!parent || decision?.kind !== 'direct') throw new Error('只有获准直接演绎的子故事可分派场景')
    if (!isDeepStrictEqual(task, node.task) || preparation !== decision.preparation ||
      !isDeepStrictEqual(mapNeed, 'mapNeed' in decision ? decision.mapNeed : undefined)) {
      throw new Error('场景分派与已保存的子故事任务不匹配')
    }
    if (await readOutcome(store, node, decision)) throw new Error('子故事已有回报，不能再次分派场景')
    signal.throwIfAborted()
    const runner = await openScenes({ runId, storyId, task: node.task, preparation, mapNeed, reportEarly }, signal)
    signal.throwIfAborted()
    return runner.run({ runId, storyId }, signal)
  }
}
