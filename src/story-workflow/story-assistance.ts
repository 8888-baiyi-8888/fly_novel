import { readdir } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { openStoryRunRecords, runDigest } from './legacy/run/run-records.js'
import type { CollaborationStore } from './legacy/storage/store.js'
import { readIfPresent } from './legacy/story/story-query.js'
import { storyNoticeInputSchema, type StoryNoticeDecision } from './legacy/story/types.js'
import { SceneRecoveryBlocked } from './scene/scene-runtime-manager.js'
import type { SceneRuntimeTask } from './scene/scene-runtime.js'
import type { StorySimulationInput } from './story-simulation.js'

const intentSchema = storyNoticeInputSchema.extend({ sceneId: z.string().min(1), order: z.number().int().positive() }).strict()

/** 保存可重读的上级求助请求，旧裁决仍由故事树登记为本次演绎的决定。 */
export async function bindStoryAssistance(records: Awaited<ReturnType<typeof openStoryRunRecords>>,
  store: CollaborationStore, { runId, storyId, reportEarly }: StorySimulationInput, signal: AbortSignal,
) {
  const prefix = `story-assistance.${storyId}.`
  const filePrefix = `${runId}.${prefix}`
  const suffix = '.run.json'
  const readDecision = (id: string) => readIfPresent(store.readStoryNotice(runId, storyId, id, 'decision'))
  let terminalScene: string | undefined
  let pending: string | undefined
  const adjustments: Array<Extract<StoryNoticeDecision, { action: 'adjust' }>> = []
  const accept = (decision: StoryNoticeDecision, sceneId: string) => {
    if (decision.action === 'adjust') adjustments.push(decision)
    if (decision.action === 'terminate') terminalScene = sceneId
    return decision
  }
  const intents: Array<z.infer<typeof intentSchema>> = []
  for (const file of await readdir(records.root)) {
    if (!file.startsWith(filePrefix) || !file.endsWith(suffix)) continue
    const id = file.slice(filePrefix.length, -suffix.length)
    const intent = await records.read(runId, prefix + id, intentSchema)
    if (!intent || intent.id !== id) throw new Error('上级协助记录身份不匹配')
    intents.push(intent)
  }
  intents.sort((a, b) => a.order - b.order)
  for (const [index, intent] of intents.entries()) {
    if (intent.order !== index + 1 || terminalScene) throw new Error('上级协助记录顺序不匹配')
    await store.readSceneSetup(runId, storyId, intent.sceneId)
    if ((await readDecision(intent.id))?.kind !== 'decision') throw new SceneRecoveryBlocked(intent.id, '上级协助结果待核查')
    const decision = await reportEarly({ id: intent.id, situation: intent.situation }, 'recorded')
    accept(decision, intent.sceneId)
  }
  return {
    async requestAssistance(scene: Readonly<SceneRuntimeTask>, situation: string, requestSignal: AbortSignal) {
      signal.throwIfAborted()
      requestSignal.throwIfAborted()
      if (scene.runId !== runId || scene.storyId !== storyId) throw new Error('上级协助请求与当前故事不匹配')
      await store.readSceneSetup(runId, storyId, scene.sceneId)
      const hash = runDigest([runId, storyId, scene.sceneId, situation])
      const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
      const key = prefix + id
      const existing = await records.read(runId, key, intentSchema)
      if (existing) {
        const expected = { id, situation, sceneId: scene.sceneId, order: existing.order }
        if (!isDeepStrictEqual(existing, expected)) throw new Error('协助请求与已保存原请求不一致')
        if ((await readDecision(id))?.kind !== 'decision') throw new SceneRecoveryBlocked(id, '上级协助结果待核查')
        return reportEarly({ id, situation: existing.situation }, 'recorded')
      }
      if (pending || terminalScene) throw new Error('当前故事不能提交新的上级协助请求')
      const intent = intentSchema.parse({ id, situation, sceneId: scene.sceneId, order: intents.length + 1 })
      pending = id
      if (!await records.publish(runId, key, intentSchema, intent)) throw new SceneRecoveryBlocked(id, '上级协助已被另一调用方领取')
      intents.push(intent)
      const decision = await reportEarly({ id, situation: intent.situation })
      pending = undefined
      return accept(decision, scene.sceneId)
    },
    async isTerminated(scene: Readonly<SceneRuntimeTask>) {
      if (pending) throw new SceneRecoveryBlocked(pending, '上级协助结果待核查')
      return terminalScene === scene.sceneId
    },
    readAdjustments() {
      return structuredClone(adjustments)
    },
  }
}
