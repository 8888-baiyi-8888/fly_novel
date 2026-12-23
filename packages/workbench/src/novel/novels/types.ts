import { z } from 'zod'
import type { NovelOperations, NovelWorkspaceOptions } from '@fly-novel/novel-writing'

export interface ExistingNovelBinding extends NovelWorkspaceOptions {
  id: string
  worldId: string
  writable?: boolean
}

export const managedNovelSchema = z.object({
  formatVersion: z.literal(1), id: z.uuid(), worldId: z.string().trim().min(1),
  storyRunId: z.uuid(), deliveryId: z.uuid(), createdAt: z.iso.datetime(),
}).strict()

export type ManagedNovel = z.infer<typeof managedNovelSchema>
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
