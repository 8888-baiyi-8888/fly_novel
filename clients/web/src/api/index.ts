import type { ResourceCategory, ResourceSummary, WorldCatalog, WorldList, WorldResource, WorldSummary } from '@fly-novel/contracts'

function isWorld(value: unknown): value is WorldSummary {
  return typeof value === 'object' && value !== null &&
    'id' in value && typeof value.id === 'string' &&
    'name' in value && typeof value.name === 'string' &&
    (!('deliveryId' in value) || typeof value.deliveryId === 'string') &&
    (!('managed' in value) || typeof value.managed === 'boolean') &&
    (!('initializing' in value) || typeof value.initializing === 'boolean') &&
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

function isResource(value: unknown): value is ResourceSummary {
  return typeof value === 'object' && value !== null &&
    'id' in value && typeof value.id === 'string' &&
    'title' in value && typeof value.title === 'string' &&
    (!('summary' in value) || typeof value.summary === 'string')
}

function isCategory(value: unknown): value is ResourceCategory {
  return typeof value === 'object' && value !== null &&
    'id' in value && typeof value.id === 'string' &&
    'label' in value && typeof value.label === 'string' &&
    'resources' in value && Array.isArray(value.resources) && value.resources.every(isResource)
}

export async function readWorldApi(path: string, signal: AbortSignal, input?: object): Promise<unknown> {
  const response = await fetch(path, input === undefined ? { signal } : {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  const data: unknown = await response.json()
  if (!response.ok) {
    if (typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string') {
      throw new Error(data.error)
    }
    throw new Error('暂时无法读取世界资料，请重试。')
  }
  return data
}

export async function readWorldCatalog(id: string, signal: AbortSignal): Promise<WorldCatalog> {
  const data = await readWorldApi(`/api/worlds/${encodeURIComponent(id)}`, signal)
  if (typeof data !== 'object' || data === null ||
    !('world' in data) || !isWorld(data.world) ||
    !('categories' in data) || !Array.isArray(data.categories) || !data.categories.every(isCategory)) {
    throw new Error('世界资料目录格式无效。')
  }
  return { world: data.world, categories: data.categories }
}

export async function readWorldResource(id: string, resourceId: string, signal: AbortSignal): Promise<WorldResource> {
  const data = await readWorldApi(`/api/worlds/${encodeURIComponent(id)}/resources/${encodeURIComponent(resourceId)}`, signal)
  if (!isResource(data) ||
    !('categoryId' in data) || typeof data.categoryId !== 'string' ||
    !('format' in data) || (data.format !== 'text' && data.format !== 'markdown' && data.format !== 'json') ||
    !('content' in data) || typeof data.content !== 'string') {
    throw new Error('世界资料正文格式无效。')
  }
  const readingText = 'readingText' in data ? data.readingText : undefined
  if (readingText !== undefined && typeof readingText !== 'string') throw new Error('世界资料预览格式无效。')
  return {
    id: data.id, title: data.title, summary: data.summary,
    categoryId: data.categoryId, format: data.format, content: data.content,
    readingText,
  }
}
