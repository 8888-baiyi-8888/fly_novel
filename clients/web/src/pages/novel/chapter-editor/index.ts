import type { NovelChapter, NovelDetail } from '../../../api/types.js'
import { chapterLabel, chaptersHref } from '../../../app/routes.js'

export function mountChapterReader(page: HTMLElement, detail: NovelDetail, chapter: NovelChapter): void {
  const document = page.ownerDocument
  const { worldId, id, novel } = detail
  const title = document.createElement('h1')
  title.textContent = chapterLabel(chapter.number, chapter.title)
  const navigation = document.createElement('nav')
  navigation.className = 'overview-actions'
  navigation.setAttribute('aria-label', '章节阅读')
  const link = (label: string, href: string) => {
    const anchor = document.createElement('a')
    anchor.href = href
    anchor.textContent = label
    navigation.append(anchor)
  }
  link('返回目录', chaptersHref(worldId, id))
  if (chapter.evaluation) link('同章评估', chaptersHref(worldId, id, chapter.id, true))
  if (novel.status === 'existing') {
    const previous = novel.chapters[chapter.number - 2]
    const next = novel.chapters[chapter.number]
    if (previous) link('上一章', chaptersHref(worldId, id, previous.id))
    if (next) link('下一章', chaptersHref(worldId, id, next.id))
  }
  const lines = document.createElement('ol')
  lines.className = 'chapter-lines'
  lines.setAttribute('aria-label', '章节正文')
  for (const [index, text] of chapter.body.split(/\r\n|\r|\n/).entries()) {
    const line = document.createElement('li')
    line.id = `line-${index + 1}`
    line.tabIndex = -1
    line.textContent = text
    lines.append(line)
  }
  page.replaceChildren(title, navigation, lines)
  const hash = document.defaultView?.location.hash
  if (hash && /^#line-\d+$/.test(hash)) {
    const target = document.getElementById(hash.slice(1))
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'center' })
  }
}
