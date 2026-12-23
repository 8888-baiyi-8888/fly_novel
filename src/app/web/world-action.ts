import { z } from 'zod'

const uuid = z.uuid()
const version = z.string().min(1).max(200)
export const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('generate') }),
  z.object({ action: z.literal('confirm-draft'), version, confirm: z.literal(true) }),
  z.object({ action: z.literal('discuss'), prompt: z.string().trim().min(1).max(12000) }),
  z.object({ action: z.literal('check') }),
  z.object({ action: z.literal('publish'), id: uuid, version, confirm: z.literal(true),
    acknowledged: z.array(z.object({ reportId: uuid, scope: z.string().min(1) }).strict()) }),
  z.object({ action: z.literal('prepare-delivery') }),
  z.object({ action: z.literal('complete-delivery'), id: uuid, version, confirm: z.literal(true),
    deferred: z.array(uuid), acknowledged: z.array(z.string().min(1)) }),
])
