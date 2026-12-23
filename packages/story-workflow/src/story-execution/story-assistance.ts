import { readdir } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { openStoryRunRecords, runDigest } from '../run/run-records.js'
import type { CollaborationStore } from '../records/story-store.js'
import { readIfPresent } from './story-query.js'
import { storyNoticeInputSchema, type StoryNoticeDecision } from '../records/story-record-formats.js'
import { SceneRecoveryBlocked } from '../scene-runtime-manager/scene-recovery-errors.js'
import type { SceneRuntimeTask } from '../scene-runtime/scene-runtime.js'
import type { StorySimulationInput } from './story-simulation.js'

const intentSchema = storyNoticeInputSchema.extend({ sceneId: z.string().min(1), order: z.number().int().positive() }).strict()
type Records = Awaited<ReturnType<typeof openStoryRunRecords>>

/** 按原请求顺序核对场景、汇报和裁决。 */
export async function readStoryAssistance(records: Records, store: CollaborationStore,
  { runId, storyId, parentStoryId }: { runId: string; storyId: string; parentStoryId: string },
) {
  const prefix = `story-assistance.${storyId}.`
  const filePrefix = `${runId}.${prefix}`
  const suffix = '.run.json'
  const intents: Array<z.infer<typeof intentSchema>> = []
  for (const file of await readdir(records.root)) {
    if (!file.startsWith(filePrefix) || !file.endsWith(suffix)) continue
    const id = file.slice(filePrefix.length, -suffix.length)
    const intent = await records.read(runId, prefix + id, intentSchema)
    if (!intent || intent.id !== id) throw new Error('上级协助记录身份不匹配')
    intents.push(intent)
  }
  intents.sort((a, b) => a.order - b.order)
  const entries: Array<{ intent: z.infer<typeof intentSchema>; decision: StoryNoticeDecision }> = []
  for (const [index, intent] of intents.entries()) {
    if (intent.order !== index + 1 || entries.at(-1)?.decision.action === 'terminate') throw new Error('上级协助记录顺序不匹配')
    await store.readSceneSetup(runId, storyId, intent.sceneId)
    const report = await readIfPresent(store.readStoryNotice(runId, storyId, intent.id, 'report'))
    const decision = await readIfPresent(store.readStoryNotice(runId, storyId, intent.id, 'decision'))
    if (report?.kind !== 'report' || decision?.kind !== 'decision') throw new SceneRecoveryBlocked(intent.id, '上级协助结果待核查')
    if (report.parentStoryId !== parentStoryId || decision.parentStoryId !== parentStoryId) throw new Error('上级协助分派与直接上级不匹配')
    entries.push({ intent, decision: decision.value })
  }
  return entries
}

/** 保存可重读的上级求助请求，旧裁决仍由故事树登记为本次演绎的决定。 */
export async function bindStoryAssistance(records: Records, store: CollaborationStore,
  { runId, storyId, reportEarly }: StorySimulationInput, parentStoryId: string, signal: AbortSignal,
) {
  const prefix = `story-assistance.${storyId}.`
  const readDecision = (id: string) => readIfPresent(store.readStoryNotice(runId, storyId, id, 'decision'))
  let terminalScene: string | undefined
  let pending: string | undefined
  const adjustments: Array<Extract<StoryNoticeDecision, { action: 'adjust' }>> = []
  const accept = (decision: StoryNoticeDecision, sceneId: string) => {
    if (decision.action === 'adjust') adjustments.push(decision)
    if (decision.action === 'terminate') terminalScene = sceneId
    return decision
  }
  const saved = await readStoryAssistance(records, store, { runId, storyId, parentStoryId })
  let order = saved.length
  for (const { intent } of saved) {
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
      const intent = intentSchema.parse({ id, situation, sceneId: scene.sceneId, order: order + 1 })
      pending = id
      if (!await records.publish(runId, key, intentSchema, intent)) throw new SceneRecoveryBlocked(id, '上级协助已被另一调用方领取')
      order++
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
