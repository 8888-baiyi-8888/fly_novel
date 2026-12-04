import { readWorldCatalog } from '../api/index.js'
import { readNovel, readNovelChapter } from '../api/novels.js'
import { mountOverview } from '../pages/world/overview/index.js'
import { mountResources } from '../pages/world/resources/index.js'
import { mountCreateWorld, mountInitialization } from '../pages/world/initialization/index.js'
import { mountDeliveries } from '../pages/world/deliveries/index.js'
import { mountDeliveryReview } from '../pages/world/delivery-review/index.js'
import { mountDeliveryDetail } from '../pages/world/delivery-detail/index.js'
import { mountStoryRuns } from '../pages/world/story-runs/index.js'
import { mountStoryRunCreate } from '../pages/world/story-run-create/index.js'
import { mountStoryRunDetail } from '../pages/world/story-run-detail/index.js'
import { mountNovels } from '../pages/world/novels/index.js'
import { mountNovelCreation } from '../pages/world/novel-create/index.js'
import { mountNovelOverview } from '../pages/novel/overview/index.js'
import { mountChapterDirectory } from '../pages/novel/chapter-directory/index.js'
import { mountChapterReader } from '../pages/novel/chapter-editor/index.js'
import { mountChapterEvaluation } from '../pages/novel/chapter-evaluation/index.js'
import { mountNovelBinding } from '../pages/novel/material-binding/index.js'
import { mountWriting } from '../pages/novel/writing/index.js'
import { mountBatchHistory } from '../pages/novel/batch-history/index.js'
import { mountBatchDetail } from '../pages/novel/batch-detail/index.js'
import { mountTasks } from '../pages/platform/tasks/index.js'
import { mountSettings } from '../pages/platform/settings/index.js'
import { rememberNovel, rememberWorld } from './recent.js'
import { batchesHref, chaptersHref, deliveriesHref, initializationHref, novelsHref, resourcesHref, storyRunsHref, worldHref, writingHref } from './routes.js'

const page = document.getElementById('world-page')!
const match = /^\/worlds\/([^/]+)(?:\/(resources|deliveries|initialization|delivery-review|story-runs|novels)(?:\/([^/]+))?)?(?:\/(materials|chapters|writing|batches)(?:\/([^/]+)(?:\/(evaluation))?)?)?\/?$/.exec(location.pathname)
const controller = new AbortController()
window.addEventListener('pagehide', event => {
  if (!event.persisted) controller.abort()
}, { signal: controller.signal })

async function openNovel(worldId: string, id: string, section?: string, itemId?: string, evaluation = false) {
  const signal = controller.signal
  const detail = await readNovel(worldId, id, signal)
  const overview = document.querySelector<HTMLAnchorElement>('#nav-novel-overview')!
  const chapters = document.querySelector<HTMLAnchorElement>('#nav-novel-chapters')!
  const materials = document.querySelector<HTMLAnchorElement>('#nav-novel-materials')!
  const writing = document.querySelector<HTMLAnchorElement>('#nav-novel-writing')!
  const batches = document.querySelector<HTMLAnchorElement>('#nav-novel-batches')!
  document.querySelector<HTMLAnchorElement>('#nav-novel-list')!.href = novelsHref(worldId)
  overview.href = novelsHref(worldId, id)
  chapters.href = chaptersHref(worldId, id)
  materials.href = `${novelsHref(worldId, id)}/materials`
  writing.href = writingHref(worldId, id)
  writing.hidden = !detail.writable || detail.novel.status !== 'existing'
  batches.href = batchesHref(worldId, id)
  batches.hidden = detail.novel.status !== 'existing'
  const current = section === 'materials' ? materials : section === 'chapters' ? chapters :
    section === 'writing' ? writing : section === 'batches' ? batches : overview
  current.setAttribute('aria-current', 'page')
  document.getElementById('novel-nav')!.hidden = false
  if (detail.novel.status === 'existing') {
    document.title = `${detail.novel.title} · Fly Novel`
    rememberNovel(window, worldId, id, detail.novel.title)
  }
  if (section === 'materials') mountNovelBinding(page, detail)
  else if (section === 'writing') await mountWriting(page, detail, signal)
  else if (section === 'batches') {
    if (itemId) await mountBatchDetail(page, detail, itemId, signal)
    else await mountBatchHistory(page, detail, signal)
  } else if (section === 'chapters' && itemId) {
    const chapter = await readNovelChapter(worldId, id, itemId, signal)
    if (evaluation) mountChapterEvaluation(page, detail, chapter, signal)
    else mountChapterReader(page, detail, chapter, signal)
  } else if (section === 'chapters') mountChapterDirectory(page, detail)
  else mountNovelOverview(page, detail, signal)
}

async function load() {
  try {
    if (location.pathname === '/settings') {
      document.title = '数据存储 · Fly Novel'
      document.getElementById('nav-settings')!.setAttribute('aria-current', 'page')
      await mountSettings(page, controller.signal)
      return
    }
    if (location.pathname === '/tasks') {
      document.title = '任务中心 · Fly Novel'
      document.getElementById('nav-tasks')!.setAttribute('aria-current', 'page')
      mountTasks(page, controller.signal)
      return
    }
    if (location.pathname === '/create-world') {
      mountCreateWorld(page, controller.signal)
      return
    }
    if (!match) throw new Error('找不到该世界页面。')
    const worldId = decodeURIComponent(match[1])
    const subpage = match[2]
    const recordId = match[3] === undefined ? undefined : decodeURIComponent(match[3])
    if (subpage === 'novels' && recordId && recordId !== 'new') {
      await openNovel(worldId, recordId, match[4], match[5] && decodeURIComponent(match[5]), match[6] === 'evaluation')
      rememberWorld(window, worldId)
      return
    }
    const savedStories = subpage === 'story-runs' && recordId !== 'new'
    const catalog = await readWorldCatalog(worldId, controller.signal).catch(error => {
      if ((savedStories || subpage === 'novels') && !controller.signal.aborted) return undefined
      throw error
    })
    if (catalog) {
      document.title = `${catalog.world.name} · 世界工作区 · Fly Novel`
      rememberWorld(window, worldId)
    }
    const overview = document.querySelector<HTMLAnchorElement>('#nav-overview')!
    const resources = document.querySelector<HTMLAnchorElement>('#nav-resources')!
    const initialization = document.querySelector<HTMLAnchorElement>('#nav-initialization')!
    const deliveries = document.querySelector<HTMLAnchorElement>('#nav-deliveries')!
    const stories = document.querySelector<HTMLAnchorElement>('#nav-story-runs')!
    const novels = document.querySelector<HTMLAnchorElement>('#nav-novels')!
    overview.href = worldHref(worldId)
    resources.href = resourcesHref(worldId)
    initialization.href = initializationHref(worldId)
    initialization.hidden = !catalog?.world.managed
    deliveries.href = deliveriesHref(worldId)
    stories.href = storyRunsHref(worldId)
    novels.href = novelsHref(worldId)
    const current = subpage === 'resources' ? resources : subpage === 'deliveries' || subpage === 'delivery-review' ? deliveries :
      subpage === 'story-runs' ? stories : subpage === 'novels' ? novels : subpage === 'initialization' ? initialization : overview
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
      case 'novels':
        if (recordId === 'new') await mountNovelCreation(page, worldId, new URLSearchParams(location.search), controller.signal)
        else await mountNovels(page, worldId, controller.signal)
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
