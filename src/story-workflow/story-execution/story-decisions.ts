import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import { reportSchema, storyCompletionSchema, storyDecisionSchema, type StoryNode, type StoryStep } from '../records/story-record-formats.js'
import type { CollaborationStore } from '../records/story-store.js'
import { openStory, readIfPresent, readStory, type StoryRoots } from './story-query.js'
import { readStoryAssistance } from './story-assistance.js'
import { openStoryRunRecords } from '../run/run-records.js'

type Decision = z.infer<typeof storyDecisionSchema>
type Report = z.infer<typeof reportSchema>
type Assessment = z.infer<typeof storyCompletionSchema>
type Supplement = Extract<Assessment, { status: 'supplement' }>
type Target = Pick<StoryNode, 'runId' | 'storyId'>

export function storyReceiptPrompt(node: StoryNode, parent: StoryNode, report: Report, assessment?: Exclude<Assessment, Supplement>) {
  return `你是直接上级导演，请接收下级故事回报并简述进展，不编造已发生的事实：${JSON.stringify({ parent, node, report, assessment })}`
}

export async function saveStoryDecision(store: CollaborationStore, { runId, storyId }: Target, decision: Decision) {
  const value = decision.kind === 'split'
    ? { kind: decision.kind, children: decision.children.map(description => ({ id: randomUUID(), description })) }
    : decision
  await store.saveStoryStep({ formatVersion: 1, runId, storyId, kind: 'decision', value })
  return value
}

export async function saveStoryReport(store: CollaborationStore, { runId, storyId }: Target,
  report: Report, receipt: string, sceneIds?: string[]) {
  const fields = { runId, storyId, kind: 'result' as const, value: report, receipt }
  await store.saveStoryStep(sceneIds?.length ? { ...fields, formatVersion: 2, sceneIds } : { ...fields, formatVersion: 1 })
  const saved = await store.readStoryStep(runId, storyId, 'result')
  if (saved.kind !== 'result') throw new Error('故事结果类型不匹配')
  return saved
}

export async function saveStoryAssessment(store: CollaborationStore, { runId, storyId }: Target, value: Exclude<Assessment, Supplement>) {
  const step: Extract<StoryStep, { kind: 'assessment' }> = { formatVersion: 1, runId, storyId, kind: 'assessment', value }
  await store.saveStoryStep(step)
  return step
}

export async function saveStorySupplement(store: CollaborationStore, { runId, storyId }: Target, { description, reason }: Supplement) {
  const step: Extract<StoryStep, { kind: 'supplement' }> = {
    formatVersion: 1, runId, storyId, kind: 'supplement', value: { id: randomUUID(), description, reason },
  }
  await store.saveStoryStep(step)
  return step
}

/** 调用方持有故事树执行权，并提供当前获准推进的非根故事身份。 */
export async function submitStoryDecision(roots: StoryRoots, { runId, storyId }: Target, input: unknown, signal: AbortSignal) {
  const value = storyDecisionSchema.parse(input)
  const { store, node, parent, decision } = await openStory(roots, runId, storyId)
  if (!parent || decision) throw new Error('只有尚未决定演绎方式的子故事可以提交决定')
  signal.throwIfAborted()
  return saveStoryDecision(store, node, value)
}

/** 调用方持有故事树执行权并取得直属上级回执，引用从已结算记录派生。 */
export async function submitStoryReport(roots: StoryRoots, { runId, storyId }: Target, input: unknown,
  receive: (node: StoryNode, parent: StoryNode, report: Report, signal: AbortSignal) => Promise<string>, signal: AbortSignal) {
  const report = reportSchema.parse(input)
  const { store, node, parent, decision } = await openStory(roots, runId, storyId)
  if (!parent || decision?.kind !== 'direct') throw new Error('只有直接演绎的子故事可以提交场景回报')
  if (!await readIfPresent(store.readStoryStep(runId, storyId, 'simulation'))) throw new Error('子故事尚未保存演绎结果')
  if (await readIfPresent(store.readStoryStep(runId, storyId, 'result'))) throw new Error('子故事已有回报')
  const assessment = await readIfPresent(store.readStoryStep(runId, storyId, 'assessment'))
  if (assessment?.kind === 'assessment' &&
      (assessment.value.status !== 'terminated' || !isDeepStrictEqual(assessment.value.report, report))) {
    throw new Error('回报与已保存的终止评估不一致')
  }
  const scenes = await store.readSettledScenes(runId, storyId)
  if (!scenes.length) throw new Error('子故事缺少已核对的场景结算')
  const terminated = scenes.find(scene => scene.status === 'terminated')
  if (terminated && terminated !== scenes.at(-1)) throw new Error('子故事终止后仍有场景结算')
  if (terminated && !assessment) {
    const records = await openStoryRunRecords(roots.collaborationRoot, [roots.planRoot, ...roots.protectedRoots])
    const notice = (await readStoryAssistance(records, store, { runId, storyId, parentStoryId: parent.storyId })).at(-1)
    if (notice?.decision.action !== 'terminate' || notice.intent.sceneId !== terminated.sceneId) {
      throw new Error('终止场景缺少对应的上级裁决')
    }
    signal.throwIfAborted()
    await saveStoryAssessment(store, node, { status: 'terminated', reason: notice.decision.reason, report })
  }
  signal.throwIfAborted()
  const receipt = await receive(node, parent, report, signal)
  signal.throwIfAborted()
  return saveStoryReport(store, node, report, receipt, scenes.map(scene => scene.sceneId))
}

/** 调用方持有故事树执行权。依据已保存的子项进度保存评估或补充安排。 */
export async function submitStoryAssessment(roots: StoryRoots, { runId, storyId }: Target, input: unknown, signal: AbortSignal) {
  const value = storyCompletionSchema.parse(input)
  const view = await readStory(roots, runId, storyId)
  if (view.decision?.kind !== 'split' || view.children.some(child => child.status !== 'completed' && child.status !== 'cancelled')) {
    throw new Error('评估要求父故事的子项均已完成或取消')
  }
  const { store, node } = await openStory(roots, runId, storyId)
  if (await readIfPresent(store.readStoryStep(runId, storyId, 'assessment')) ||
      await readIfPresent(store.readStoryStep(runId, storyId, 'result'))) throw new Error('父故事已有最终评估或回报')
  if (value.status === 'supplement' && await readIfPresent(store.readStoryStep(runId, storyId, 'supplement'))) {
    throw new Error('父故事最多补充一个子故事')
  }
  signal.throwIfAborted()
  return value.status === 'supplement' ? saveStorySupplement(store, node, value) : saveStoryAssessment(store, node, value)
}
