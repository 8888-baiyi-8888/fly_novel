import { readWorldList } from '../../../api/index.js'
import { readTasks, taskLabels } from '../../../api/tasks.js'
import type { WorldSummary } from '../../../api/types.js'
import { initializationHref, novelsHref, storyRunsHref, worldHref } from '../../../app/routes.js'
import { recentNovels, recentWorldIds, rememberWorld } from '../../../app/recent.js'

const starColors = ['#b8caff', '#b3e7fa', '#f6cbb0', '#d7b5ff', '#f8badb']
const platformMessages: Record<string, string> = {
  settings: '设置页面尚未接入。',
  user: '用户页面尚未接入。',
}

function drawStarfield(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d')
  if (!context) return
  let seed = 723669
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let index = 0; index < 790; index += 1) {
    const x = random() * canvas.width
    const y = index < 480
      ? random() * canvas.height
      : canvas.height * (.77 - .47 * x / canvas.width) + (random() + random() - 1) * canvas.height * .31
    const near = index < 32
    const radius = near ? .85 + random() * .9 : .25 + random() * .7
    const opacity = near ? .48 + random() * .4 : .13 + random() * .42
    const color = index % 3 === 0 ? '197, 174, 255' : '190, 213, 255'
    if (near) {
      const glow = context.createRadialGradient(x, y, 0, x, y, radius * 6)
      glow.addColorStop(0, `rgba(${color}, .35)`)
      glow.addColorStop(1, `rgba(${color}, 0)`)
      context.fillStyle = glow
      context.fillRect(x - 10, y - 10, 20, 20)
    }
    context.fillStyle = `rgba(${color}, ${opacity})`
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.fill()
  }
}

function createStar(document: Document, world: WorldSummary, index: number, count: number) {
  const item = document.createElement('li')
  item.className = 'world-star'
  const hash = [...world.id].reduce((value, char) => Math.imul(value, 31) + char.charCodeAt(0) >>> 0, 0)
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  const angle = (index - 1) * goldenAngle - .6 + (hash % 13 - 6) * .026
  const radius = count === 1 ? 0 : Math.sqrt(index / (count - 1))
  item.style.setProperty('--x', `${48 + Math.cos(angle) * radius * 35}%`)
  item.style.setProperty('--y', `${46 + Math.sin(angle) * radius * 32}%`)
  item.style.setProperty('--star-color', starColors[hash % starColors.length])
  item.style.setProperty('--core-size', `${1.2 + (hash % 9) * .05}rem`)
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'star-button'
  button.dataset.worldId = world.id
  button.setAttribute('aria-controls', 'world-details')
  button.setAttribute('aria-expanded', 'false')
  const core = document.createElement('span')
  core.className = 'stellar-core'
  core.setAttribute('aria-hidden', 'true')
  const label = document.createElement('span')
  label.className = 'world-name'
  label.textContent = world.name
  button.append(core, label)

  const preview = document.createElement('div')
  preview.className = 'star-preview'
  preview.setAttribute('aria-hidden', 'true')
  const previewTitle = document.createElement('strong')
  previewTitle.textContent = world.name
  const description = world.description ?? (world.deliveryId ? '已绑定世界交付' : '世界尚待交付')
  preview.append(previewTitle, description.length > 110 ? description.slice(0, 110) + '…' : description)
  item.append(button, preview)
  return { world, item, button }
}

