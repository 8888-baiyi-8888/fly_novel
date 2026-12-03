import { listDeliveries } from '../../../api/initialization.js'
import { createStoryRun } from '../../../api/story-runs.js'
import { deliveriesHref, storyRunsHref } from '../../../app/routes.js'

export async function mountStoryRunCreate(page: HTMLElement, worldId: string, preselected: string | null, signal: AbortSignal): Promise<void> {
  const deliveries = await listDeliveries(worldId, signal)
  const document = page.ownerDocument
  const heading = document.createElement('h1')
  heading.textContent = '新建故事演绎'
  const back = document.createElement('a')
  back.href = storyRunsHref(worldId)
  back.textContent = '返回演绎列表'
  page.replaceChildren(heading, back)
  if (!deliveries.length) {
    const info = document.createElement('p')
    info.textContent = '当前世界还没有可用交付，请先完成一次世界交付。'
    const link = document.createElement('a')
    link.href = deliveriesHref(worldId)
    link.textContent = '查看交付记录'
    page.append(info, link)
    return
  }
  const form = document.createElement('form')
  form.className = 'world-form'
  const field = (text: string, control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => {
    const label = document.createElement('label')
    label.textContent = text
    label.append(control)
    form.append(label)
  }
  const name = document.createElement('input')
  name.required = true
  name.maxLength = 120
  field('演绎名称', name)
  const source = document.createElement('select')
  source.required = true
  for (const delivery of deliveries) {
    const option = document.createElement('option')
    option.value = delivery.id
    option.textContent = `${new Date(delivery.createdAt).toLocaleString('zh-CN')} · ${delivery.id}`
    source.append(option)
  }
  const missingDelivery = !!preselected && !deliveries.some(delivery => delivery.id === preselected)
  if (missingDelivery) source.selectedIndex = -1
  else if (preselected) source.value = preselected
  field('世界交付版本', source)
  const task = document.createElement('textarea')
  task.required = true
  task.maxLength = 12000
  field('演绎任务', task)
  const facts = document.createElement('textarea')
  facts.maxLength = 12000
  field('补充已知事实（每行一项）', facts)
  const directions = document.createElement('textarea')
  directions.maxLength = 12000
  field('发展方向（每行一项）', directions)
  const hint = document.createElement('p')
  hint.textContent = '规划使用所选交付的资料和本机 DeepSeek 模型。创建后可在演绎详情查看进度。'
  const submit = document.createElement('button')
  submit.textContent = '保存并开始规划'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  if (missingDelivery) status.textContent = '原选交付已不可用，请重新选择版本。'
  form.append(hint, submit, status)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    submit.disabled = true
    status.textContent = '正在绑定交付…'
    const lines = (text: string) => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    try {
      const id = await createStoryRun(worldId, { name: name.value, deliveryId: source.value, task: task.value,
        facts: lines(facts.value), directions: lines(directions.value) }, signal)
      location.assign(storyRunsHref(worldId, id))
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : '无法创建演绎。'
    } finally { submit.disabled = false }
  }, { signal })
  page.append(form)
}
