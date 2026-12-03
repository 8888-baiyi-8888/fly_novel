import { readWorldApi } from './index.js'
import type { NovelBatch, NovelBatchDetail, NovelBatchHistory } from './types.js'

const labels: Record<NovelBatch['status'], string> = {
  'awaiting-confirmation': '等待确认', ready: '待创作', running: '创作中', completed: '已完成', failed: '创作失败', cancelled: '已停止',
}

export function batchStatus(status: NovelBatch['status']): string { return labels[status] }

const path = (worldId: string, novelId: string, batchId?: string) =>
  `/api/worlds/${encodeURIComponent(worldId)}/novels/${encodeURIComponent(novelId)}/batches${batchId ? '/' + encodeURIComponent(batchId) : ''}`

function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null }
function texts(value: unknown): value is string[] { return Array.isArray(value) && value.every(item => typeof item === 'string') }
function natural(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 }
function optionalText(value: unknown): boolean { return value === undefined || typeof value === 'string' }

function isBatch(value: unknown): value is NovelBatch {
  if (!object(value) || typeof value.id !== 'string' || typeof value.status !== 'string' || !Object.hasOwn(labels, value.status) ||
    !natural(value.chapterCount) || value.chapterCount < 1 || !natural(value.openedAt) || !natural(value.deadline) ||
    value.openedAt >= value.deadline || !optionalText(value.reason) || !texts(value.styles)) return false
  const { choices, protagonists, completedChapters } = value
  return object(choices) && optionalText(choices.style) && (choices.protagonistIds === undefined || texts(choices.protagonistIds)) &&
    Array.isArray(protagonists) && protagonists.every(item => object(item) && typeof item.id === 'string' && typeof item.name === 'string') &&
    Array.isArray(completedChapters) && completedChapters.every(item => object(item) && typeof item.id === 'string' && typeof item.title === 'string')
}

function isPreparation(value: unknown): value is NonNullable<NovelBatchHistory['preparation']> {
  return object(value) && typeof value.status === 'string' && ['running', 'completed', 'failed', 'cancelled'].includes(value.status) &&
    optionalText(value.batchId) && optionalText(value.reason)
}

export async function readBatchHistory(world: string, novel: string, signal: AbortSignal): Promise<NovelBatchHistory> {
  const value = await readWorldApi(path(world, novel), signal)
  if (!object(value) || !Array.isArray(value.batches) || !value.batches.every(isBatch) || typeof value.writable !== 'boolean' ||
    !natural(value.serverTime) || (value.preparation !== undefined && !isPreparation(value.preparation))) {
    throw new Error('章节批次记录格式无效。')
  }
  return { batches: value.batches, writable: value.writable, serverTime: value.serverTime, preparation: value.preparation }
}

export async function readBatch(world: string, novel: string, batch: string, signal: AbortSignal): Promise<NovelBatchDetail> {
  const value = await readWorldApi(path(world, novel, batch), signal)
  if (!object(value) || !isBatch(value.batch) || typeof value.writable !== 'boolean' || !natural(value.serverTime)) {
    throw new Error('章节批次详情格式无效。')
  }
  return { batch: value.batch, writable: value.writable, serverTime: value.serverTime }
}

export async function prepareBatch(world: string, novel: string, chapterCount: number, signal: AbortSignal): Promise<void> {
  await readWorldApi(path(world, novel), signal, { action: 'prepare', chapterCount })
}

export async function batchAction(world: string, novel: string, batch: string | undefined, action: object, signal: AbortSignal): Promise<void> {
  await readWorldApi(path(world, novel, batch), signal, action)
}
