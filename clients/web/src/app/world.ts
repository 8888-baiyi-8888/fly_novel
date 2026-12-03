import { readWorldCatalog } from '../api/index.js'
import { mountOverview } from '../pages/world/overview/index.js'
import { mountResources } from '../pages/world/resources/index.js'
import { mountCreateWorld, mountInitialization } from '../pages/world/initialization/index.js'
import { mountDeliveries } from '../pages/world/deliveries/index.js'
import { mountDeliveryReview } from '../pages/world/delivery-review/index.js'
import { mountDeliveryDetail } from '../pages/world/delivery-detail/index.js'
import { mountStoryRuns } from '../pages/world/story-runs/index.js'
import { mountStoryRunCreate } from '../pages/world/story-run-create/index.js'
import { mountStoryRunDetail } from '../pages/world/story-run-detail/index.js'
import { deliveriesHref, initializationHref, resourcesHref, storyRunsHref, worldHref } from './routes.js'

const page = document.getElementById('world-page')!
const match = /^\/worlds\/([^/]+)(?:\/(resources|deliveries|initialization|delivery-review|story-runs)(?:\/([^/]+))?)?\/?$/.exec(location.pathname)
const controller = new AbortController()
window.addEventListener('pagehide', event => {
  if (!event.persisted) controller.abort()
}, { signal: controller.signal })

async function load() {
  try {
    if (location.pathname === '/create-world') {
      mountCreateWorld(page, controller.signal)
      return
    }
    if (!match) throw new Error('找不到该世界页面。')
    const worldId = decodeURIComponent(match[1])
    const subpage = match[2]
    const recordId = match[3] === undefined ? undefined : decodeURIComponent(match[3])
    const savedStories = subpage === 'story-runs' && recordId !== 'new'
    const catalog = await readWorldCatalog(worldId, controller.signal).catch(error => {
      if (savedStories && !controller.signal.aborted) return undefined
      throw error
    })
    if (catalog) document.title = `${catalog.world.name} · 世界工作区 · Fly Novel`
    const overview = document.querySelector<HTMLAnchorElement>('#nav-overview')!
    const resources = document.querySelector<HTMLAnchorElement>('#nav-resources')!
    const initialization = document.querySelector<HTMLAnchorElement>('#nav-initialization')!
    const deliveries = document.querySelector<HTMLAnchorElement>('#nav-deliveries')!
    const stories = document.querySelector<HTMLAnchorElement>('#nav-story-runs')!
    overview.href = worldHref(worldId)
    resources.href = resourcesHref(worldId)
    initialization.href = initializationHref(worldId)
    initialization.hidden = !catalog?.world.managed
    deliveries.href = deliveriesHref(worldId)
    stories.href = storyRunsHref(worldId)
    const current = subpage === 'resources' ? resources : subpage === 'deliveries' || subpage === 'delivery-review' ? deliveries :
      subpage === 'story-runs' ? stories : subpage === 'initialization' ? initialization : overview
    current.setAttribute('aria-current', 'page')
    document.getElementById('world-nav')!.hidden = false
    switch (subpage) {
      case 'resources': if (catalog) await mountResources(page, catalog, new URLSearchParams(location.search).get('category'), recordId, controller.signal); break
      case 'initialization': await mountInitialization(page, worldId, controller.signal); break
      case 'delivery-review': await mountDeliveryReview(page, worldId, controller.signal); break
      case 'deliveries':
        if (recordId) await mountDeliveryDetail(page, worldId, recordId, controller.signal)
        else await mountDeliveries(page, worldId, controller.signal)
        break
      case 'story-runs':
        if (recordId === 'new') await mountStoryRunCreate(page, worldId, new URLSearchParams(location.search).get('delivery'), controller.signal)
        else if (recordId) await mountStoryRunDetail(page, worldId, recordId, controller.signal)
        else await mountStoryRuns(page, worldId, controller.signal)
        break
      default: if (catalog) mountOverview(page, catalog)
    }
  } catch (error) {
    if (controller.signal.aborted) return
    const title = document.createElement('h1')
    title.textContent = '世界工作区无法打开'
    const status = document.createElement('p')
    status.setAttribute('role', 'alert')
    status.textContent = error instanceof URIError ? '链接中的标识格式无效。' :
      error instanceof Error ? error.message : '暂时无法读取世界资料。'
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.textContent = '重试'
    retry.addEventListener('click', () => location.reload(), { signal: controller.signal })
    page.replaceChildren(title, status, retry)
  }
}

void load()
