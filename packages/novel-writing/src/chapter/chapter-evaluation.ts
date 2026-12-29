import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ChapterDraft, ChapterEvaluation, SavedChapter, SavedChapterEvaluation } from './types.js'

const issuesSchema = z.array(z.object({ line: z.number().int().positive(), problem: z.string().trim().min(1), blocking: z.boolean().optional() }).strict())
const responseSchema = z.object({ issues: issuesSchema }).strict()

export function normalizeChapterDraft(draft: ChapterDraft): ChapterDraft | undefined {
  const title = draft.title.trim()
  const body = draft.body
  return title && body.trim() ? { title, body } : undefined
}

export function assertChapterBodyFormat(body: string): void {
  const divider = /^[ \t]*(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,})[ \t]*$/
  if (body.split(/\r\n|\r|\n/).some(line => divider.test(line))) {
    throw new Error('章节正文不能使用分隔线，请用叙述衔接场景')
  }
}

/** 摘要覆盖标题与正文原文，独立于修订号。 */
export function chapterDraftVersion({ title, body }: ChapterDraft): string {
  return createHash('sha256').update(JSON.stringify([title, body])).digest('hex')
}

function validateIssues(draft: ChapterDraft, issues: unknown): ChapterEvaluation['issues'] {
  if (!draft.title.trim() || !draft.body.trim()) throw new Error('送评标题与正文不能为空。')
  const parsed = issuesSchema.parse(issues)
  const lineCount = draft.body.split(/\r\n|\r|\n/).length
  if (parsed.some(issue => issue.line > lineCount)) throw new Error('评估报告的问题行号超出送评正文')
  return parsed
}

export function parseChapterEvaluation(draft: ChapterDraft, output: string): ChapterEvaluation {
  const { issues } = responseSchema.parse(JSON.parse(output))
  return { draftVersion: chapterDraftVersion(draft), issues: validateIssues(draft, issues) }
}

/** 写入前核对报告版本及问题位置。 */
export function formatChapterEvaluation(draft: ChapterDraft, report: ChapterEvaluation, allowBlocking = false): string {
  if (report.draftVersion !== chapterDraftVersion(draft)) throw new Error('评估版本与待保存稿件不一致，请重新送评')
  const issues = validateIssues(draft, report.issues)
  if (!allowBlocking && issues.some(issue => issue.blocking)) throw new Error('稿件仍有阻碍阅读的连贯性问题，请修改后重新送评')
  const lines = issues.length ? issues.map(issue => `- 第 ${issue.line} 行：${issue.blocking ? '【阻碍阅读】' : ''}${issue.problem.replace(/\s*\r?\n\s*/g, ' ')}`) : ['未发现问题。']
  return ['# 章节评估', '', `稿件版本：${report.draftVersion}`, '', ...lines].join('\n')
}

/** 读取现有报告，只有可与正文对应的行号进入定位列表。 */
export function inspectSavedChapterEvaluation(chapter: SavedChapter): SavedChapterEvaluation | null {
  if (chapter.report === null) return null
  const version = /^稿件版本：([^\r\n]*)/m.exec(chapter.report)?.[1].trim()
  const revision = /^草稿修订：(\d+)$/m.exec(chapter.report)?.[1]
  const stale = chapter.reportFromOriginal || Number(revision ?? 0) !== (chapter.entry.draft?.revision ?? 0)
  const versionStatus = stale ? 'stale' : version === undefined ? 'unversioned' :
    version === chapterDraftVersion({ title: chapter.entry.title, body: chapter.body }) ? 'current' : 'stale'
  const lineCount = chapter.body.split(/\r\n|\r|\n/).length
  const matches = versionStatus === 'stale' ? [] : [...chapter.report.matchAll(/^- 第[ \t]+(\d+)[ \t]+行[：:][ \t]*(\S[^\r\n]*)/gm)]
  const issues = matches.flatMap(match => {
    const line = Number(match[1])
    return Number.isSafeInteger(line) && line > 0 && line <= lineCount ? [{ line, problem: match[2].trim() }] : []
  })
  return { text: chapter.report, versionStatus, issues }
}
