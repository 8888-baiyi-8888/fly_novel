import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { LlmError } from '@fly-novel/llm'
import { z } from 'zod'
import { openStoryRunRecords } from '../legacy/run/run-records.js'
import { PlanStore } from '../legacy/storage/store.js'
import { openStory } from '../legacy/story/story-query.js'
import { sceneSetupRecordSchema, taskSchema, type SceneSetupRecord } from '../legacy/story/types.js'

type Roots = Parameters<typeof openStory>[0]
export type SceneRuntimeTask = Pick<SceneSetupRecord, 'runId' | 'storyId' | 'sceneId'>

export interface SceneRuntimeOptions {
  /** 现有真实目录，须与业务记录和受保护资料目录隔离。 */
  readonly sessionRoot: string
  /** 可信应用启动并释放导演实例。Manager 恢复时复用传入的 Session ID，运行失败通过拒绝传播。 */
  readonly runDirector: (sessionId: string, prompt: string, signal: AbortSignal | undefined, scene: Readonly<SceneRuntimeTask>, resume?: boolean) => Promise<void>
}

const contextSchema = z.object({ setup: sceneSetupRecordSchema, task: taskSchema }).strict()
const sessionIdSchema = z.string().regex(/^scene-director-[0-9a-f-]{36}$/)
const startSchema = z.object({ sessionId: sessionIdSchema, context: contextSchema }).strict()
const endSchema = z.object({
  sessionId: sessionIdSchema,
  status: z.enum(['returned', 'failed', 'cancelled']),
}).strict()

export async function loadSceneContext(roots: Roots, { runId, storyId, sceneId }: SceneRuntimeTask) {
  const { store, node, decision } = await openStory(roots, runId, storyId)
  if (decision?.kind !== 'direct') throw new Error('场景任务须归属直接演绎的故事')
  const setup = await store.readSceneSetup(runId, storyId, sceneId)
  return { store, context: { setup, task: node.task } }
}

const key = (sceneId: string, step: 'start' | 'end') => `scene-runtime.${sceneId}.${step}`

/** 独占发布单场首次领取。 */
export function claimSceneRuntime(records: Awaited<ReturnType<typeof openStoryRunRecords>>, context: z.infer<typeof contextSchema>, sessionId: string) {
  return records.publish(context.setup.runId, key(context.setup.sceneId, 'start'), startSchema, { sessionId, context })
}

/** 重读领取与退出，校验它们与当前场景上下文的关联。 */
export async function readSceneRuntimeClaim(
  records: Awaited<ReturnType<typeof openStoryRunRecords>>, context: z.infer<typeof contextSchema>,
) {
  const { runId, sceneId } = context.setup
  // 先读退出记录，避免将并发启动后随即退出的场景误判为缺少领取记录。
  const end = await records.read(runId, key(sceneId, 'end'), endSchema)
  const start = await records.read(runId, key(sceneId, 'start'), startSchema)
  if (end && (!start || end.sessionId !== start.sessionId)) throw new Error('场景运行退出记录与领取不匹配')
  if (!start) return undefined
  if (!isDeepStrictEqual(start.context, context)) throw new Error('场景运行记录与故事任务或场景设置不匹配')
  return { ...start, status: end?.status ?? 'started' as const }
}

/** 打开场景任务入口。每场仅领取一次，业务记录和导演 Session 分开保存。 */
export async function openSceneRuntime(roots: Roots, { sessionRoot, runDirector }: SceneRuntimeOptions) {
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  await PlanStore.open(sessionRoot, [storyRoots.planRoot, storyRoots.collaborationRoot, ...storyRoots.protectedRoots])
  const records = await openStoryRunRecords(storyRoots.collaborationRoot, [storyRoots.planRoot, ...storyRoots.protectedRoots, sessionRoot])

  async function inspectLoaded({ store, context }: Awaited<ReturnType<typeof loadSceneContext>>) {
    const { runId, storyId, sceneId } = context.setup
    const claim = await readSceneRuntimeClaim(records, context)
    if (claim) return claim
    if (await store.readSceneResult(context.setup)) return { status: 'blocked' as const, reason: 'scene-result' as const }
    if ((await store.listCharacterParticipationIds(runId, storyId, sceneId)).length) {
      return { status: 'blocked' as const, reason: 'character-participation' as const }
    }
    return { status: 'ready' as const }
  }

  return Object.freeze({
    /** 只读查询启动条件及运行状态。仅有领取记录表示运行中或退出结果待核查。 */
    async inspect(task: SceneRuntimeTask) {
      return inspectLoaded(await loadSceneContext(storyRoots, task))
    },
    /** 从直接演绎回调启动已保存的场景。Turn 返回仅更新运行状态。 */
    async run(task: SceneRuntimeTask, signal?: AbortSignal) {
      signal?.throwIfAborted()
      const loaded = await loadSceneContext(storyRoots, task)
      const state = await inspectLoaded(loaded)
      if (state.status === 'blocked') {
        const evidence = state.reason === 'scene-result' ? '场景结果' : '角色参与记录'
        throw new Error(`已有${evidence}，不能启动新的场景运行任务`)
      }
      if (state.status !== 'ready') throw new Error('场景运行任务已领取')
      const { context } = loaded
      const { runId, sceneId } = context.setup
      const sessionId = `scene-director-${randomUUID()}`
      const prompt = `组织本场演绎。场景设置与故事任务：${JSON.stringify(context)}`
      signal?.throwIfAborted()
      if (!await claimSceneRuntime(records, context, sessionId)) throw new Error('场景运行任务已领取或同一运行步骤已保存不同内容')
      try {
        await runDirector(sessionId, prompt, signal, { runId, storyId: context.setup.storyId, sceneId })
      } catch (error) {
        const status = signal?.aborted && (error === signal.reason || (error instanceof LlmError && error.code === 'ABORTED'))
          ? 'cancelled' : 'failed'
        try {
          await records.save(runId, key(sceneId, 'end'), endSchema, { sessionId, status })
        } catch (recordError) {
          throw new AggregateError([error, recordError], '场景导演运行失败且退出状态保存失败')
        }
        throw error
      }
      return records.save(runId, key(sceneId, 'end'), endSchema, { sessionId, status: 'returned' })
    },
  })
}
