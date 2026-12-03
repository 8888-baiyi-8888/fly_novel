import { listDeliveries } from '../../../api/initialization.js'
import { deliveriesHref } from '../../../app/routes.js'

export async function mountDeliveries(page: HTMLElement, worldId: string, signal: AbortSignal) {
  const deliveries = await listDeliveries(worldId, signal)
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '世界交付'
  page.replaceChildren(title)
  if (!deliveries.length) {
    const empty = document.createElement('p')
    empty.textContent = '暂无已保存的交付。'
    page.append(empty)
  }
  const list = document.createElement('ul')
  list.className = 'delivery-list'
  for (const delivery of deliveries) {
    const item = document.createElement('li')
    const link = document.createElement('a')
    const time = document.createElement('time')
    link.href = deliveriesHref(worldId, delivery.id)
    link.textContent = delivery.id
    time.dateTime = delivery.createdAt
    time.textContent = `${new Date(delivery.createdAt).toLocaleString('zh-CN')} · ${delivery.resourceCount} 份资料`
    item.append(link, time)
    list.append(item)
  }
  page.append(list)
}
