import { readWorldCatalog } from '../api/index.js'
import { mountOverview } from '../pages/world/overview/index.js'
import { mountResources } from '../pages/world/resources/index.js'
import { mountCreateWorld, mountInitialization } from '../pages/world/initialization/index.js'
import { mountDeliveries } from '../pages/world/deliveries/index.js'
import { mountDeliveryReview } from '../pages/world/delivery-review/index.js'
import { mountDeliveryDetail } from '../pages/world/delivery-detail/index.js'
import { deliveriesHref, initializationHref, resourcesHref, worldHref } from './routes.js'

const page = document.getElementById('world-page')!
const match = /^\/worlds\/([^/]+)(?:\/(resources|deliveries|initialization|delivery-review)(?:\/([^/]+))?)?\/?$/.exec(location.pathname)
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
    const catalog = await readWorldCatalog(worldId, controller.signal)
    document.title = `${catalog.world.name} · 世界工作区 · Fly Novel`
    const overview = document.querySelector<HTMLAnchorElement>('#nav-overview')!
    const resources = document.querySelector<HTMLAnchorElement>('#nav-resources')!
    const initialization = document.querySelector<HTMLAnchorElement>('#nav-initialization')!
    const deliveries = document.querySelector<HTMLAnchorElement>('#nav-deliveries')!
    overview.href = worldHref(worldId)
    resources.href = resourcesHref(worldId)
    initialization.href = initializationHref(worldId)
    initialization.hidden = !catalog.world.managed
    deliveries.href = deliveriesHref(worldId)
    const current = subpage === 'resources' ? resources : subpage === 'deliveries' || subpage === 'delivery-review' ? deliveries :
      subpage === 'initialization' ? initialization : overview
    current.setAttribute('aria-current', 'page')
    document.getElementById('world-nav')!.hidden = false
    switch (subpage) {
      case 'resources': await mountResources(page, catalog, new URLSearchParams(location.search).get('category'), recordId, controller.signal); break
      case 'initialization': await mountInitialization(page, worldId, controller.signal); break
      case 'delivery-review': await mountDeliveryReview(page, worldId, controller.signal); break
      case 'deliveries':
        if (recordId) await mountDeliveryDetail(page, worldId, recordId, controller.signal)
        else await mountDeliveries(page, worldId, controller.signal)
        break
      default: mountOverview(page, catalog)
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
