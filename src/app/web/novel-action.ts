import { z } from 'zod'

export const createNovelSchema = z.object({ storyRunId: z.uuid(), deliveryId: z.uuid(), confirm: z.literal(true) }).strict()

const draftVersion = z.string().regex(/^[a-f0-9]{64}$/)
export const chapterActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), version: draftVersion, body: z.string().trim().min(1) }).strict(),
  z.object({ action: z.literal('evaluate'), version: draftVersion }).strict(),
  z.object({ action: z.literal('cancel-evaluation') }).strict(),
])
