import type { NovelChapter, NovelDetail } from '../../../api/types.js'
import { saveNovelChapter } from '../../../api/novels.js'
import { chapterLabel, chaptersHref } from '../../../app/routes.js'

export function mountChapterReader(page: HTMLElement, detail: NovelDetail, chapter: NovelChapter, signal: AbortSignal, message = ''): void {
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
  if (chapter.evaluation || detail.writable) link('同章评估', chaptersHref(worldId, id, chapter.id, true))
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
  const version = document.createElement('details')
  version.className = 'chapter-version'
  const versionLabel = document.createElement('summary')
  versionLabel.textContent = '稿件版本'
  const digest = document.createElement('code')
  digest.textContent = chapter.version
  version.append(versionLabel, digest)
  const feedback = document.createElement('p')
  feedback.setAttribute('role', 'status')
  feedback.textContent = message
  feedback.hidden = !message
  page.replaceChildren(title, navigation, version, feedback, lines)
  if (detail.writable) {
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.textContent = '编辑正文'
    navigation.append(edit)
    edit.addEventListener('click', () => {
      edit.hidden = true
      lines.hidden = true
      feedback.hidden = true
      const form = document.createElement('form')
      form.className = 'world-form chapter-edit'
      const label = document.createElement('label')
      label.textContent = '章节正文'
      const input = document.createElement('textarea')
      input.required = true
      input.value = chapter.body
      const startingText = input.value
      const save = document.createElement('button')
      save.type = 'submit'
      save.textContent = '保存正文'
      const cancel = document.createElement('button')
      cancel.type = 'button'
      cancel.textContent = '放弃编辑'
      label.append(input)
      const actions = document.createElement('div')
      actions.className = 'chapter-edit-actions'
      actions.append(save, cancel)
      form.append(label, actions)
      page.append(form)
      input.focus()
      const warn = (event: BeforeUnloadEvent) => {
        if (input.value !== startingText) event.preventDefault()
      }
      document.defaultView?.addEventListener('beforeunload', warn, { signal })
      const stopWarning = () => document.defaultView?.removeEventListener('beforeunload', warn)
      cancel.addEventListener('click', () => {
        stopWarning()
        form.remove()
        feedback.hidden = true
        lines.hidden = edit.hidden = false
        edit.focus()
      })
      form.addEventListener('submit', async event => {
        event.preventDefault()
        if (save.disabled) return
        save.disabled = cancel.disabled = input.readOnly = true
        feedback.hidden = false
        feedback.textContent = '正在保存正文…'
        try {
          const saved = await saveNovelChapter(worldId, id, chapter, input.value, signal)
          stopWarning()
          mountChapterReader(page, detail, saved, signal, '正文已保存。')
        } catch (error) {
          if (!signal.aborted) feedback.textContent = error instanceof Error ? error.message : '暂时无法保存正文。'
          save.disabled = cancel.disabled = input.readOnly = false
        }
      })
    })
  }
  const hash = document.defaultView?.location.hash
  if (hash && /^#line-\d+$/.test(hash)) {
    const target = document.getElementById(hash.slice(1))
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'center' })
  }
}
