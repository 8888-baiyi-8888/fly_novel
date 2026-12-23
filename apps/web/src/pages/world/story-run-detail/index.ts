import { readStoryRun, storyAction, storyStatus } from '../../../api/story-runs.js'
import type { StoryReport, StoryRunDetail } from '../../../api/types.js'
import { createNovelHref, deliveriesHref, storyRunsHref } from '../../../app/routes.js'

const sections = { overview: '演绎总览', plan: '故事规划', scenes: '演绎过程', reports: '正式回报' } as const
type Tab = keyof typeof sections

export async function mountStoryRunDetail(page: HTMLElement, worldId: string, id: string, signal: AbortSignal) {
  const document = page.ownerDocument
  const view = document.defaultView!
  const param = new URLSearchParams(view.location.search).get('tab')
  let tab: Tab = param === 'plan' || param === 'scenes' || param === 'reports' ? param : 'overview'
  let current: StoryRunDetail = await readStoryRun(worldId, id, signal)
  let lastSaved = current
  let timer: number | undefined
  let sending = false
  const title = document.createElement('h1')
  title.textContent = current.run.name
  document.title = `${current.run.name} · 故事演绎 · Fly Novel`
  const back = document.createElement('a')
  back.href = storyRunsHref(worldId)
  back.textContent = '返回演绎列表'
  const feedback = document.createElement('p')
  feedback.setAttribute('role', 'status')
  const controls = document.createElement('div')
  controls.className = 'overview-actions'
  const review = document.createElement('section')
  const navigation = document.createElement('nav')
  navigation.className = 'story-tabs'
  navigation.setAttribute('aria-label', '演绎详情栏目')
  const content = document.createElement('section')
  page.replaceChildren(title, back, feedback, controls, review, navigation, content)

  const paragraph = (parent: HTMLElement, text: string) => {
    const node = document.createElement('p')
    node.textContent = text
    parent.append(node)
  }
  const list = (parent: HTMLElement, label: string, entries: string[]) => {
    if (!entries.length) return
    paragraph(parent, label)
    const items = document.createElement('ul')
    for (const text of entries) {
      const entry = document.createElement('li')
      entry.textContent = text
      items.append(entry)
    }
    parent.append(items)
  }
  const block = (parent: HTMLElement, label: string) => {
    const element = document.createElement('details')
    element.className = 'snapshot-document'
    const name = document.createElement('summary')
    name.textContent = label
    element.append(name)
    parent.append(element)
    return element
  }
  const report = (parent: HTMLElement, value: StoryReport) => {
    paragraph(parent, value.summary)
    list(parent, '变化', value.changes)
    list(parent, '未决事项', value.unresolved)
    paragraph(parent, `证据：${value.evidence}`)
  }

  function renderTab() {
    content.replaceChildren()
    const headings = Object.entries(sections)
    navigation.replaceChildren(...headings.map(([key, label]) => {
      const link = document.createElement('a')
      link.href = `?tab=${key}`
      link.textContent = label
      if (key === tab) link.setAttribute('aria-current', 'page')
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        tab = key as Tab
        view.history.replaceState(null, '', link.href)
        renderTab()
      })
      return link
    }))
    const data = current.operation?.status === 'running' ? lastSaved : current
    if (tab === 'overview') {
      const delivery = document.createElement('a')
      delivery.href = deliveriesHref(worldId, data.run.deliveryId)
      delivery.textContent = `绑定交付 ${data.run.deliveryId}`
      content.append(delivery)
      paragraph(content, data.run.task)
      list(content, '补充已知事实', data.run.facts)
      list(content, '发展方向', data.run.directions)
    } else if (tab === 'plan') {
      if (data.plan?.kind === 'no_events') paragraph(content, data.plan.reason)
      else if (data.plan?.kind === 'planned') {
        list(content, '初步事件安排', data.plan.events.map(event => event.description))
        const nodes = data.nodes ?? []
        const tree = (parent: string | null): HTMLUListElement => {
          const level = document.createElement('ul')
          for (const node of nodes.filter(item => item.parentId === parent)) {
            const item = document.createElement('li')
            item.textContent = `${node.description} · ${storyStatus(node.status)}`
            const children = tree(node.id)
            if (children.children.length) item.append(children)
            level.append(item)
          }
          return level
        }
        if (nodes.length) {
          const heading = document.createElement('h2')
          heading.textContent = '故事树'
          content.append(heading, tree(null))
        }
      } else paragraph(content, '还没有已保存的故事规划。')
    } else if (tab === 'scenes') {
      for (const scene of data.scenes ?? []) {
        const story = data.nodes?.find(node => node.id === scene.storyId)
        const panel = block(content, `第 ${scene.order} 场 · ${story?.description ?? scene.storyId} · ${storyStatus(scene.status)}`)
        paragraph(panel, scene.situation)
        for (const action of scene.actions) {
          const event = block(panel, `${action.task} · ${storyStatus(action.status)}`)
          if (action.characterId) paragraph(event, `角色 ${action.characterId}`)
          paragraph(event, action.text)
        }
        if (scene.settlement) report(panel, scene.settlement.simulation)
      }
      if (!data.scenes?.length) paragraph(content, '还没有保存的场景。')
    } else {
      for (const { result } of data.reports ?? []) {
        const story = data.nodes?.find(node => node.id === result.storyId)
        const panel = block(content, story?.description ?? result.storyId)
        report(panel, result.value)
        paragraph(panel, `上级回执：${result.receipt}`)
      }
      if (!data.reports?.length) paragraph(content, '还没有正式故事回报。')
      if (data.materials?.length) {
        const heading = document.createElement('h2')
        heading.textContent = `可供小说绑定的结算素材 · ${data.materials.length} 项`
        content.append(heading)
        list(content, '已正式结算的子故事', data.materials.map(material => material.description))
        const create = document.createElement('a')
        create.className = 'primary-link'
        create.href = createNovelHref(worldId, id, data.run.deliveryId)
        create.textContent = '使用这些素材创建小说'
        content.append(create)
      }
    }
  }

  function button(parent: HTMLElement, label: string, input: object) {
    const control = document.createElement('button')
    control.type = 'button'
    control.textContent = label
    control.addEventListener('click', () => void execute(input))
    parent.append(control)
  }

  function render() {
    if (current.operation?.status !== 'running') lastSaved = current
    const completed = current.operation?.status === 'running' ? lastSaved.completedCount : current.completedCount
    const reason = current.operation?.reason ?? current.reason
    feedback.textContent = [storyStatus(current.status), `${completed} 个已完成子故事`, reason].filter(Boolean).join(' · ')
    controls.replaceChildren()
    review.replaceChildren()
    if (current.operation?.status === 'running') {
      if (current.operation.action !== 'review') button(controls, '暂停本次操作', { action: 'pause' })
    } else if (current.review) {
      const prompt = document.createElement('h2')
      prompt.textContent = '审阅故事安排'
      const pending = current.review
      review.append(prompt)
      const stories = new Map(pending.children.map(child => [child.id, child.description]))
      for (const option of pending.options) {
        const panel = block(review, option.label)
        panel.open = pending.options.length === 1
        list(panel, '拟按以下顺序推进', option.order.map(story => stories.get(story) ?? story))
        button(panel, '确认此安排', { action: 'review', storyId: pending.storyId, reviewId: pending.reviewId,
          choice: { kind: 'accept', optionId: option.id } })
      }
      button(review, '取消此安排', { action: 'review', storyId: pending.storyId, reviewId: pending.reviewId, choice: { kind: 'cancel' } })
    } else if (current.status === 'unplanned') {
      button(controls, '继续规划', { action: 'plan' })
    } else if (['not-started', 'paused', 'needs-review'].includes(current.status)) {
      button(controls, current.status === 'needs-review' ? '从保存点继续' : '推进一批', { action: 'advance' })
    }
    renderTab()
  }

  async function refresh() {
    view.clearTimeout(timer)
    current = await readStoryRun(worldId, id, signal)
    render()
    if (current.operation?.status === 'running') timer = view.setTimeout(() => {
      void refresh().catch(error => {
        if (!signal.aborted) feedback.textContent = error instanceof Error ? error.message : '读取进度失败，请刷新页面。'
      })
    }, 1000)
  }
  async function execute(input: object) {
    if (sending) return
    sending = true
    try {
      await storyAction(worldId, id, input, signal)
      await refresh()
    } catch (error) {
      if (!signal.aborted) feedback.textContent = error instanceof Error ? error.message : '演绎操作失败。'
    } finally { sending = false }
  }

  signal.addEventListener('abort', () => view.clearTimeout(timer), { once: true })
  render()
  if (current.operation?.status === 'running') await refresh()
}
