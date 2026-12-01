import { z } from 'zod'
import type { SceneResultRecord } from '../records/scene-record-formats.js'
import type { StoryStep } from '../records/story-record-formats.js'
import type { CollaborationStore } from '../records/story-store.js'
import type { openSceneRuntimeInspector } from '../scene-runtime-manager/scene-runtime-manager.js'

const text = z.string().trim().min(1)
const operationSchema = z.object({ operationId: text, eventId: text, stateVersion: text }).strict()
const receiptSchema = operationSchema.extend({ runId: text, storyId: text, sceneId: text }).strict()
export type SceneWorldEffect = z.infer<typeof operationSchema>

export interface StoryWorldEvidence {
  /** 从授权或业务意图读取该场必须核对的效果。空数组表示该场没有要求。 */
  required(result: Readonly<SceneResultRecord>): Promise<readonly SceneWorldEffect[]>
  /** 由可信服务核对采用的事件和状态后，返回已生效的持久回执。 */
  readReceipt?(result: Readonly<SceneResultRecord>, operation: Readonly<SceneWorldEffect>): Promise<unknown>
}

export interface StoryEvidenceOptions {
  readonly scene?: Awaited<ReturnType<typeof openSceneRuntimeInspector>>
  readonly world?: StoryWorldEvidence
}

const reason = (error: unknown) => error instanceof Error ? error.message : '读取证据失败'

async function inspectWorld(result: SceneResultRecord, world?: StoryWorldEvidence) {
  if (!world) return { status: 'not-configured' as const }
  const operations = z.array(operationSchema).parse(await world.required(result))
  if (!operations.length) return { status: 'not-required' as const }
  if (new Set(operations.map(operation => operation.operationId)).size !== operations.length) throw new Error('世界效果操作身份重复')
  const checks = await Promise.all(operations.map(async operation => {
    const reference = operation.operationId
    if (!world.readReceipt) return { reference, status: 'unavailable' as const, reason: '未配置可信世界回执读取' }
    try {
      const raw = await world.readReceipt(result, operation)
      if (raw === undefined) return { reference, status: 'missing' as const, reason: '未读到已核验的事件和状态回执' }
      const receipt = receiptSchema.parse(raw)
      if (receipt.runId !== result.runId || receipt.storyId !== result.storyId || receipt.sceneId !== result.sceneId ||
          receipt.operationId !== operation.operationId || receipt.eventId !== operation.eventId || receipt.stateVersion !== operation.stateVersion) {
        return { reference, status: 'mismatch' as const, reason: '回执与场景、采用事件或状态版本不匹配' }
      }
      return { reference, status: 'verified' as const, receipt }
    } catch (error) {
      return { reference, status: 'needs-verification' as const, reason: reason(error) }
    }
  }))
  return { status: checks.every(check => check.status === 'verified') ? 'verified' as const : 'needs-verification' as const, checks }
}

interface ProgressEvidence {
  readonly status: string
  readonly current?: { storyId: string }
  readonly confirmed?: readonly { result: Extract<StoryStep, { kind: 'result' }> }[]
}

/** 从当前业务位置及已确认回报定位场景，读取各业务所有者提供的证据。 */
export async function inspectStoryEvidence<T extends ProgressEvidence>(store: CollaborationStore, runId: string,
  progress: T, options?: StoryEvidenceOptions) {
  const stories = new Map<string, string[]>()
  for (const { result } of progress.confirmed ?? []) {
    if (result.formatVersion === 2) stories.set(result.storyId, result.sceneIds)
  }
  if (progress.current && !stories.has(progress.current.storyId)) stories.set(progress.current.storyId, [])
  const evidence = await Promise.all([...stories].map(async ([storyId, reportSceneIds]) => {
    try {
      const setups = await store.listSceneSetups(runId, storyId)
      const scenes = await Promise.all(setups.map(async setup => {
        const { sceneId } = setup
        try {
          const settlement = await store.readSceneResult(setup)
          const runtime = await options?.scene?.({ runId, storyId, sceneId }).catch(error =>
            ({ status: 'needs-verification' as const, reference: sceneId, reason: reason(error) }))
          const world = settlement && settlement.status !== 'unresolved' ? await inspectWorld(settlement, options?.world).catch(error =>
            ({ status: 'needs-verification' as const, reference: sceneId, reason: reason(error) })) : undefined
          return { sceneId, settlement, runtime, world }
        } catch (error) {
          return { sceneId, reason: reason(error) }
        }
      }))
      const reading = await store.inspectSubstoryDocument(runId, storyId).catch(error =>
        ({ status: 'needs-verification' as const, reason: reason(error) }))
      return { storyId, reportSceneIds, scenes, reading }
    } catch (error) {
      return { storyId, reportSceneIds, reason: reason(error) }
    }
  }))
  return { progress, stories: evidence }
}
