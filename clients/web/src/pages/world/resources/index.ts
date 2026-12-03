import { readWorldResource } from '../../../api/index.js'
import type { WorldCatalog, WorldResource } from '../../../api/types.js'
import { resourcesHref } from '../../../app/routes.js'

function renderDocument(reader: HTMLElement, resource: WorldResource) {
  const document = reader.ownerDocument
  const heading = document.createElement('h2')
  heading.textContent = resource.title
  reader.replaceChildren(heading)
  if (resource.summary) {
    const intro = document.createElement('p')
    intro.className = 'resource-summary'
    intro.textContent = resource.summary
    reader.append(intro)
  }
  const body = document.createElement('pre')
  body.className = resource.format === 'json' && !resource.readingText ? 'resource-source' : 'resource-body'
  body.textContent = resource.readingText ?? resource.content
  reader.append(body)
  if (resource.readingText && resource.readingText !== resource.content) {
    const source = document.createElement('details')
    const label = document.createElement('summary')
    label.textContent = '查看原始资料'
    const raw = document.createElement('pre')
    raw.className = 'resource-source'
    raw.textContent = resource.content
    source.append(label, raw)
    reader.append(source)
  }
}

export async function mountResources(
  page: HTMLElement,
  { world, categories }: WorldCatalog,
  categoryId: string | null,
  resourceId: string | undefined,
  signal: AbortSignal,
): Promise<void> {
  const document = page.ownerDocument
  const selectedCategory = categories.find(category => category.resources.some(resource => resource.id === resourceId))
  const category = selectedCategory ?? categories.find(category => category.id === categoryId) ?? categories[0]
  const heading = document.createElement('h1')
  heading.textContent = '世界资料'
  const context = document.createElement('p')
  context.className = 'resource-context'
  context.textContent = `${world.name} · 当前交付快照`
  const directory = document.createElement('div')
  directory.className = 'resource-layout'
  const categoriesNav = document.createElement('nav')
  categoriesNav.className = 'resource-nav'
  categoriesNav.setAttribute('aria-label', '资料分类')
  for (const entry of categories) {
    const link = document.createElement('a')
    link.href = resourcesHref(world.id, { category: entry.id })
    link.textContent = `${entry.label} · ${entry.resources.length}`
    if (entry.id === category?.id) link.setAttribute('aria-current', 'page')
    categoriesNav.append(link)
  }
  const list = document.createElement('section')
  list.className = 'resource-list'
  const listTitle = document.createElement('h2')
  listTitle.textContent = category?.label ?? '资料目录'
  list.append(listTitle)
  for (const entry of category?.resources ?? []) {
    const link = document.createElement('a')
    link.href = resourcesHref(world.id, { resource: entry.id })
    link.textContent = entry.title
    if (resourceId === entry.id) link.setAttribute('aria-current', 'page')
    list.append(link)
  }
  const detail = document.createElement('article')
  detail.className = 'resource-reader'
  if (resourceId) {
    const back = document.createElement('a')
    back.className = 'back-link'
    back.href = resourcesHref(world.id, { category: category?.id })
    back.textContent = '返回资料列表'
    detail.append(back)
  }
  const reader = document.createElement('div')
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  status.textContent = resourceId ? '正在读取资料正文…' : category ? '从目录选择一份资料。' : '当前交付没有可浏览的资料。'
  reader.append(status)
  detail.append(reader)
  directory.append(categoriesNav, list, detail)
  page.replaceChildren(heading, context, directory)
  if (!resourceId) return
  if (document.defaultView?.matchMedia('(max-width: 700px)').matches) detail.scrollIntoView({ block: 'start' })
  try {
    const resource = await readWorldResource(world.id, resourceId, signal)
    renderDocument(reader, resource)
  } catch (error) {
    if (signal.aborted) return
    status.textContent = error instanceof Error ? error.message : '暂时无法读取这份资料。'
    status.setAttribute('role', 'alert')
  }
}
