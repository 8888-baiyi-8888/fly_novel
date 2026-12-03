import { readWorldApi } from './index.js'
import type { StoryReport, StoryRunDetail, StoryRunInput, StoryRunListItem, StoryRunSummary } from './types.js'

const endpoint = (worldId: string, runId?: string) => `/api/worlds/${encodeURIComponent(worldId)}/story-runs${runId ? '/' + encodeURIComponent(runId) : ''}`
const statusLabels: Record<string, string> = {
  planning: '规划中', running: '演绎中', unplanned: '待规划', 'no-events': '无可演绎事件',
  'not-started': '待推进', 'awaiting-review': '等待审阅', paused: '已暂停', completed: '已完成',
  'needs-review': '待核查或继续', planned: '待推进', incomplete: '未完成', cancelled: '已取消',
  pending: '待结算', terminated: '已终止', unresolved: '未结算', rejected: '已拒绝', failed: '失败',
}

export function storyStatus(status: string): string { return statusLabels[status] ?? status }
function record(data: unknown): data is Record<string, unknown> {
  return typeof data === 'object' && data !== null
}
function strings(data: unknown, keys: string[]): data is Record<string, string> {
  return record(data) && keys.every(key => typeof data[key] === 'string')
}
function texts(data: unknown): data is string[] { return Array.isArray(data) && data.every(item => typeof item === 'string') }
function summary(data: unknown): data is StoryRunSummary {
  return record(data) && strings(data, ['id', 'worldId', 'deliveryId', 'name', 'task', 'createdAt']) &&
    Number.isFinite(Date.parse(data.createdAt)) && texts(data.facts) && texts(data.directions)
}
function report(data: unknown): data is StoryReport {
  return record(data) && strings(data, ['summary', 'evidence']) && texts(data.changes) && texts(data.unresolved)
}
function listOf(data: unknown, validate: (item: unknown) => boolean): boolean {
  return data === undefined || (Array.isArray(data) && data.every(validate))
}
function detail(data: unknown): data is StoryRunDetail {
  if (!record(data) || !summary(data.run) || typeof data.status !== 'string' || typeof data.completedCount !== 'number') return false
  const { plan, nodes, scenes, reports, materials, review, operation, reason } = data
  return (plan === undefined || (record(plan) && (plan.kind === 'no_events' ? typeof plan.reason === 'string' :
    plan.kind === 'planned' && Array.isArray(plan.events) && plan.events.every(item => strings(item, ['id', 'description']))))) &&
    listOf(nodes, item => record(item) && strings(item, ['id', 'description', 'status']) && (item.parentId === null || typeof item.parentId === 'string')) &&
    listOf(scenes, item => record(item) && strings(item, ['storyId', 'sceneId', 'situation', 'status']) && typeof item.order === 'number' &&
      (item.settlement === undefined || (record(item.settlement) && report(item.settlement.simulation))) &&
      Array.isArray(item.actions) && item.actions.every(action => strings(action, ['task', 'status', 'text']) &&
        (!('characterId' in action) || typeof action.characterId === 'string'))) &&
    listOf(reports, item => record(item) && typeof item.counted === 'boolean' && record(item.result) &&
      strings(item.result, ['storyId', 'receipt']) && report(item.result.value)) &&
    listOf(materials, item => strings(item, ['runId', 'storyId', 'description'])) &&
    (review === undefined || (record(review) && strings(review, ['storyId', 'reviewId']) &&
      Array.isArray(review.children) && review.children.every(child => strings(child, ['id', 'description'])) &&
      Array.isArray(review.options) && review.options.every(option => record(option) && strings(option, ['id', 'label']) && texts(option.order)))) &&
    (reason === undefined || typeof reason === 'string') &&
    (operation === undefined || (record(operation) && strings(operation, ['action', 'status']) && (operation.reason === undefined || typeof operation.reason === 'string')))
}

export async function listStoryRuns(worldId: string, signal: AbortSignal): Promise<StoryRunListItem[]> {
  const result = await readWorldApi(endpoint(worldId), signal)
  if (!Array.isArray(result) || !result.every((item): item is StoryRunListItem =>
    summary(item) && 'status' in item && typeof item.status === 'string' && 'completedCount' in item && typeof item.completedCount === 'number')) {
    throw new Error('演绎列表格式无效。')
  }
  return result
}

export async function createStoryRun(worldId: string, input: StoryRunInput, signal: AbortSignal): Promise<string> {
  const result = await readWorldApi(endpoint(worldId), signal, input)
  if (!strings(result, ['id'])) throw new Error('新建演绎结果格式无效。')
  return result.id
}

export async function readStoryRun(worldId: string, id: string, signal: AbortSignal): Promise<StoryRunDetail> {
  const result = await readWorldApi(endpoint(worldId, id), signal)
  if (!detail(result)) throw new Error('演绎详情格式无效。')
  return result
}

export async function storyAction(worldId: string, id: string, input: object, signal: AbortSignal): Promise<void> {
  await readWorldApi(endpoint(worldId, id), signal, input)
}
