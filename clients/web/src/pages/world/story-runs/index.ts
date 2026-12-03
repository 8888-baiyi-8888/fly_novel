import { listStoryRuns, storyStatus } from '../../../api/story-runs.js'
import { createStoryRunHref, deliveriesHref, storyRunsHref } from '../../../app/routes.js'

export async function mountStoryRuns(page: HTMLElement, worldId: string, signal: AbortSignal): Promise<void> {
  const runs = await listStoryRuns(worldId, signal)
  const document = page.ownerDocument
  const heading = document.createElement('h1')
  heading.textContent = '故事演绎'
  const create = document.createElement('a')
  create.className = 'primary-link'
  create.href = createStoryRunHref(worldId)
  create.textContent = '新建演绎'
  const status = document.createElement('p')
  status.textContent = runs.length ? `${runs.length} 次演绎` : '当前世界还没有演绎。选择一份交付开始规划。'
  const list = document.createElement('ul')
  list.className = 'delivery-list story-list'
  for (const run of runs) {
    const item = document.createElement('li')
    const title = document.createElement('a')
    title.href = storyRunsHref(worldId, run.id)
    title.textContent = run.name
    const details = document.createElement('p')
    const progress = run.status === 'running' || run.status === 'planning' ? '' : ` · ${run.completedCount} 个已完成子故事`
    details.textContent = `${storyStatus(run.status)}${progress} · ${new Date(run.createdAt).toLocaleString('zh-CN')}`
    const input = document.createElement('p')
    input.textContent = run.task.length > 200 ? run.task.slice(0, 200) + '…' : run.task
    const source = document.createElement('a')
    source.href = deliveriesHref(worldId, run.deliveryId)
    source.textContent = `交付 ${run.deliveryId}`
    item.append(title, details, input, source)
    list.append(item)
  }
  page.replaceChildren(heading, create, status, list)
}
