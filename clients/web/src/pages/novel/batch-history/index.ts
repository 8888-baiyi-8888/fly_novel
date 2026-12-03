import { batchStatus, readBatchHistory } from '../../../api/novel-batches.js'
import type { NovelDetail } from '../../../api/types.js'
import { batchesHref, writingHref } from '../../../app/routes.js'

export async function mountBatchHistory(page: HTMLElement, detail: NovelDetail, signal: AbortSignal): Promise<void> {
  const { worldId, id } = detail
  const { batches } = await readBatchHistory(worldId, id, signal)
  const document = page.ownerDocument
  const heading = document.createElement('h1')
  heading.textContent = '创作批次'
  page.replaceChildren(heading)
  if (detail.writable) {
    const writing = document.createElement('a')
    writing.className = 'primary-link'
    writing.href = writingHref(worldId, id)
    writing.textContent = '新建创作批次'
    page.append(writing)
  }
  if (!batches.length) {
    const empty = document.createElement('p')
    empty.textContent = '暂无已保存的创作批次。'
    page.append(empty)
    return
  }
  const list = document.createElement('ul')
  list.className = 'delivery-list'
  for (const batch of batches) {
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = batchesHref(worldId, id, batch.id)
    link.textContent = new Date(batch.openedAt).toLocaleString('zh-CN')
    const status = document.createElement('p')
    status.textContent = `${batchStatus(batch.status)} · 已保存 ${batch.completedChapters.length} / ${batch.chapterCount} 章`
    item.append(link, status)
    list.append(item)
  }
  page.append(list)
}
