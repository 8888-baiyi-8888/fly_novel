import { listNovels } from '../../../api/novels.js'
import { createNovelHref, novelsHref } from '../../../app/routes.js'

export async function mountNovels(page: HTMLElement, worldId: string, signal: AbortSignal): Promise<void> {
  const novels = await listNovels(worldId, signal)
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '小说管理'
  const create = document.createElement('a')
  create.className = 'primary-link'
  create.href = createNovelHref(worldId)
  create.textContent = '创建小说'
  const status = document.createElement('p')
  status.textContent = novels.length ? `${novels.length} 本小说工作区` : '还没有小说。可以从已结算的演绎创建。'
  const list = document.createElement('ul')
  list.className = 'delivery-list'
  for (const novel of novels) {
    const row = document.createElement('li')
    const link = document.createElement('a')
    const description = document.createElement('p')
    link.href = novelsHref(worldId, novel.id)
    link.textContent = novel.title ?? '小说工作区'
    description.textContent = novel.status === 'existing' ? `${novel.chapterCount} 章` :
      novel.status === 'running' ? '正在生成书名和简介' : novel.status === 'unavailable' ? '工作区暂不可读取' : '待完成创建'
    row.append(link, description)
    list.append(row)
  }
  page.replaceChildren(title, create, status, list)
}
