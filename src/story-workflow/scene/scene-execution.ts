import { openStoryRunRecords } from '../legacy/run/run-records.js'
import { loadSceneContext, readSceneRuntimeClaim, type SceneRuntimeTask } from './scene-runtime.js'

type Roots = Parameters<typeof loadSceneContext>[0]

/** 为可信调用方打开已领取的单场业务查询。每次查询重读场景结果。 */
export async function openSceneExecution(roots: Roots, scope: SceneRuntimeTask) {
  const scene = { ...scope }
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  const records = await openStoryRunRecords(storyRoots.collaborationRoot, [storyRoots.planRoot, ...storyRoots.protectedRoots])

  async function load() {
    const { store, context } = await loadSceneContext(storyRoots, scene)
    const claim = await readSceneRuntimeClaim(records, context)
    if (!claim) throw new Error('场景尚未被 Scene Runtime 领取')
    return { store, setup: context.setup, sessionId: claim.sessionId }
  }

  const { sessionId } = await load()
  return Object.freeze({
    async inspect() {
      const current = await load()
      if (current.sessionId !== sessionId) throw new Error('场景执行的导演 Session 已变化')
      const result = await current.store.readSceneResult(current.setup)
      return { setup: current.setup, sessionId, status: result?.status ?? 'pending' as const, result }
    },
  })
}
