import { readDelivery } from '../../../api/initialization.js'
import type { SnapshotDocument } from '../../../api/types.js'
import { createStoryRunHref, deliveriesHref } from '../../../app/routes.js'

export function appendSnapshot(container: HTMLElement, documents: SnapshotDocument[]): void {
  const document = container.ownerDocument
  for (const [index, artifact] of documents.entries()) {
    const entry = document.createElement('details')
    entry.className = 'snapshot-document'
    entry.open = index === 0
    const heading = document.createElement('summary')
    heading.textContent = artifact.title
    const content = document.createElement('pre')
    content.className = 'resource-body'
    content.textContent = artifact.content
    entry.append(heading, content)
    container.append(entry)
  }
}

export async function mountDeliveryDetail(page: HTMLElement, worldId: string, deliveryId: string, signal: AbortSignal) {
  const { artifacts, createdAt } = await readDelivery(worldId, deliveryId, signal)
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '交付详情'
  const back = document.createElement('a')
  back.href = deliveriesHref(worldId)
  back.textContent = '返回交付记录'
  const meta = document.createElement('p')
  meta.textContent = `${new Date(createdAt).toLocaleString('zh-CN')} · ${deliveryId} · 交付快照`
  const create = document.createElement('a')
  create.className = 'primary-link'
  create.href = createStoryRunHref(worldId, deliveryId)
  create.textContent = '从此交付新建演绎'
  const actions = document.createElement('div')
  actions.className = 'overview-actions'
  actions.append(create, back)
  page.replaceChildren(title, actions, meta)
  appendSnapshot(page, artifacts)
}
