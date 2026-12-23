import { z } from 'zod'

const uuid = z.uuid()
const text = z.string().trim()
export const createStoryRunSchema = z.object({
  deliveryId: uuid, name: text.min(1).max(120), task: text.min(1).max(12000),
  facts: z.array(text.min(1).max(4000)).max(100), directions: z.array(text.min(1).max(4000)).max(100),
}).strict()
export const storyRunSchema = createStoryRunSchema.extend({
  formatVersion: z.literal(1), id: uuid, worldId: z.string().min(1),
  createdAt: z.iso.datetime(), deliveryDigest: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()


export type CreateStoryRun = z.infer<typeof createStoryRunSchema>
export type StoryRun = z.infer<typeof storyRunSchema>
export type StoryAction =
  | { action: 'plan' }
  | { action: 'advance' }
  | { action: 'review'; storyId: string; reviewId: string; choice: { kind: 'accept'; optionId: string } | { kind: 'cancel' } }
export type StoryDelivery = Awaited<ReturnType<typeof import('@fly-novel/world-init').readDeliveredWorldSnapshot>> & { sourcePath: string }
