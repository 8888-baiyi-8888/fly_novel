import { isDeepStrictEqual } from 'node:util'
import { openStoryRunRecords } from './legacy/run/run-records.js'
import { openStory, readOutcome } from './legacy/story/story-query.js'
import type { StorySimulationInput } from './story-simulation.js'
import { simulationSchema } from './legacy/story/types.js'
import { sceneCharacterOperation } from './scene/scene-character-interaction.js'
import { openSceneExecution } from './scene/scene-execution.js'
import { readSceneRuntimeClaim } from './scene/scene-runtime.js'
import type { openSceneRuntimeManager } from './scene/scene-runtime-manager.js'
import { bindStoryAssistance } from './story-assistance.js'

type Roots = Parameters<typeof openStory>[0]
type SceneRunner = Pick<Awaited<ReturnType<typeof openSceneRuntimeManager>>, 'run'> & {
  readNarration?(sessionId: string): Promise<string | undefined>
}

/** 可信应用根据已核对的子故事任务装配场景执行。 */
export type OpenStoryScenes = (input: Readonly<Omit<StorySimulationInput, 'recordSceneResult' | 'reportEarly'> &
  Awaited<ReturnType<typeof bindStoryAssistance>>>, signal: AbortSignal) => Promise<SceneRunner>

/** 把已有故事树分派的直接演绎任务交给 Scene Runtime Manager。 */
export function bindStorySceneExecution(roots: Roots, openScenes: OpenStoryScenes) {
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  async function dispatch(input: StorySimulationInput, signal: AbortSignal) {
    signal.throwIfAborted()
    const { runId, storyId, task, preparation, mapNeed } = input
    const { store, node, parent, decision } = await openStory(storyRoots, runId, storyId)
    if (!parent || decision?.kind !== 'direct') throw new Error('只有获准直接演绎的子故事可分派场景')
    if (!isDeepStrictEqual(task, node.task) || preparation !== decision.preparation ||
      !isDeepStrictEqual(mapNeed, 'mapNeed' in decision ? decision.mapNeed : undefined)) {
      throw new Error('场景分派与已保存的子故事任务不匹配')
    }
    if (await readOutcome(store, node, decision)) throw new Error('子故事已有回报，不能再次分派场景')
    signal.throwIfAborted()
    const records = await openStoryRunRecords(storyRoots.collaborationRoot, [storyRoots.planRoot, ...storyRoots.protectedRoots])
    const assistance = await bindStoryAssistance(records, store, input, parent.storyId, signal)
    const runner = await openScenes({ runId, storyId, task: node.task, preparation, mapNeed, ...assistance }, signal)
    signal.throwIfAborted()
    const outcome = await runner.run({ runId, storyId }, signal)
    signal.throwIfAborted()
    return { outcome, runner, store, records }
  }
  return Object.freeze({
    async run(input: StorySimulationInput, signal: AbortSignal) {
      return (await dispatch(input, signal)).outcome
    },
    /** 重读已结算场景，生成故事树可保存的实际演绎依据。 */
    async simulate(input: StorySimulationInput, signal: AbortSignal) {
      const { runId, storyId, task } = input
      const { outcome, runner, store, records } = await dispatch(input, signal)
      if (outcome.status === 'running') throw new Error(`子故事已有执行者：${storyId}`)
      if (outcome.status === 'blocked') throw new Error(`场景尚未获准：${outcome.scene.sceneId}，${outcome.reason}`)
      if (outcome.status === 'needs-verification') throw new Error(`场景执行待核查：${outcome.reference}，${outcome.reason}`)
      const results = await store.readSettledScenes(runId, storyId)
      if (!results.length || !isDeepStrictEqual(results, outcome.results)) throw new Error(`场景执行结果与已保存结算不一致：${storyId}`)
      const evidence = []
      for (const result of results) {
        signal.throwIfAborted()
        const scene = { runId, storyId, sceneId: result.sceneId }
        const setup = await store.readSceneSetup(runId, storyId, scene.sceneId)
        const claim = await readSceneRuntimeClaim(records, { setup, task })
        if (!claim) {
          evidence.push({ sceneId: scene.sceneId, settlementEvidence: result.simulation.evidence })
          continue
        }
        const view = await (await openSceneExecution(storyRoots, scene)).inspect()
        const replies = view.operationResults.flatMap(({ request, outcome }) =>
          request.operation === sceneCharacterOperation && outcome.status === 'completed'
            ? [{ requestId: request.requestId, character: request.input, reply: outcome.result, evidence: outcome.evidenceRefs }]
            : [])
        const directorNarration = await runner.readNarration?.(claim.sessionId)
        evidence.push({ sceneId: scene.sceneId, settlementEvidence: result.simulation.evidence, replies, directorNarration })
      }
      signal.throwIfAborted()
      return simulationSchema.parse({ kind: 'simulation', summary: results.map(result => result.simulation.summary).join('\n'),
        changes: results.flatMap(result => result.simulation.changes), unresolved: results.flatMap(result => result.simulation.unresolved),
        evidence: JSON.stringify(evidence),
      })
    },
  })
}
