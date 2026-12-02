import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { formatChapterEvaluation } from './chapter-evaluation.js'
import type { ChapterDraft, ChapterEntry, ChapterEvaluation, ChapterFiles, ChapterInspection, ChapterStore } from './types.js'

export const chapterContentsPath = 'contents.json'
export const chapterPendingPath = 'chapters/.pending.json'
export const emptyChapterContents = { formatVersion: 1, chapters: [] } as const

const text = z.string().trim().min(1)
const entrySchema = z.object({
  id: z.uuid(),
  title: text,
  path: z.string(),
  reportPath: z.string().nullable(),
}).strict().refine(entry => entry.path === bodyPath(entry.id) &&
  (entry.reportPath === null || entry.reportPath === evaluationPath(entry.id)), '章节文件路径与 ID 不匹配')
const contentsSchema = z.object({ formatVersion: z.literal(1), chapters: z.array(entrySchema) }).strict()
  .refine(contents => new Set(contents.chapters.map(chapter => chapter.id)).size === contents.chapters.length, '章节 ID 重复')
const pendingSchema = z.object({ formatVersion: z.literal(1), entry: entrySchema }).strict()

function bodyPath(id: string) { return `chapters/${id}.md` }
function evaluationPath(id: string) { return `chapters/${id}.evaluation.md` }
function json(value: unknown) { return `${JSON.stringify(value, null, 2)}\n` }

function isMissing(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return 'code' in error ? error.code === 'ENOENT' : isMissing(error.cause)
}

/** 版本化目录仅引用已发布的正文和报告。待提交记录跨进程互斥并保留中断线索。 */
export function bindChapterStore(files: ChapterFiles): ChapterStore {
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
    const [body, report] = await Promise.all([
      files.read(entry.path),
      entry.reportPath === null ? null : files.read(entry.reportPath),
    ])
    return { entry, body, report }
  }

  async function inspect(): Promise<ChapterInspection> {
    const issues: ChapterInspection['issues'][number][] = []
    let pending: ChapterEntry | null = null
    try {
      pending = pendingSchema.parse(JSON.parse(await files.read(chapterPendingPath))).entry
      issues.push({ path: chapterPendingPath, message: `章节保存尚有待提交记录：${pending.id}` })
    } catch (error) {
      if (!isMissing(error)) issues.push({ path: chapterPendingPath, message: error instanceof Error ? error.message : String(error) })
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
    const evaluation = typeof report === 'object' ? formatChapterEvaluation({ title, body }, report) : report === undefined ? undefined : text.parse(report)
    const id = requestedId === undefined ? randomUUID() : z.uuid().parse(requestedId)
    const entry = { id, title, path: bodyPath(id), reportPath: evaluation === undefined ? null : evaluationPath(id) }
    await list()
    try {
      await files.create(chapterPendingPath, json({ formatVersion: 1, entry }))
    } catch (error) {
      throw new Error(`无法取得章节写入权，请核查 ${chapterPendingPath}（${error instanceof Error ? error.message : String(error)}）`, { cause: error })
    }
    let writing = false
    try {
      const chapters = await list()
      if (chapters.some(chapter => chapter.id === id)) throw new Error(`章节 ID 已登记：${id}`)
      for (const chapter of chapters) {
        await files.check(chapter.path)
        if (chapter.reportPath) await files.check(chapter.reportPath)
      }
      writing = true
      await files.create(entry.path, `${body}\n`)
      if (evaluation !== undefined) await files.create(evaluationPath(id), `${evaluation}\n`)
      await files.replaceContents(json({ formatVersion: 1, chapters: [...chapters, entry] }))
    } catch (error) {
      if (!writing) await files.clearPending()
      throw new Error(`章节保存失败：${entry.id}（${error instanceof Error ? error.message : String(error)}）`, { cause: error })
    }
    await files.clearPending()
    return entry
  }

  return Object.freeze({ list, read, save, inspect })
}
