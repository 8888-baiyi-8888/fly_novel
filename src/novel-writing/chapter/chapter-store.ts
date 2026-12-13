import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { assertChapterBodyFormat, chapterDraftVersion, formatChapterEvaluation } from './chapter-evaluation.js'
import type { ChapterDraft, ChapterEntry, ChapterEvaluation, ChapterFiles, ChapterInspection, ChapterStore } from './types.js'

export const chapterContentsPath = 'contents.json'
export const chapterPendingPath = 'chapters/.pending.json'
export const emptyChapterContents = { formatVersion: 2, chapters: [] } as const

const text = z.string().trim().min(1)
const entrySchema = z.object({
  id: z.uuid(),
  title: text,
  path: z.string(),
  reportPath: z.string().nullable(),
}).strict()
const contentsSchema = z.object({ formatVersion: z.union([z.literal(1), z.literal(2)]), chapters: z.array(entrySchema) }).strict()
  .refine(contents => new Set(contents.chapters.map(chapter => chapter.id)).size === contents.chapters.length, '章节 ID 重复')
  .refine(({ formatVersion, chapters }) => chapters.every((entry, index) => matchesStem(entry, `chapters/${entry.id}`) ||
    (formatVersion === 2 && matchesStem(entry, chapterStem(index + 1, entry.title)))), '章节文件路径与 ID 或章序不匹配')
const pendingSchema = z.discriminatedUnion('formatVersion', [
  z.object({ formatVersion: z.literal(1), entry: entrySchema }).strict(),
  z.object({ formatVersion: z.literal(2), number: z.number().int().positive(), entry: entrySchema }).strict(),
]).refine(record => matchesStem(record.entry, record.formatVersion === 1
  ? `chapters/${record.entry.id}` : chapterStem(record.number, record.entry.title)), '待提交章节路径不匹配')

