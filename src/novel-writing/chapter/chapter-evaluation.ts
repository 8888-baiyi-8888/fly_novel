import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ChapterDraft, ChapterEvaluation } from './types.js'

const issuesSchema = z.array(z.object({ line: z.number().int().positive(), problem: z.string().trim().min(1), blocking: z.boolean().optional() }).strict())
const responseSchema = z.object({ issues: issuesSchema }).strict()

export function normalizeChapterDraft(draft: ChapterDraft): ChapterDraft | undefined {
  const title = draft.title.trim()
  const body = draft.body.trim()
  return title && body ? { title, body } : undefined
}

export function assertChapterBodyFormat(body: string): void {
  const divider = /^[ \t]*(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,})[ \t]*$/
  if (body.split(/\r\n|\r|\n/).some(line => divider.test(line))) {
    throw new Error('章节正文不能使用分隔线，请用叙述衔接场景')
  }
}

/** 摘要覆盖规范化后的标题与正文，保留段落内空白。 */
export function chapterDraftVersion({ title, body }: ChapterDraft): string {
  return createHash('sha256').update(JSON.stringify([title.trim(), body.trim()])).digest('hex')
}

function validateIssues(draft: ChapterDraft, issues: unknown): ChapterEvaluation['issues'] {
  const parsed = issuesSchema.parse(issues)
  const lineCount = draft.body.trim().split(/\r\n|\r|\n/).length
  if (parsed.some(issue => issue.line > lineCount)) throw new Error('评估报告的问题行号超出送评正文')
  return parsed
}

export function parseChapterEvaluation(draft: ChapterDraft, output: string): ChapterEvaluation {
  const { issues } = responseSchema.parse(JSON.parse(output))
  return { draftVersion: chapterDraftVersion(draft), issues: validateIssues(draft, issues) }
}

/** 写入前核对报告版本及问题位置。 */
export function formatChapterEvaluation(draft: ChapterDraft, report: ChapterEvaluation): string {
  if (report.draftVersion !== chapterDraftVersion(draft)) throw new Error('评估版本与待保存稿件不一致，请重新送评')
  const issues = validateIssues(draft, report.issues)
  if (issues.some(issue => issue.blocking)) throw new Error('稿件仍有阻碍阅读的连贯性问题，请修改后重新送评')
  const lines = issues.length ? issues.map(issue => `- 第 ${issue.line} 行：${issue.problem.replace(/\s*\r?\n\s*/g, ' ')}`) : ['未发现问题。']
  return ['# 章节评估', '', `稿件版本：${report.draftVersion}`, '', ...lines].join('\n')
}
