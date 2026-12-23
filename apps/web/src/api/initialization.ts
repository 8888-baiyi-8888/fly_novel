import { readWorldApi } from './index.js'
import type { DeliveryDetail, DeliverySummary, SnapshotDocument } from '@fly-novel/contracts'
import type { InitializationState } from './types.js'

const endpoint = (id: string) => `/api/worlds/${encodeURIComponent(id)}`
function record(data: unknown): data is Record<string, unknown> {
  return typeof data === 'object' && data !== null
}
function fields(data: unknown, keys: string[]): data is Record<string, string> {
  return record(data) && keys.every(key => typeof data[key] === 'string')
}
function textArray(data: unknown): data is string[] {
  return Array.isArray(data) && data.every(item => typeof item === 'string')
}
function documents(data: unknown): data is SnapshotDocument[] {
  return Array.isArray(data) && data.every(item => fields(item, ['title', 'content']))
}
function summary(data: unknown): data is DeliverySummary {
  return record(data) && typeof data.id === 'string' && typeof data.createdAt === 'string' &&
    Number.isFinite(Date.parse(data.createdAt)) && typeof data.resourceCount === 'number'
}
function isInitialization(data: unknown): data is InitializationState {
  if (!record(data) || !fields(data.world, ['id', 'name', 'idea'])) return false
  const { operation, draft, candidate, review, delivery, confirmed } = data
  return (operation === undefined || (record(operation) && typeof operation.status === 'string' &&
    ['running', 'completed', 'failed', 'cancelled'].includes(operation.status) && typeof operation.action === 'string' && textArray(operation.messages))) &&
    (confirmed === undefined || typeof confirmed === 'boolean') &&
    (draft === undefined || (record(draft) && typeof draft.version === 'string' && documents(draft.artifacts))) &&
    (candidate === undefined || fields(candidate, ['id', 'summary', 'content'])) &&
    (review === undefined || (record(review) && typeof review.id === 'string' && typeof review.version === 'string' &&
      Array.isArray(review.scopes) && review.scopes.every(item => fields(item, ['reportId', 'name', 'status', 'reason'])) &&
      Array.isArray(review.changes) && review.changes.every(item => record(item) && record(item.difference) &&
        typeof item.difference.startLine === 'number' && textArray(item.difference.removed) && textArray(item.difference.added)))) &&
    (delivery === undefined || (record(delivery) && typeof delivery.id === 'string' && typeof delivery.version === 'string' &&
      documents(delivery.artifacts) && textArray(delivery.uncovered) &&
      Array.isArray(delivery.deferred) && delivery.deferred.every(item => fields(item, ['id', 'summary']))))
}

export async function createWorld(name: string, idea: string, signal: AbortSignal): Promise<string> {
  const data = await readWorldApi('/api/worlds', signal, { name, idea })
  if (!fields(data, ['id'])) throw new Error('创建结果格式无效。')
  return data.id
}

export async function readInitialization(id: string, signal: AbortSignal): Promise<InitializationState> {
  const data = await readWorldApi(`${endpoint(id)}/initialization`, signal)
  if (!isInitialization(data)) throw new Error('初始化进度格式无效。')
  return data
}

export async function watchInitialization(id: string, signal: AbortSignal, render: (state: InitializationState) => void) {
  let state = await readInitialization(id, signal)
  while (true) {
    render(state)
    if (state.operation?.status !== 'running') return state
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted()
      const stop = () => { clearTimeout(timer); reject(signal.reason) }
      const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, 1000)
      signal.addEventListener('abort', stop, { once: true })
    })
    state = await readInitialization(id, signal)
  }
}

export async function sendInitialization(id: string, action: object, signal: AbortSignal): Promise<void> {
  await readWorldApi(`${endpoint(id)}/initialization`, signal, action)
}

export async function cancelInitialization(id: string, signal: AbortSignal): Promise<void> {
  await readWorldApi(`${endpoint(id)}/initialization/cancel`, signal, {})
}

export async function listDeliveries(id: string, signal: AbortSignal): Promise<DeliverySummary[]> {
  const data = await readWorldApi(`${endpoint(id)}/deliveries`, signal)
  if (!Array.isArray(data) || !data.every(summary)) throw new Error('交付列表格式无效。')
  return data
}

export async function readDelivery(id: string, review: string, signal: AbortSignal): Promise<DeliveryDetail> {
  const value = await readWorldApi(`${endpoint(id)}/deliveries/${encodeURIComponent(review)}`, signal)
  if (!summary(value) || !('artifacts' in value) || !documents(value.artifacts)) throw new Error('交付详情格式无效。')
  return { id: value.id, createdAt: value.createdAt, resourceCount: value.resourceCount, artifacts: value.artifacts }
}
