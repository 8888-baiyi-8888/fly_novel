import type { NovelDetail } from '../../../api/types.js'
import { chapterLabel, chaptersHref } from '../../../app/routes.js'

export function mountChapterDirectory(page: HTMLElement, detail: NovelDetail): void {
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '章节目录'
  const novels = detail.novel.status === 'existing' ? detail.novel.chapters : []
  const info = document.createElement('p')
  info.textContent = novels.length ? `共 ${novels.length} 章 · 按阅读顺序排列` : '还没有已保存的章节。'
  const list = document.createElement('ol')
  list.className = 'novel-directory'
  for (const chapter of novels) {
    const row = document.createElement('li')
    const reader = document.createElement('a')
    reader.href = chaptersHref(detail.worldId, detail.id, chapter.id)
    reader.textContent = chapterLabel(chapter.number, chapter.title)
    row.append(reader)
    if (chapter.hasEvaluation) {
      const evaluation = document.createElement('a')
      evaluation.href = chaptersHref(detail.worldId, detail.id, chapter.id, true)
      evaluation.textContent = '评估报告'
      row.append(evaluation)
    }
    list.append(row)
  }
  page.replaceChildren(title, info, list)
}
