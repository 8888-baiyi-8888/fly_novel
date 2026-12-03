import { z } from 'zod'
import type { NovelOperations, NovelWorkspaceOptions } from '../../../novel-writing/index.js'

export interface ExistingNovelBinding extends NovelWorkspaceOptions {
  id: string
  worldId: string
  writable?: boolean
}

export const createNovelSchema = z.object({ storyRunId: z.uuid(), deliveryId: z.uuid(), confirm: z.literal(true) }).strict()

export const managedNovelSchema = z.object({
  formatVersion: z.literal(1), id: z.uuid(), worldId: z.string().trim().min(1),
  storyRunId: z.uuid(), deliveryId: z.uuid(), createdAt: z.iso.datetime(),
}).strict()

export type ManagedNovel = z.infer<typeof managedNovelSchema>
export type CreateNovelInput = z.infer<typeof createNovelSchema>

export interface WebBatchContext {
  directory: string
  key: string
  workbench: NovelOperations
  writable: boolean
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
