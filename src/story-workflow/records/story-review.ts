import { z } from 'zod'
import { runDigest } from '../run/run-records.js'
import { taskSchema, type StoryNode } from './story-record-formats.js'
import type { CollaborationStore } from './story-store.js'

const id = z.string().uuid()
const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000)
const label = z.string().trim().min(1)
const optionSchema = z.object({ id: label, label, order: z.array(id).min(1) }).strict()
export const storyReviewPolicySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('wait') }).strict(),
  z.object({ mode: z.literal('timed'), timeoutMs: z.number().int().positive().max(8_640_000_000_000_000) }).strict(),
])
export type StoryReviewPolicy = z.infer<typeof storyReviewPolicySchema>
type Child = { id: string; description: string }
export interface StoryReviewOptions {
  readonly policy: StoryReviewPolicy
  /** 可信调用方可提供使用同一批子项的替代顺序。 */
  alternatives?(story: StoryNode, children: readonly Child[]): Promise<readonly z.infer<typeof optionSchema>[]> | readonly z.infer<typeof optionSchema>[]
}
export const reviewRecordSchema = z.object({
  formatVersion: z.literal(1), runId: id, storyId: id, reviewId: id,
  basis: z.string().regex(/^[a-f0-9]{64}$/),
  task: taskSchema,
  children: z.array(z.object({ id, description: label }).strict()).min(1),
  options: z.array(optionSchema).min(1), recommended: label, openedAt: timestamp, deadline: timestamp.nullable(),
}).strict()
export const reviewChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('accept'), optionId: label }).strict(),
  z.object({ kind: z.literal('cancel') }).strict(),
])
export type StoryReviewChoice = z.infer<typeof reviewChoiceSchema>
export const reviewDecisionSchema = z.object({
  formatVersion: z.literal(1), runId: id, storyId: id, reviewId: id,
  choice: reviewChoiceSchema, source: z.enum(['user', 'timeout']), decidedAt: timestamp,
}).strict()
export type StoryReviewRecord = z.infer<typeof reviewRecordSchema>
export type StoryReviewDecision = z.infer<typeof reviewDecisionSchema>

export function storyReviewBasis(node: StoryNode, children: readonly Child[]) { return runDigest([node, children]) }

export function verifyReview(review: StoryReviewRecord, node: StoryNode, children: readonly Child[], decision?: StoryReviewDecision) {
  if (review.basis !== storyReviewBasis(node, children) || review.basis !== storyReviewBasis({ ...node, task: review.task }, review.children)) {
    throw new Error(`审阅依据已变化：${review.reviewId}`)
  }
  const childIds = new Set(children.map(child => child.id))
  if (childIds.size !== children.length || childIds.has(node.storyId)) throw new Error(`审阅子项身份无效：${review.reviewId}`)
  const optionIds = new Set<string>()
  for (const option of review.options) {
    if (optionIds.has(option.id) || option.order.length !== childIds.size ||
        new Set(option.order).size !== childIds.size || option.order.some(childId => !childIds.has(childId))) {
      throw new Error(`审阅方案重复或子项不匹配：${option.id}`)
    }
    optionIds.add(option.id)
  }
  if (!optionIds.has(review.recommended) || (review.deadline !== null && review.deadline <= review.openedAt)) {
    throw new Error(`审阅推荐或期限无效：${review.reviewId}`)
  }
  if (!decision) return
  const { choice, source, decidedAt } = decision
  if (decision.reviewId !== review.reviewId || decidedAt < review.openedAt ||
      (choice.kind === 'accept' && !optionIds.has(choice.optionId)) ||
      (source === 'timeout' && (review.deadline === null || decidedAt < review.deadline ||
        choice.kind !== 'accept' || choice.optionId !== review.recommended)) ||
      (source === 'user' && review.deadline !== null && decidedAt >= review.deadline)) {
    throw new Error(`审阅决定与安排、选项或期限不匹配：${review.reviewId}`)
  }
}

export async function readStoryReview(store: CollaborationStore, node: StoryNode, children: readonly Child[]) {
  // 先读决定，避免并发启动后立刻提交决定时读到不一致的关联。
  const decision = await store.readReviewDecision(node.runId, node.storyId)
  const review = await store.readReview(node.runId, node.storyId)
  if (!review) {
    if (decision) throw new Error(`审阅决定缺少对应记录：${node.storyId}`)
    return
  }
  verifyReview(review, node, children, decision)
  return { review, decision }
}
