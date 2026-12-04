import { readWorldApi } from './index.js'
import type { NovelChapter, NovelDetail, NovelListItem, NovelSource } from './types.js'

const path = (world: string, novel?: string) => `/api/worlds/${encodeURIComponent(world)}/novels${novel ? '/' + encodeURIComponent(novel) : ''}`

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function text<Key extends string>(value: unknown, ...keys: Key[]): value is Record<string, unknown> & Record<Key, string> {
  return record(value) && keys.every(key => typeof value[key] === 'string')
}

function source(value: unknown): value is NovelSource {
  return record(value) && typeof value.deliveryId === 'string' &&
    (value.storyRunId === undefined || typeof value.storyRunId === 'string') &&
    (value.storyName === undefined || typeof value.storyName === 'string') &&
    (value.materialCount === undefined || typeof value.materialCount === 'number')
}

function detail(value: unknown): value is NovelDetail {
  if (!record(value) || !text(value, 'id', 'worldId') || typeof value.managed !== 'boolean' ||
    typeof value.writable !== 'boolean' || !source(value.sources)) return false
  const { novel, operation } = value
  if (operation !== undefined && (typeof operation !== 'string' || !['running', 'completed', 'failed', 'cancelled'].includes(operation))) return false
  return record(novel) && (novel.status === 'uncreated' ||
    (novel.status === 'existing' && text(novel, 'title', 'synopsis') && Array.isArray(novel.chapters) &&
      novel.chapters.every(chapter => record(chapter) && text(chapter, 'id', 'title') &&
        typeof chapter.number === 'number' && typeof chapter.hasEvaluation === 'boolean')))
}

export async function listNovels(world: string, signal: AbortSignal): Promise<NovelListItem[]> {
  const value = await readWorldApi(path(world), signal)
  if (!Array.isArray(value) || !value.every((item): item is NovelListItem =>
    record(item) && text(item, 'id', 'status') && ['existing', 'uncreated', 'running', 'unavailable'].includes(item.status) &&
    typeof item.chapterCount === 'number' && (item.title === undefined || typeof item.title === 'string'))) {
    throw new Error('小说列表格式无效。')
  }
  return value
}

export async function listNovelSources(world: string, signal: AbortSignal): Promise<NovelSource[]> {
  const value = await readWorldApi(path(world, 'new'), signal)
  if (!Array.isArray(value) || !value.every(source)) throw new Error('素材列表格式无效。')
  return value
}

export async function createNovel(world: string, selected: NovelSource, signal: AbortSignal): Promise<string> {
  const value = await readWorldApi(path(world), signal, {
    storyRunId: selected.storyRunId, deliveryId: selected.deliveryId, confirm: true,
  })
  if (!text(value, 'id')) throw new Error('小说创建响应格式无效。')
  return value.id
}

export async function readNovel(world: string, id: string, signal: AbortSignal): Promise<NovelDetail> {
  const value = await readWorldApi(path(world, id), signal)
  if (!detail(value)) throw new Error('小说详情格式无效。')
  return value
}

export async function retryNovel(world: string, id: string, signal: AbortSignal): Promise<void> {
  await readWorldApi(path(world, id), signal, { action: 'retry' })
}

export async function readNovelChapter(world: string, id: string, chapter: string, signal: AbortSignal): Promise<NovelChapter> {
  return parseChapter(await readWorldApi(chapterPath(world, id, chapter), signal))
}

const chapterPath = (world: string, id: string, chapter: string) => `${path(world, id)}/chapters/${encodeURIComponent(chapter)}`

function parseChapter(value: unknown): NovelChapter {
  if (!record(value) || !text(value, 'id', 'title', 'body', 'version') ||
    !/^[a-f0-9]{64}$/.test(value.version) || typeof value.number !== 'number' || !validOperation(value.evaluationOperation)) {
    throw new Error('章节格式无效。')
  }
  const evaluation = value.evaluation
  if (evaluation !== null && !validEvaluation(evaluation)) throw new Error('章节评估格式无效。')
  return {
    id: value.id, title: value.title, body: value.body, number: value.number,
    version: value.version, evaluation, evaluationOperation: value.evaluationOperation,
  }
}

function validOperation(value: unknown): value is NovelChapter['evaluationOperation'] {
  return value === undefined || value === 'running' || value === 'completed' || value === 'cancelled' || value === 'failed'
}

export async function saveNovelChapter(world: string, id: string, chapter: NovelChapter, body: string, signal: AbortSignal): Promise<NovelChapter> {
  return parseChapter(await readWorldApi(chapterPath(world, id, chapter.id), signal, { action: 'save', version: chapter.version, body }))
}

export async function evaluateNovelChapter(world: string, id: string, chapter: NovelChapter, cancel: boolean, signal: AbortSignal): Promise<void> {
  await readWorldApi(chapterPath(world, id, chapter.id), signal,
    cancel ? { action: 'cancel-evaluation' } : { action: 'evaluate', version: chapter.version })
}

function validEvaluation(value: unknown): value is NonNullable<NovelChapter['evaluation']> {
  return record(value) && text(value, 'text', 'versionStatus') && ['current', 'stale', 'unversioned'].includes(value.versionStatus) &&
    Array.isArray(value.issues) && value.issues.every(issue => record(issue) && typeof issue.line === 'number' && typeof issue.problem === 'string')
}
