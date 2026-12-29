import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { chapterDraftVersion, formatChapterEvaluation } from './chapter-evaluation.js'
import type { ChapterDraft, ChapterEntry, ChapterEvaluation, ChapterFiles, ChapterInspection, ChapterStore } from './types.js'

export const chapterContentsPath = 'contents.json'
export const chapterPendingPath = 'chapters/.pending.json'
export const emptyChapterContents = { formatVersion: 2, chapters: [] } as const

export const manualChapterTitle = z.string().trim().min(1).max(65)
  .refine(title => !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(title))
const text = z.string().trim().min(1)
export const chapterBody = z.string().refine(value => !/[\ud800-\udfff]/u.test(value), '正文含无效 Unicode 字符。')
const entrySchema = z.object({
  id: z.uuid(),
  title: text,
  path: z.string(),
  draft: z.strictObject({
    revision: z.int().positive(), originalTitle: text, digest: z.hash('sha256'), requestId: z.uuidv4(),
  }).optional(),
  reportPath: z.string().nullable(),
}).strict()
const contentsSchema = z.object({ formatVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]), chapters: z.array(entrySchema) }).strict()
  .refine(({ formatVersion, chapters }) => (formatVersion === 3) === chapters.some(entry => entry.draft !== undefined))
  .refine(contents => new Set(contents.chapters.map(chapter => chapter.id)).size === contents.chapters.length, '章节 ID 重复')
  .refine(({ formatVersion, chapters }) => chapters.every((entry, index) => matchesStem(entry, `chapters/${entry.id}`) ||
    (formatVersion >= 2 && matchesStem(entry, chapterStem(index + 1, entry.draft?.originalTitle ?? entry.title)))), '章节文件路径与 ID 或章序不匹配')
