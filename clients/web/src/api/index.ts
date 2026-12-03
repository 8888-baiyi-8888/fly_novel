import type { WorldList, WorldSummary } from './types.js'

function isWorld(value: unknown): value is WorldSummary {
  return typeof value === 'object' && value !== null &&
    'id' in value && typeof value.id === 'string' &&
    'name' in value && typeof value.name === 'string' &&
    'deliveryId' in value && typeof value.deliveryId === 'string' &&
    (!('description' in value) || typeof value.description === 'string')
}

function isIssue(value: unknown): value is WorldList['issues'][number] {
  return typeof value === 'object' && value !== null &&
    'source' in value && typeof value.source === 'string' &&
    'reason' in value && typeof value.reason === 'string'
}

export async function readWorldList(signal: AbortSignal): Promise<WorldList> {
  const response = await fetch('/api/worlds', { signal })
  if (!response.ok) throw new Error('暂时无法读取世界列表，请刷新后重试。')
  const data: unknown = await response.json()
  if (typeof data !== 'object' || data === null ||
    !('worlds' in data) || !Array.isArray(data.worlds) || !data.worlds.every(isWorld) ||
    !('issues' in data) || !Array.isArray(data.issues) || !data.issues.every(isIssue)) {
    throw new Error('世界列表响应格式无效。')
  }
  return { worlds: data.worlds, issues: data.issues }
}