export function mountWorldList(document: Document): void {
  function element<T extends HTMLElement>(id: string): T {
    const node = document.getElementById(id)
    if (!node) throw new Error(`宇宙星图缺少元素 ${id}`)
    return node as T
  }

  const window = document.defaultView
  if (!window) throw new Error('宇宙星图需要浏览器窗口')
  const view: Window = window
  const search = element<HTMLInputElement>('world-search')
  const atlas = element('atlas-view')
  const surface = element('star-surface')
  const starsList = element('world-list')
  const status = element('world-status')
  const retry = element<HTMLButtonElement>('retry-worlds')
  const retryIssues = element<HTMLButtonElement>('retry-issues')
  const create = element('empty-create')
  const state = element('atlas-state')
  const details = element('world-details')
  const platformNotice = element('platform-notice')
  const recent = element('recent-worlds')
  const issues = element<HTMLDetailsElement>('world-errors')
  const controller = new AbortController()
  const { signal } = controller
  let recentIds = recentWorldIds(view)
  let stars: ReturnType<typeof createStar>[] = []
  let matches: typeof stars = []
  let selected: typeof stars[number] | undefined
  let focusFrame = 0

  drawStarfield(element<HTMLCanvasElement>('starfield'))

  function searchTarget() {
    const query = search.value.trim().toLowerCase()
    if (!query) return undefined
    return matches.find(({ world }) => world.name.toLowerCase() === query || world.id.toLowerCase() === query) ?? matches[0]
  }

  function centerOn(star?: typeof selected) {
    view.cancelAnimationFrame(focusFrame)
    focusFrame = view.requestAnimationFrame(() => {
      const x = star?.item.offsetLeft ?? surface.offsetWidth / 2
      const y = star?.item.offsetTop ?? surface.offsetHeight / 2
      atlas.scrollTo({ left: x - atlas.clientWidth / 2, top: y - atlas.clientHeight / 2 })
    })
  }

  function closeDetails(restoreFocus = false) {
    const old = selected
    old?.item.classList.remove('is-selected')
    old?.button.setAttribute('aria-expanded', 'false')
    selected = undefined
    details.classList.remove('is-open')
    details.inert = true
    if (restoreFocus) old?.button.focus({ preventScroll: true })
  }

  function renderRecent() {
    const buttons = recentIds.flatMap(id => {
      const star = stars.find(entry => entry.world.id === id)
      if (!star) return []
      const item = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = star.world.name
      button.dataset.recentId = id
      item.append(button)
      return [item]
    })
    element('recent-list').replaceChildren(...buttons)
    recent.hidden = buttons.length === 0
    const novelLinks = recentNovels(view).flatMap(novel => {
      if (!stars.some(star => star.world.id === novel.worldId)) return []
      const item = document.createElement('li')
      const link = document.createElement('a')
      link.href = novelsHref(novel.worldId, novel.id)
      link.textContent = novel.title
      item.append(link)
      return [item]
    })
    element('recent-novel-list').replaceChildren(...novelLinks)
    element('recent-novels').hidden = novelLinks.length === 0
  }

  function select(star: typeof stars[number]) {
    const wasOpen = !details.inert
    selected?.item.classList.remove('is-selected')
    selected?.button.setAttribute('aria-expanded', 'false')
    selected = star
    star.item.classList.add('is-selected')
    star.button.setAttribute('aria-expanded', 'true')
    element('detail-name').textContent = star.world.name
    element('detail-description').textContent = star.world.description ?? '暂无简介'
    element('detail-delivery').textContent = star.world.deliveryId ?? '尚未交付'
    element('detail-initialization').textContent = star.world.initializing ? '任务运行中' : star.world.deliveryId ? '已交付' : '待完成'
    element('detail-delivery-state').textContent = star.world.deliveryId ? '可读取' : '待交付'
    element<HTMLAnchorElement>('enter-world').href = worldHref(star.world.id)
    element<HTMLAnchorElement>('world-story-runs').href = storyRunsHref(star.world.id)
    element<HTMLAnchorElement>('world-novels').href = novelsHref(star.world.id)
    const continuation = element<HTMLAnchorElement>('continue-initialization')
    continuation.hidden = !star.world.managed
    continuation.href = initializationHref(star.world.id)
    details.style.setProperty('--star-color', star.item.style.getPropertyValue('--star-color'))
    details.inert = false
    details.classList.add('is-open')
    if (!wasOpen) element('close-details').focus({ preventScroll: true })
    recentIds = rememberWorld(view, star.world.id, recentIds)
    renderRecent()
    centerOn(star)
  }

  function filter() {
    const query = search.value.trim().toLowerCase()
    matches = stars.filter(({ world, item }) => {
      const matched = world.name.toLowerCase().includes(query) || world.id.toLowerCase().includes(query)
      item.classList.toggle('is-match', query !== '' && matched)
      item.classList.toggle('is-muted', query !== '' && !matched)
      return matched
    })
    state.hidden = !query || matches.length > 0
    status.textContent = '没有找到匹配的世界。试试其他名称或世界标识。'
    element('search-status').textContent = query && matches.length ? `找到 ${matches.length} 个世界` : ''
    if (query && matches.length) centerOn(searchTarget())
  }

  async function load() {
    retry.disabled = retryIssues.disabled = true
    search.disabled = true
    retry.hidden = create.hidden = issues.hidden = true
    issues.open = false
    state.hidden = false
    status.textContent = '正在读取世界…'
    try {
      const data = await readWorldList(signal)
      closeDetails()
      stars = data.worlds.map((world, index) => createStar(document, world, index, data.worlds.length))
      const scale = Math.sqrt(stars.length)
      surface.style.setProperty('--map-width', stars.length < 2 ? '100%' : `${14 + 8 * scale}rem`)
      surface.style.setProperty('--map-height', stars.length < 2 ? '100%' : `${9 + 6 * scale}rem`)
      starsList.replaceChildren(...stars.map(star => star.item))
      element('world-count').textContent = `${stars.length} 个世界`
      const errors = data.issues.map(issue => {
        const item = document.createElement('li')
        item.textContent = `${issue.source}：${issue.reason}`
        return item
      })
      element('world-error-list').replaceChildren(...errors)
      issues.hidden = errors.length === 0
      element('world-error-heading').textContent = stars.length ? '部分世界读取失败' : '世界交付读取失败'
      renderRecent()
      search.disabled = stars.length === 0
      if (stars.length) {
        filter()
        const requested = new URLSearchParams(view.location.search).get('world')
        const match = stars.find(star => star.world.id === requested)
        if (match) select(match)
      }
      else if (errors.length) {
        status.textContent = '已配置的世界暂不可读取。'
        retry.hidden = false
      } else {
        status.textContent = '宇宙中还没有世界。'
        create.hidden = false
      }
    } catch (error) {
      if (signal.aborted) return
      status.textContent = '暂时无法读取世界星图，请重试。'
      retry.hidden = false
      console.error(error)
    } finally {
      retry.disabled = retryIssues.disabled = false
    }
  }

  search.addEventListener('input', filter, { signal })
  element('world-search-form').addEventListener('submit', event => {
    event.preventDefault()
    const target = searchTarget()
    if (target) select(target)
  }, { signal })
  for (const button of [retry, retryIssues]) {
    button.addEventListener('click', () => void load(), { signal })
  }
  element('reset-atlas').addEventListener('click', () => {
    closeDetails()
    platformNotice.hidden = true
    search.value = ''
    if (stars.length) filter()
    centerOn()
  }, { signal })
  element('close-details').addEventListener('click', () => closeDetails(true), { signal })
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !search.disabled) {
      event.preventDefault()
      search.focus()
    }
    if (event.key === 'Escape' && selected) closeDetails(true)
  }, { signal })
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return
    const action = event.target.closest<HTMLButtonElement>('button')
    const id = action?.dataset.worldId ?? action?.dataset.recentId
    const star = id === undefined ? undefined : stars.find(entry => entry.world.id === id)
    if (star) {
      select(star)
      return
    }
    if (!details.contains(event.target)) closeDetails()
    const platformMessage = platformMessages[action?.dataset.platformAction ?? '']
    platformNotice.hidden = !platformMessage
    if (platformMessage) platformNotice.textContent = platformMessage
  }, { signal })
  view.addEventListener('resize', () => centerOn(selected ?? searchTarget()), { signal })
  details.addEventListener('transitionend', event => {
    if (event.propertyName === 'flex-basis') centerOn(selected ?? searchTarget())
  }, { signal })
  view.addEventListener('pagehide', event => {
    if (event.persisted) return
    view.cancelAnimationFrame(focusFrame)
    controller.abort()
  }, { signal })
  async function refreshTaskSummary() {
    const link = element('platform-tasks')
    try {
      const { tasks, issues } = await readTasks(signal)
      const summary = (['running', 'waiting', 'failed'] as const).flatMap(status => {
        const count = tasks.filter(task => task.status === status).length
        return count ? [`${taskLabels[status]} ${count}`] : []
      }).join(' · ')
      link.textContent = tasks.length ? `任务中心 ${tasks.length}` : '任务中心'
      link.setAttribute('aria-label', ['任务中心', summary, issues.length ? '部分任务暂时无法读取' : ''].filter(Boolean).join('，'))
      link.title = summary
    } catch {
      if (!signal.aborted) link.title = '暂时无法读取任务摘要'
    }
  }
  view.addEventListener('pageshow', event => {
    if (!event.persisted) return
    recentIds = recentWorldIds(view)
    renderRecent()
    void refreshTaskSummary()
  }, { signal })
  void load()
  void refreshTaskSummary()
}