const syncIntent = z.strictObject({
  requestId: z.uuidv4(), baseRevision: z.int().nonnegative(), title: manualChapterTitle, digest: z.hash('sha256'),
})
const pendingSchema = z.discriminatedUnion('formatVersion', [
  z.object({ formatVersion: z.literal(1), entry: entrySchema }).strict(),
  z.strictObject({ formatVersion: z.literal(3), number: z.int().positive(), entry: entrySchema,
    operation: z.enum(['review', 'revise']), sync: syncIntent.optional() }),
  z.object({ formatVersion: z.literal(2), number: z.number().int().positive(), entry: entrySchema }).strict(),
]).refine(({ entry, formatVersion, ...rest }) =>
  (formatVersion === 3 || !entry.draft) && (formatVersion !== 2 && matchesStem(entry, `chapters/${entry.id}`) ||
    'number' in rest && matchesStem(entry, chapterStem(rest.number, entry.draft?.originalTitle ?? entry.title))), '待提交章节路径不匹配')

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
    const chapter = await readChapterFiles(id)
    await checkSnapshot(chapter.entry)
    verifyBody(chapter.entry, chapter.body)
    return chapter
  }

  async function readChapterFiles(id: string) {
    const entry = (await list()).find(chapter => chapter.id === id)
    if (!entry) throw new Error(`章节未登记在 ${chapterContentsPath}：${id}`)
    const [body, review] = await Promise.all([files.read(entry.path), readOptional(reviewPath(id))])
    if (review !== null || entry.reportPath === null) return { entry, body, report: review }
    const [report, original] = await Promise.all([files.read(entry.reportPath), readOptional(originalPath(id))])
    const reportFromOriginal = original !== null && body !== original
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
    const body = chapterBody.parse(draft.body)
    if (!body.trim()) throw new Error('正文不能为空。')
    const evaluation = typeof report === 'object' ? formatChapterEvaluation({ title, body }, report) : report === undefined ? undefined : text.parse(report)
    const id = requestedId === undefined ? randomUUID() : z.uuid().parse(requestedId)
    return append(id, title, body, evaluation, (await list()).length + 1)
  }

  async function hasPending() {
    try { await files.check(chapterPendingPath); return true }
    catch (error) { if (hasCode(error, 'ENOENT')) return false; throw error }
  }

  async function appendBlank(requestId: string, input: string) {
    const id = z.uuidv4().parse(requestId).toLowerCase()
    const title = manualChapterTitle.parse(input)
    if (await hasPending()) throw new ChapterRevisionConflict('章节写入未结束或有中断记录，请核查后重试。')
    const chapters = await list()
    const index = chapters.findIndex(chapter => chapter.id === id)
    if (index !== -1) {
      const existing = chapters[index]
      if (existing.draft || existing.title !== title || existing.reportPath !== null || await files.read(existing.path) !== '') {
        throw new ChapterRevisionConflict('章节标识已占用，请刷新目录核对。')
      }
      return index + 1
    }
    const number = chapters.length + 1
    await append(id, title, '', undefined, number)
    return number
  }

  async function append(id: string, title: string, content: string, evaluation: string | undefined, number: number) {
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
      // 限制并行检查数，只核对文件类型与目录边界，不加载历史正文。
      for (let start = 0; start < chapters.length; start += 16) {
        const checks = await Promise.allSettled(chapters.slice(start, start + 16).map(async chapter => {
          await files.check(chapter.path)
          if (chapter.reportPath) await files.check(chapter.reportPath)
        }))
        const failure = checks.find(check => check.status === 'rejected')
        if (failure) throw failure.reason
      }
      writing = true
      await files.create(entry.path, content)
      if (entry.reportPath !== null && evaluation !== undefined) await files.create(entry.reportPath, `${evaluation}\n`)
      await files.replaceContents(json({ formatVersion: chapters.some(item => item.draft) ? 3 : 2, chapters: [...chapters, entry] }))
    } catch (error) {
      if (!writing) await files.clearPending()
      throw new Error(`章节保存失败：${entry.id}（${error instanceof Error ? error.message : String(error)}）`, { cause: error })
    }
    await files.clearPending()
    return entry
  }

  async function readDraft(id: string) {
    const chapters = await list()
    const index = chapters.findIndex(item => item.id === id)
    if (index < 0) throw new ChapterRevisionConflict('章节未登记。')
    const entry = chapters[index]
    const body = await files.read(entry.path)
    await checkSnapshot(entry)
    verifyBody(entry, body)
    return { title: entry.title, body, revision: entry.draft?.revision ?? 0, number: index + 1 }
  }

  async function checkSnapshot(entry: ChapterEntry) {
    // 正文先于目录发布。跨过一次完整提交或撞上未完成提交都须重读。
    // 追加中断不影响已发布章节的核查。修订可能只替换了正文。
    const pending = await readOptional(chapterPendingPath)
    if (pending !== null) {
      const record = pendingSchema.parse(JSON.parse(pending))
      if (record.formatVersion === 3 && record.operation === 'revise' && record.entry.id === entry.id) {
        throw new ChapterRevisionConflict('章节正在保存或存在待核查记录，请刷新核对。')
      }
    }
    const current = (await list()).find(item => item.id === entry.id)
    if (!current || current.draft?.revision !== entry.draft?.revision) {
      throw new ChapterRevisionConflict('章节正在保存或存在待核查记录，请刷新核对。')
    }
  }

  function verifyBody(entry: ChapterEntry, body: string) {
    if (entry.draft && chapterDraftVersion({ title: entry.title, body }) !== entry.draft.digest) {
      throw new ChapterRevisionConflict('草稿与登记内容不符，请核查。')
    }
  }

  async function withRevisionLock<T>(id: string, operation: 'review' | 'revise',
    task: (beginWrite: () => void) => Promise<T>, sync?: z.infer<typeof syncIntent>) {
    const chapters = await list()
    const index = chapters.findIndex(entry => entry.id === id)
    if (index === -1) throw new ChapterRevisionConflict('章节未登记。')
    const pending = { formatVersion: 3, number: index + 1, entry: chapters[index], operation, sync }
    try { await files.create(chapterPendingPath, json(pending)) }
    catch (error) {
      if (hasCode(error, 'EEXIST')) throw new ChapterRevisionConflict('当前小说有其他章节正在保存，或存在待核查的提交记录。')
      throw error
    }
    let writing = false
    try {
      const result = await task(() => { writing = true })
      writing = false
      return result
    } finally {
      if (!writing) await files.clearPending()
    }
  }

  const syncDraft: ChapterStore['syncDraft'] = (id, input) => update(id, {
    title: manualChapterTitle.parse(input.title), body: chapterBody.parse(input.body),
    baseRevision: z.int().nonnegative().parse(input.baseRevision), requestId: z.uuidv4().parse(input.requestId),
  })

  async function revise(id: string, expectedVersion: string, body: string) {
    if (!body.trim()) throw new ChapterRevisionConflict('正文不能为空。')
    await update(id, { expectedVersion, body: chapterBody.parse(body), requestId: randomUUID() })
  }

  async function update(id: string, input: { body: string; requestId: string } &
    ({ title: string; baseRevision: number } | { expectedVersion: string })) {
    return withRevisionLock(id, 'revise', async beginWrite => {
      const chapters = await list()
      const index = chapters.findIndex(item => item.id === id)
      const entry = chapters[index]
      if (!entry) throw new ChapterRevisionConflict('章节未登记。')
      const body = await files.read(entry.path)
      verifyBody(entry, body)
      const previous = chapterDraftVersion({ title: entry.title, body })
      const revision = entry.draft?.revision ?? 0
      const title = 'title' in input ? input.title : entry.title
      const same = title === entry.title && input.body === body
      if ('baseRevision' in input && input.requestId === entry.draft?.requestId) {
        if (same && input.baseRevision === revision - 1) return revision
        throw new ChapterRevisionConflict('请求标识已用于其他写入。')
      }
      if ('baseRevision' in input ? input.baseRevision !== revision : input.expectedVersion !== previous) {
        throw new ChapterRevisionConflict('当前章节已更新。请保留你的修改并重新打开最新稿件。')
      }
      if (same) return revision
      const draft = { revision: z.int().parse(revision + 1), requestId: input.requestId,
        originalTitle: entry.draft?.originalTitle ?? entry.title, digest: chapterDraftVersion({ title, body: input.body }) }
      chapters[index] = { ...entry, title, draft }
      const original = originalPath(id)
      if (entry.reportPath !== null && await readOptional(original) === null) await files.create(original, body)
      const path = archivePath(id, previous)
      const existing = await readOptional(path)
      if (existing === null) await files.create(path, body)
      else if (existing !== body) throw new Error(`稿件备份与版本不匹配：${path}`)
      beginWrite()
      if (body !== input.body) await files.replace(entry.path, input.body)
      await files.replaceContents(json({ formatVersion: 3, chapters }))
      return draft.revision
    }, 'baseRevision' in input ? {
      title: input.title, baseRevision: input.baseRevision, requestId: input.requestId, digest: chapterDraftVersion(input),
    } : undefined)
  }

  async function saveReview(id: string, evaluation: ChapterEvaluation, revision: number) {
    await withRevisionLock(id, 'review', async beginWrite => {
      const { entry, body } = await readChapterFiles(id)
      verifyBody(entry, body)
      if (!body.trim()) throw new ChapterRevisionConflict('空白章节不能保存评估。')
      const draft = { title: entry.title, body }
      if ((entry.draft?.revision ?? 0) !== revision || chapterDraftVersion(draft) !== evaluation.draftVersion) throw new ChapterRevisionConflict('送评后稿件已更新，请重新评估最新稿件。')
      const path = reviewPath(id)
      const content = `${formatChapterEvaluation(draft, evaluation, true)}\n\n草稿修订：${entry.draft?.revision ?? 0}\n`
      beginWrite()
      if (await readOptional(path) === null) await files.create(path, content)
      else await files.replace(path, content)
    })
  }

  return Object.freeze({ list, read, readDraft, syncDraft, save, appendBlank, hasPending, inspect, revise, saveReview,
    hasReview: async (id: string) => await readOptional(reviewPath(z.uuid().parse(id))) !== null })
}
