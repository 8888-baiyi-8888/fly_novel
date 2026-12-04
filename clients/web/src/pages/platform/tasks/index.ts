import { readTasks, taskLabels } from '../../../api/tasks.js'
import type { PlatformTask } from '../../../api/types.js'

const kinds: Record<PlatformTask['kind'], string> = { world: '世界', story: '故事演绎', novel: '小说' }

export function mountTasks(page: HTMLElement, signal: AbortSignal): void {
  const document = page.ownerDocument
  const view = document.defaultView!
  const title = document.createElement('h1')
  title.textContent = '任务中心'
  const refresh = document.createElement('button')
  refresh.type = 'button'
  refresh.textContent = '刷新任务'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  const content = document.createElement('div')
  content.className = 'task-groups'
  page.replaceChildren(title, refresh, status, content)
  let timer: number | undefined
  signal.addEventListener('abort', () => view.clearTimeout(timer), { once: true })
  function schedule() {
    timer = view.setTimeout(() => {
      if (content.contains(document.activeElement) || document.hidden) schedule()
      else void load()
    }, 5000)
  }

  async function load() {
    view.clearTimeout(timer)
    if (refresh.disabled) return
    refresh.disabled = true
    try {
      const { tasks, issues } = await readTasks(signal)
      status.textContent = issues.length ? '部分任务暂时无法读取。' : tasks.length ? `共 ${tasks.length} 项任务` : '当前没有运行中、待处理或失败的任务。'
      content.replaceChildren()
      for (const key of ['running', 'waiting', 'failed'] as const) {
        const group = tasks.filter(task => task.status === key)
        if (!group.length) continue
        const section = document.createElement('section')
        const heading = document.createElement('h2')
        heading.textContent = `${taskLabels[key]}（${group.length}）`
        const list = document.createElement('ul')
        for (const task of group) {
          const item = document.createElement('li')
          const link = document.createElement('a')
          link.textContent = task.title
          link.href = task.href
          const context = document.createElement('span')
          context.textContent = `${kinds[task.kind]} · ${task.worldName}`
          item.append(link, context)
          list.append(item)
        }
        section.append(heading, list)
        content.append(section)
      }
      if (issues.length) {
        const list = document.createElement('ul')
        list.className = 'task-issues'
        for (const issue of issues) {
          const item = document.createElement('li')
          item.textContent = issue
          list.append(item)
        }
        content.append(list)
      }
      if (tasks.some(task => task.status === 'running')) schedule()
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : '暂时无法读取任务。'
    } finally { refresh.disabled = false }
  }
  refresh.addEventListener('click', () => void load(), { signal })
  status.textContent = '正在读取任务…'
  void load()
}
