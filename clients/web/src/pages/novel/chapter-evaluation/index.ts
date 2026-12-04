import type { NovelChapter, NovelDetail } from '../../../api/types.js'
import { evaluateNovelChapter, readNovelChapter } from '../../../api/novels.js'
import { chapterLabel, chaptersHref } from '../../../app/routes.js'

export function mountChapterEvaluation(page: HTMLElement, detail: NovelDetail, chapter: NovelChapter, signal: AbortSignal): void {
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '章节评估'
  const back = document.createElement('a')
  const reader = chaptersHref(detail.worldId, detail.id, chapter.id)
  back.href = reader
  back.textContent = chapterLabel(chapter.number, chapter.title)
  const info = document.createElement('p')
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  const action = document.createElement('button')
  action.type = 'button'
  const running = chapter.evaluationOperation === 'running'
  const messages = { running: '正在评估当前保存的稿件…', failed: '本次评估失败。可以重新送评。', cancelled: '本次评估已停止。', completed: '本次评估已完成。' }
  status.textContent = chapter.evaluationOperation ? messages[chapter.evaluationOperation] : ''
  action.textContent = running ? '停止评估' : chapter.evaluation ? '重新评估' : '评估当前稿件'
  page.replaceChildren(title, back, info, status)
  if (detail.writable) page.append(action)
  const view = document.defaultView!
  let timer: number | undefined
  async function refresh() {
    try {
      const latest = await readNovelChapter(detail.worldId, detail.id, chapter.id, signal)
      if (!status.isConnected || signal.aborted) return
      if (latest.evaluationOperation === 'running' && running) schedule()
      else mountChapterEvaluation(page, detail, latest, signal)
    } catch (error) {
      if (!signal.aborted && status.isConnected) {
        status.textContent = error instanceof Error ? error.message : '评估状态暂时无法读取。'
        schedule()
      }
    }
  }
  function schedule() {
    view.clearTimeout(timer)
    timer = view.setTimeout(() => { if (!signal.aborted && status.isConnected) void refresh() }, 1000)
  }
  if (running) schedule()
  action.addEventListener('click', async () => {
    action.disabled = true
    view.clearTimeout(timer)
    try {
      await evaluateNovelChapter(detail.worldId, detail.id, chapter, running, signal)
      if (running) status.textContent = '正在停止评估…'
      await refresh()
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : '无法提交评估请求。'
      action.disabled = false
      if (running) schedule()
    }
  })
  const report = chapter.evaluation
  if (!report) {
    info.textContent = '这一章还没有保存评估报告。'
    return
  }
  info.textContent = report.versionStatus === 'current' ? '评估对应当前正文。' :
    report.versionStatus === 'stale' ? '旧稿评估，行号定位已停用。' : '原报告未记录稿件版本。'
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
