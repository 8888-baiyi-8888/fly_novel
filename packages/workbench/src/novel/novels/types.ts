import { z } from 'zod'
import type { NovelOperations, NovelWorkspaceOptions } from '@fly-novel/novel-writing'

export interface ExistingNovelBinding extends NovelWorkspaceOptions {
  id: string
  worldId: string
  writable?: boolean
}

export const managedNovelSchema = z.object({
  formatVersion: z.literal(2), id: z.uuid(), worldId: z.string().min(1).refine(id => id.trim() === id),
  createdAt: z.iso.datetime(),
  source: z.object({ storyRunId: z.uuid(), deliveryId: z.uuid() }).strict().nullable(),
}).strict()

// 仅用来隔离可核实归属的坏记录，业务操作仍须完整解析。
export const novelOwnerSchema = managedNovelSchema.pick({ worldId: true }).loose()

export type ManagedNovel = z.infer<typeof managedNovelSchema>
export const manualNovelSchema = z.strictObject({
  id: z.uuidv4().toLowerCase(),
  title: z.string().trim().min(1).max(48).refine(title => !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(title)),
})

export const profileSchema = manualNovelSchema.pick({ title: true }).extend({
  version: z.string().regex(/^[a-f0-9]{64}$/),
  synopsis: z.string().refine(text => !/[\ud800-\udfff]/u.test(text)),
})

export type CreateNovelInput = { storyRunId: string; deliveryId: string; confirm: true }

export type ChapterAction =
  | { action: 'save'; version: string; body: string }
  | { action: 'evaluate'; version: string }
  | { action: 'cancel-evaluation' }

export interface ReviewJob {
  status: 'running' | 'failed' | 'completed' | 'cancelled'
  controller: AbortController
  done: Promise<void>
}

export interface WebBatchHistoryContext {
  directory: string
  key: string
  workbench: Pick<NovelOperations, 'listChapterBatches'>
  writable: boolean
}

export interface WebBatchContext extends WebBatchHistoryContext {
  workbench: NovelOperations
}

export interface BatchPreparation {
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  batchId?: string
  reason?: string
}

export interface BatchJob {
  action: 'prepare' | 'confirm' | 'advance'
  batchId?: string
  controller: AbortController
  done?: Promise<void>
}
