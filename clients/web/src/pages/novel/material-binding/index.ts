import type { NovelDetail } from '../../../api/types.js'
import { deliveriesHref, storyRunsHref } from '../../../app/routes.js'

export function mountNovelBinding(page: HTMLElement, detail: NovelDetail): void {
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '素材绑定'
  const list = document.createElement('dl')
  list.className = 'novel-bindings'
  const row = (label: string, content: string, href?: string) => {
    const term = document.createElement('dt')
    const value = document.createElement('dd')
    term.textContent = label
    if (href) {
      const link = document.createElement('a')
      link.href = href
      link.textContent = content
      value.append(link)
    } else value.textContent = content
    list.append(term, value)
  }
  const source = detail.sources
  row('小说目录', detail.managed ? 'Web 工作台管理' : '已有工作区')
  row('世界交付 · 只读', source.deliveryId, deliveriesHref(detail.worldId, source.deliveryId))
  row('演绎结算 · 只读', source.storyName ?? '已绑定本地结算素材',
    source.storyRunId ? storyRunsHref(detail.worldId, source.storyRunId) : undefined)
  if (source.materialCount !== undefined) row('正式结算', `${source.materialCount} 项`)
  page.replaceChildren(title, list)
}
