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
export const storyActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('plan') }).strict(),
  z.object({ action: z.literal('advance') }).strict(),
  z.object({ action: z.literal('review'), storyId: uuid, reviewId: uuid,
    choice: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('accept'), optionId: text.min(1).max(200) }).strict(),
      z.object({ kind: z.literal('cancel') }).strict(),
    ]),
  }).strict(),
])

export type CreateStoryRun = z.infer<typeof createStoryRunSchema>
export type StoryRun = z.infer<typeof storyRunSchema>
export type StoryAction = z.infer<typeof storyActionSchema>
export type StoryDelivery = Awaited<ReturnType<typeof import('../../../world-init/recovery/delivery.js').readDeliveredWorldSnapshot>> & { sourcePath: string }
