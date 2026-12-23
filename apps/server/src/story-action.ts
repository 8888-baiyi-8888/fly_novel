import { z } from 'zod'

const uuid = z.uuid()
const text = z.string().trim()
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
