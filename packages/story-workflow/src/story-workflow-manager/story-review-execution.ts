import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { StoryNode } from '../records/story-record-formats.js'
import type { CollaborationStore } from '../records/story-store.js'
import { reviewChoiceSchema, reviewRecordSchema, storyReviewBasis, verifyReview, type StoryReviewChoice, type StoryReviewOptions,
  type StoryReviewDecision } from '../records/story-review.js'
import { readArrangement } from '../story-execution/story-query.js'

/** 在故事执行权内建立首份审阅。获准后沿用已保存的顺序。 */
export async function reviewStoryArrangement(store: CollaborationStore, node: StoryNode, options: StoryReviewOptions, signal?: AbortSignal) {
  const { decision, review } = await readArrangement(store, node)
  if (decision?.kind !== 'split') throw new Error('审阅要求已保存的父故事安排')
  if (review) {
    if (review.decision?.choice.kind === 'accept') return
    if (review.decision?.choice.kind === 'cancel') return { status: 'cancelled' as const, reviewId: review.review.reviewId }
    return { status: 'pending' as const }
  }
  for (const child of decision.children) {
    if (await store.hasStoryRecords(node.runId, child.id)) throw new Error('首个子项已开始，无法补建审阅')
  }
  signal?.throwIfAborted()
  const alternatives = await options.alternatives?.(structuredClone(node), structuredClone(decision.children)) ?? []
  const openedAt = Date.now()
  const record = reviewRecordSchema.parse({
    formatVersion: 1, runId: node.runId, storyId: node.storyId, reviewId: randomUUID(),
    basis: storyReviewBasis(node, decision.children), task: node.task, children: decision.children,
    options: [{ id: 'original', label: '按当前安排继续', order: decision.children.map(child => child.id) }, ...alternatives],
    recommended: 'original', openedAt, deadline: options.policy.mode === 'timed' ? openedAt + options.policy.timeoutMs : null,
  })
  verifyReview(record, node, decision.children)
  signal?.throwIfAborted()
  if (!await store.saveReview(record)) throw new Error('故事审阅已由另一调用方创建')
  return { status: 'pending' as const }
}

/** 此操作与推进共用持久执行权。传入 undefined 时只结算已到期的推荐方案。 */
export async function saveReviewChoice(store: CollaborationStore, node: StoryNode, reviewId: string,
  choice: StoryReviewChoice | undefined, signal: AbortSignal) {
  const view = await readArrangement(store, node)
  const review = view.review?.review
  if (!review || review.reviewId !== reviewId || view.decision?.kind !== 'split') throw new Error('找不到匹配的故事审阅版本')
  const selected = choice === undefined ? { kind: 'accept' as const, optionId: review.recommended } : reviewChoiceSchema.parse(choice)
  const source = choice === undefined ? 'timeout' as const : 'user' as const
  const existing = view.review?.decision
  if (existing) {
    if (existing.source === source && isDeepStrictEqual(existing.choice, selected)) return existing
    throw new Error('故事审阅已有其他决定')
  }
  for (const child of view.decision.children) {
    if (await store.hasStoryRecords(node.runId, child.id)) throw new Error('已有子项推进，无法提交审阅决定')
  }
  signal.throwIfAborted()
  const decidedAt = Date.now()
  if (source === 'timeout' && (review.deadline === null || decidedAt < review.deadline)) throw new Error('审阅尚未到期或没有期限')
  if (source === 'user' && review.deadline !== null && decidedAt >= review.deadline) throw new Error('用户审阅已过期')
  const decision: StoryReviewDecision = {
    formatVersion: 1, runId: node.runId, storyId: node.storyId, reviewId, choice: selected, source, decidedAt,
  }
  verifyReview(review, node, view.decision.children, decision)
  if (!await store.saveReviewDecision(decision)) throw new Error('故事审阅决定已被占用')
  return decision
}