function chapterStem(number: number, title: string) {
  const safe = title.replace(/[<>:"/\\|?*\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim()
  const short = Array.from(safe).slice(0, 40).join('').replace(/[. ]+$/, '')
  return `chapters/第${String(number).padStart(3, '0')}章${short ? `-${short}` : ''}`
}

function matchesStem(entry: ChapterEntry, stem: string) {
  return entry.path === `${stem}.md` && (entry.reportPath === null || entry.reportPath === `${stem}.evaluation.md`)
}
function json(value: unknown) { return `${JSON.stringify(value, null, 2)}\n` }
const archivePath = (id: string, hash: string) => `chapters/.${id}.draft-${hash}.md`
const originalPath = (id: string) => `chapters/.${id}.original.md`
const reviewPath = (id: string) => `chapters/.${id}.review.md`

export class ChapterRevisionConflict extends Error {}

function hasCode(error: unknown, code: string): boolean {
  if (!(error instanceof Error)) return false
  return 'code' in error ? error.code === code : hasCode(error.cause, code)
}

/** 版本化目录仅引用已发布的正文和报告。待提交记录跨进程互斥并保留中断线索。 */
export function bindChapterStore(files: ChapterFiles): ChapterStore {
  async function readOptional(path: string) {
    try { return await files.read(path) }
    catch (error) { if (hasCode(error, 'ENOENT')) return null; throw error }
  }

  async function list() {
    const data = await files.read(chapterContentsPath)
    try {
      return contentsSchema.parse(JSON.parse(data)).chapters
    } catch (error) {
      throw new Error(`章节目录格式无效：${chapterContentsPath}（${error instanceof Error ? error.message : String(error)}）`, { cause: error })
    }
  }

  async function read(id: string) {
    const entry = (await list()).find(chapter => chapter.id === id)
    if (!entry) throw new Error(`章节未登记在 ${chapterContentsPath}：${id}`)
    const [body, review] = await Promise.all([files.read(entry.path), readOptional(reviewPath(id))])
    if (review !== null || entry.reportPath === null) return { entry, body, report: review }
    const [report, original] = await Promise.all([files.read(entry.reportPath), readOptional(originalPath(id))])
    const reportFromOriginal = original !== null && body.trim() !== original.trim()
    return { entry, body, report, ...(reportFromOriginal && { reportFromOriginal }) }
  }

  async function inspect(): Promise<ChapterInspection> {
    const issues: ChapterInspection['issues'][number][] = []
    let pending: ChapterEntry | null = null
    try {
      pending = pendingSchema.parse(JSON.parse(await files.read(chapterPendingPath))).entry
      issues.push({ path: chapterPendingPath, message: `章节保存尚有待提交记录：${pending.id}` })
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) issues.push({ path: chapterPendingPath, message: error instanceof Error ? error.message : String(error) })
    }
    const chapters = await list()
    const entries = pending && !chapters.some(chapter => chapter.id === pending.id) ? [...chapters, pending] : chapters
    for (const { path, reportPath } of entries) {
      for (const file of reportPath === null ? [path] : [path, reportPath]) {
        try {
          await files.check(file)
        } catch (error) {
          issues.push({ path: file, message: error instanceof Error ? error.message : String(error) })
        }
      }
    }
    return { chapters, pending, issues }
  }

  async function save(draft: ChapterDraft, report?: string | ChapterEvaluation, requestedId?: string): Promise<ChapterEntry> {
    const title = text.parse(draft.title)
    const body = text.parse(draft.body)
    assertChapterBodyFormat(body)
    const evaluation = typeof report === 'object' ? formatChapterEvaluation({ title, body }, report) : report === undefined ? undefined : text.parse(report)
    const id = requestedId === undefined ? randomUUID() : z.uuid().parse(requestedId)
    const number = (await list()).length + 1
    const stem = chapterStem(number, title)
    const entry = { id, title, path: `${stem}.md`, reportPath: evaluation === undefined ? null : `${stem}.evaluation.md` }
    try {
      await files.create(chapterPendingPath, json({ formatVersion: 2, number, entry }))
    } catch (error) {
      throw new Error(`无法取得章节写入权，请核查 ${chapterPendingPath}（${error instanceof Error ? error.message : String(error)}）`, { cause: error })
    }
    let writing = false
    try {
      const chapters = await list()
      if (chapters.some(chapter => chapter.id === id)) throw new Error(`章节 ID 已登记：${id}`)
      if (chapters.length + 1 !== number) throw new Error('章节目录已更新，请重试保存')
      for (const chapter of chapters) {
        await files.check(chapter.path)
        if (chapter.reportPath) await files.check(chapter.reportPath)
      }
      writing = true
      await files.create(entry.path, `${body}\n`)
      if (entry.reportPath !== null && evaluation !== undefined) await files.create(entry.reportPath, `${evaluation}\n`)
      await files.replaceContents(json({ formatVersion: 2, chapters: [...chapters, entry] }))
    } catch (error) {
      if (!writing) await files.clearPending()
      throw new Error(`章节保存失败：${entry.id}（${error instanceof Error ? error.message : String(error)}）`, { cause: error })
    }
    await files.clearPending()
    return entry
  }

  async function withRevisionLock(id: string, task: () => Promise<void>) {
    const chapters = await list()
    const index = chapters.findIndex(entry => entry.id === id)
    if (index === -1) throw new ChapterRevisionConflict('章节未登记。')
    const entry = chapters[index]
    const pending = matchesStem(entry, `chapters/${id}`) ? { formatVersion: 1, entry } : { formatVersion: 2, number: index + 1, entry }
    try { await files.create(chapterPendingPath, json(pending)) }
    catch (error) {
      if (hasCode(error, 'EEXIST')) throw new ChapterRevisionConflict('当前小说有其他章节正在保存，或存在待核查的提交记录。')
      throw error
    }
    try { await task() }
    finally { await files.clearPending() }
  }

  async function revise(id: string, expectedVersion: string, body: string) {
    const updated = text.safeParse(body.replace(/\r\n?/g, '\n'))
    if (!updated.success) throw new ChapterRevisionConflict('正文不能为空。')
    try { assertChapterBodyFormat(updated.data) }
    catch (error) { throw new ChapterRevisionConflict(error instanceof Error ? error.message : String(error)) }
    await withRevisionLock(id, async () => {
      const current = await read(id)
      const title = current.entry.title
      if (chapterDraftVersion({ title, body: current.body }) !== expectedVersion) {
        throw new ChapterRevisionConflict('当前章节已更新。请保留你的修改并重新打开最新稿件。')
      }
      const revision = chapterDraftVersion({ title, body: updated.data })
      if (revision === expectedVersion) return
      const original = originalPath(id)
      if (current.entry.reportPath !== null && await readOptional(original) === null) await files.create(original, current.body)
      const path = archivePath(id, expectedVersion)
      const existing = await readOptional(path)
      if (existing === null) await files.create(path, current.body)
      else if (chapterDraftVersion({ title, body: existing }) !== expectedVersion) throw new Error(`稿件备份与版本不匹配：${path}`)
      await files.replace(current.entry.path, `${updated.data}\n`)
    })
  }

  async function saveReview(id: string, evaluation: ChapterEvaluation) {
    await withRevisionLock(id, async () => {
      const { entry, body } = await read(id)
      const draft = { title: entry.title, body }
      if (chapterDraftVersion(draft) !== evaluation.draftVersion) throw new ChapterRevisionConflict('送评后稿件已更新，请重新评估最新稿件。')
      const path = reviewPath(id)
      const content = `${formatChapterEvaluation(draft, evaluation, true)}\n`
      if (await readOptional(path) === null) await files.create(path, content)
      else await files.replace(path, content)
    })
  }

  return Object.freeze({ list, read, save, inspect, revise, saveReview,
    hasReview: async (id: string) => await readOptional(reviewPath(z.uuid().parse(id))) !== null })
}
