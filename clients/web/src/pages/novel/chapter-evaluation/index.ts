import type { NovelChapter, NovelDetail } from '../../../api/types.js'
import { chapterLabel, chaptersHref } from '../../../app/routes.js'

export function mountChapterEvaluation(page: HTMLElement, detail: NovelDetail, chapter: NovelChapter): void {
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '章节评估'
  const back = document.createElement('a')
  const reader = chaptersHref(detail.worldId, detail.id, chapter.id)
  back.href = reader
  back.textContent = chapterLabel(chapter.number, chapter.title)
  const info = document.createElement('p')
  page.replaceChildren(title, back, info)
  const report = chapter.evaluation
  if (!report) {
    info.textContent = '这一章还没有保存评估报告。'
    return
  }
  info.textContent = report.versionStatus === 'current' ? '评估对应当前正文。' :
    report.versionStatus === 'stale' ? '评估对应其他稿件版本，行号定位不可用。' : '原报告未记录稿件版本。'
  if (report.issues.length) {
    const list = document.createElement('ul')
    list.className = 'evaluation-issues'
    for (const issue of report.issues) {
      const row = document.createElement('li')
      const link = document.createElement('a')
      link.href = `${reader}#line-${issue.line}`
      link.textContent = `第 ${issue.line} 行`
      row.append(link, document.createTextNode(` · ${issue.problem}`))
      list.append(row)
    }
    page.append(list)
  }
  const original = document.createElement('details')
  original.className = 'snapshot-document'
  original.open = !report.issues.length
  const label = document.createElement('summary')
  label.textContent = '原始报告'
  const body = document.createElement('pre')
  body.className = 'resource-body'
  body.textContent = report.text
  original.append(label, body)
  page.append(original)
}
