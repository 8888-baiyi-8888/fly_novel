import type { WorldCatalog } from '../../../api/types.js'
import { deliveriesHref, initializationHref, novelsHref, resourcesHref, storyRunsHref } from '../../../app/routes.js'

export function mountOverview(page: HTMLElement, catalog: WorldCatalog): void {
  const document = page.ownerDocument
  const { world, categories } = catalog
  const hero = document.createElement('section')
  hero.className = 'overview-hero'
  const title = document.createElement('h1')
  title.textContent = world.name
  hero.append(title)
  if (world.description) {
    const description = document.createElement('p')
    description.textContent = world.description
    hero.append(description)
  }
  const actions = document.createElement('div')
  actions.className = 'overview-actions'
  const browse = document.createElement('a')
  browse.className = 'primary-link'
  browse.href = resourcesHref(world.id)
  browse.textContent = '浏览世界资料'
  const deliveryLink = document.createElement('a')
  deliveryLink.href = '#delivery'
  deliveryLink.textContent = '当前交付'
  actions.append(browse, deliveryLink)
  const history = document.createElement('a')
  history.href = deliveriesHref(world.id)
  history.textContent = '交付记录'
  actions.append(history)
  const storyRuns = document.createElement('a')
  storyRuns.href = storyRunsHref(world.id)
  storyRuns.textContent = '故事演绎'
  actions.append(storyRuns)
  const novels = document.createElement('a')
  novels.href = novelsHref(world.id)
  novels.textContent = '小说管理'
  actions.append(novels)
  if (world.managed) {
    const initialization = document.createElement('a')
    initialization.href = initializationHref(world.id)
    initialization.textContent = '继续初始化'
    actions.append(initialization)
  }
  hero.append(actions)

  const materials = document.createElement('section')
  const materialsTitle = document.createElement('h2')
  materialsTitle.textContent = '资料分类'
  const grid = document.createElement('ul')
  grid.className = 'category-grid'
  for (const category of categories) {
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = resourcesHref(world.id, { category: category.id })
    link.textContent = category.label
    const count = document.createElement('span')
    count.textContent = `${category.resources.length} 份`
    link.append(count)
    item.append(link)
    grid.append(item)
  }
  materials.append(materialsTitle, grid)

  const delivery = document.createElement('section')
  delivery.id = 'delivery'
  delivery.className = 'delivery-card'
  const deliveryTitle = document.createElement('h2')
  deliveryTitle.textContent = '当前交付'
  const version = document.createElement('code')
  version.textContent = world.deliveryId ?? '尚未交付'
  delivery.append(deliveryTitle, version)
  page.replaceChildren(hero, materials, delivery)
  if (document.defaultView?.location.hash === '#delivery') delivery.scrollIntoView()
}
