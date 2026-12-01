import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { planInputSchema, type PlanInput, type PlanRecord } from '../records/story-record-formats.js'
import { PlanStore } from '../records/story-store.js'
import { runDigest, storyRunDigestSchema, storyRunIdSchema, type openStoryRunRecords } from '../run/run-records.js'
import { openStory, readOutcome, type StoryRoots } from '../story-execution/story-query.js'
import type { inspectStoryEvidence } from './story-evidence.js'

const requestKey = 'story-next-round.request'
const linkKey = 'story-next-round.plan'
const requestSchema = z.object({
  previousPlanId: storyRunIdSchema, completionDigest: storyRunDigestSchema,
  inputDigest: storyRunDigestSchema, planningTaskId: storyRunIdSchema,
}).strict()
const linkSchema = z.object({ planId: storyRunIdSchema, digest: storyRunDigestSchema }).strict()
export type PlanNextRound = (input: PlanInput, planningTaskId: string, signal: AbortSignal) => Promise<PlanRecord>
type Evidence = Awaited<ReturnType<typeof inspectStoryEvidence>>

async function completionVersion(roots: StoryRoots, previousPlanId: string, evidence: Evidence) {
  const { progress, stories } = evidence
  if (progress.status !== 'completed') throw new Error(`上一轮尚未完成：${previousPlanId}`)
  const { store, node, decision, plan } = await openStory(roots, previousPlanId)
  const result = await readOutcome(store, node, decision)
  if (!result) throw new Error(`上一轮缺少已核对的根回报：${node.storyId}`)
  const assessment = await store.readStoryStep(previousPlanId, node.storyId, 'assessment')
  if (assessment.kind !== 'assessment') throw new Error(`上一轮缺少最终评估：${node.storyId}`)
  const directReports = []
  for (const { result: report } of progress.confirmed ?? []) {
    const step = await store.readStoryStep(previousPlanId, report.storyId, 'decision')
    if (step.kind === 'decision' && step.value.kind === 'direct') {
      if (report.formatVersion !== 2) throw new Error(`上一轮回报缺少场景引用：${report.storyId}`)
      directReports.push(report)
    }
  }
  const settlements = directReports.map(report => {
    const story = stories.find(item => item.storyId === report.storyId)
    if (!story?.scenes || !isDeepStrictEqual(story.scenes.map(scene => scene.sceneId), report.sceneIds)) {
      throw new Error(`上一轮回报与场景证据不一致：${report.storyId}`)
    }
    return story.scenes.map(({ sceneId, settlement, runtime, world }) => {
      if (!settlement || settlement.status === 'unresolved' ||
          (runtime && (runtime.status !== 'settled' || !isDeepStrictEqual(runtime.result, settlement)))) {
        throw new Error(`上一轮场景或排期结算待核查：${sceneId}`)
      }
      if (world?.status === 'needs-verification') throw new Error(`上一轮世界效果待核查：${sceneId}`)
      const receipts = world?.status === 'verified'
        ? world.checks.flatMap(check => check.status === 'verified' ? [check.receipt] : [])
          .sort((a, b) => a.operationId.localeCompare(b.operationId))
        : []
      return { settlement, receipts, worldStatus: world?.status, runtimeVerified: runtime?.status === 'settled' }
    })
  })
  return runDigest({ plan, result, assessment, reports: progress.confirmed, settlements })
}

/** 持有上一轮的执行权时，取得或续做同一个显式下一轮请求。 */
export async function startNextStoryRound(roots: StoryRoots, records: Awaited<ReturnType<typeof openStoryRunRecords>>,
  previousPlanId: string, requestId: string, input: PlanInput, inspect: () => Promise<Evidence>, planNext: PlanNextRound, signal: AbortSignal) {
  storyRunIdSchema.parse(requestId)
  const data = planInputSchema.parse(input)
  signal.throwIfAborted()
  const inspectCompletion = async () => completionVersion(roots, previousPlanId, await inspect())
  const completionDigest = await inspectCompletion()
  const inputDigest = runDigest(data)
  let request = await records.read(requestId, requestKey, requestSchema)
  signal.throwIfAborted()
  if (!request) {
    request = await records.publish(requestId, requestKey, requestSchema,
      { previousPlanId, completionDigest, inputDigest, planningTaskId: randomUUID() }) ??
      await records.read(requestId, requestKey, requestSchema)
  }
  if (!request || request.previousPlanId !== previousPlanId || request.inputDigest !== inputDigest ||
      request.completionDigest !== completionDigest) throw new Error(`下一轮请求与已保存的输入或完成证据冲突：${requestId}`)

  const store = await PlanStore.open(roots.planRoot, [...roots.protectedRoots, roots.collaborationRoot])
  const link = await records.read(requestId, linkKey, linkSchema)
  if (link) {
    const plan = await store.read(link.planId)
    if (plan.id === previousPlanId || link.digest !== runDigest(plan) || !isDeepStrictEqual(plan.input, data)) {
      throw new Error(`下一轮规划关联无法核对：${requestId}`)
    }
    signal.throwIfAborted()
    return { requestId, previousPlanId, plan }
  }
  const plan = await planNext(data, request.planningTaskId, signal)
  if (plan.id === previousPlanId || !isDeepStrictEqual(plan.input, data) ||
      !isDeepStrictEqual(await store.read(plan.id), plan)) throw new Error(`下一轮规划归属不匹配：${requestId}`)
  if (await inspectCompletion() !== completionDigest) throw new Error(`上一轮完成证据在规划期间变化：${requestId}`)
  signal.throwIfAborted()
  await records.save(requestId, linkKey, linkSchema, { planId: plan.id, digest: runDigest(plan) })
  return { requestId, previousPlanId, plan }
}
