import { readNovel, retryNovel } from '../../../api/novels.js'
import type { NovelDetail } from '../../../api/types.js'
import { batchesHref, chapterLabel, chaptersHref, novelsHref, writingHref } from '../../../app/routes.js'

export function mountNovelOverview(page: HTMLElement, initial: NovelDetail, signal: AbortSignal): void {
  const document = page.ownerDocument
  const view = document.defaultView!
  const { worldId, id } = initial
  let timer: number | undefined
  const render = (detail: NovelDetail) => {
    const { novel } = detail
    const title = document.createElement('h1')
    title.textContent = novel.status === 'existing' ? novel.title : '创建小说'
    document.title = `${title.textContent} · Fly Novel`
    const status = document.createElement('p')
    status.setAttribute('role', 'status')
    page.replaceChildren(title, status)
    if (novel.status === 'existing') {
      status.textContent = `已保存 ${novel.chapters.length} 章`
      const synopsis = document.createElement('section')
      synopsis.className = 'novel-synopsis'
      const heading = document.createElement('h2')
      heading.textContent = '内容简介'
      const body = document.createElement('p')
      body.textContent = novel.synopsis
      synopsis.append(heading, body)
      const links = document.createElement('div')
      links.className = 'overview-actions'
      const chapters = document.createElement('a')
      chapters.className = 'primary-link'
      chapters.href = chaptersHref(worldId, id)
      chapters.textContent = '章节目录'
      const materials = document.createElement('a')
      materials.href = `${novelsHref(worldId, id)}/materials`
      materials.textContent = '素材绑定'
      links.append(chapters, materials)
      const batches = document.createElement('a')
      batches.href = batchesHref(worldId, id)
      batches.textContent = '查看创作批次'
      links.append(batches)
      if (detail.writable) {
        const writing = document.createElement('a')
        writing.href = writingHref(worldId, id)
        writing.textContent = '开始章节创作'
        links.append(writing)
        const writingNav = document.getElementById('nav-novel-writing')
        if (writingNav) writingNav.hidden = false
      }
      const batchNav = document.getElementById('nav-novel-batches')
      if (batchNav) batchNav.hidden = false
      const latest = novel.chapters.at(-1)
      if (latest) {
        const link = document.createElement('a')
        link.href = chaptersHref(worldId, id, latest.id)
        link.textContent = chapterLabel(latest.number, latest.title)
        links.append(link)
      }
      page.append(synopsis, links)
    } else if (detail.operation === 'running') {
      status.textContent = '正在生成书名和简介。创建完成后会在这里显示小说总览。'
      timer = view.setTimeout(read, 1000)
    } else {
      status.textContent = detail.operation === 'failed' ? '创建未完成，请核对模型设置和本机日志后重试。' :
        detail.operation === 'cancelled' ? '创建已中止。可以使用原有素材继续创建。' : '此工作区尚未创建小说。'
      if (detail.managed) {
        const retry = document.createElement('button')
        retry.type = 'button'
        retry.textContent = '继续创建'
        retry.addEventListener('click', async () => {
          retry.disabled = true
          status.textContent = '正在提交创建请求…'
          try { await retryNovel(worldId, id, signal); await read() }
          catch (error) {
            if (!signal.aborted) status.textContent = error instanceof Error ? error.message : '无法继续创建。'
          } finally { retry.disabled = false }
        }, { signal })
        page.append(retry)
      }
    }
  }
  async function read() {
    try { render(await readNovel(worldId, id, signal)) }
    catch (error) {
      if (!signal.aborted) {
        const status = page.querySelector('[role="status"]')
        if (status) status.textContent = error instanceof Error ? error.message : '无法刷新小说状态。'
      }
    }
  }
  signal.addEventListener('abort', () => view.clearTimeout(timer), { once: true })
  render(initial)
}
