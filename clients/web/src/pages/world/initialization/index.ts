import { cancelInitialization, createWorld, sendInitialization, watchInitialization } from '../../../api/initialization.js'
import type { InitializationState } from '../../../api/types.js'
import { deliveriesHref, worldHref } from '../../../app/routes.js'
import { appendSnapshot } from '../delivery-detail/index.js'

function message(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试。'
}

export function mountCreateWorld(page: HTMLElement, signal: AbortSignal): void {
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '创建世界'
  const form = document.createElement('form')
  form.className = 'world-form'
  const name = document.createElement('input')
  name.required = true
  name.maxLength = 120
  const nameLabel = document.createElement('label')
  nameLabel.textContent = '世界名称'
  nameLabel.append(name)
  const idea = document.createElement('textarea')
  idea.required = true
  idea.maxLength = 12000
  const ideaLabel = document.createElement('label')
  ideaLabel.textContent = '世界构想'
  ideaLabel.append(idea)
  const submit = document.createElement('button')
  submit.textContent = '创建工作区'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  form.append(nameLabel, ideaLabel, submit, status)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    submit.disabled = true
    status.textContent = '正在创建工作区…'
    try {
      const id = await createWorld(name.value, idea.value, signal)
      location.assign(`/?world=${encodeURIComponent(id)}`)
    } catch (error) {
      if (!signal.aborted) status.textContent = message(error)
    } finally {
      submit.disabled = false
    }
  }, { signal })
  page.replaceChildren(title, form)
}

export async function mountInitialization(page: HTMLElement, id: string, signal: AbortSignal): Promise<void> {
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '世界初始化'
  const world = document.createElement('p')
  const notice = document.createElement('p')
  notice.setAttribute('role', 'status')
  const content = document.createElement('div')
  const returnLink = document.createElement('a')
  returnLink.href = `/?world=${encodeURIComponent(id)}`
  returnLink.textContent = '在星图中查看'
  let busy = false
  page.replaceChildren(title, returnLink, world, notice, content)

  const run = async (action: object) => {
    if (busy) return
    busy = true
    notice.textContent = '正在提交操作…'
    try {
      await sendInitialization(id, action, signal)
      const result = await watchInitialization(id, signal, render)
      if (result.operation?.status === 'completed' && 'action' in action && action.action === 'prepare-delivery' && result.delivery) {
        location.assign(`${worldHref(id)}/delivery-review`)
      }
    } catch (error) {
      if (!signal.aborted) notice.textContent = message(error)
    } finally {
      busy = false
    }
  }
  const button = (label: string, action: object) => {
    const submit = document.createElement('button')
    submit.type = 'button'
    submit.textContent = label
    submit.addEventListener('click', () => void run(action))
    return submit
  }
  const checkbox = (group: HTMLElement, text: string) => {
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.required = true
    label.append(input, text)
    group.append(label)
  }
  const formFor = (label: string, getAction: () => object) => {
    const form = document.createElement('form')
    form.className = 'world-form'
    const submit = document.createElement('button')
    submit.textContent = label
    form.append(submit)
    form.addEventListener('submit', event => { event.preventDefault(); void run(getAction()) })
    return form
  }

  function render(state: InitializationState) {
    world.textContent = state.world.name
    const { operation, draft, candidate, review, delivery, confirmed } = state
    content.replaceChildren()
    if (operation) {
      const labels = { running: '操作正在运行', completed: '操作已完成', cancelled: '操作已取消', failed: '操作失败' }
      notice.textContent = labels[operation.status]
      const progress = document.createElement('details')
      progress.open = operation.status !== 'completed'
      const caption = document.createElement('summary')
      caption.textContent = '运行记录'
      const output = document.createElement('pre')
      output.className = 'resource-body'
      output.textContent = operation.messages.join('\n')
      progress.append(caption, output)
      if (operation.messages.length) content.append(progress)
      if (operation.status === 'running') {
        if (['generate', 'discuss', 'check'].includes(operation.action)) {
          const cancel = document.createElement('button')
          cancel.type = 'button'
          cancel.textContent = '取消本次运行'
          cancel.addEventListener('click', async () => {
            cancel.disabled = true
            try { await cancelInitialization(id, signal) }
            catch (error) { if (!signal.aborted) notice.textContent = message(error) }
          })
          content.append(cancel)
        }
        return
      }
    } else {
      notice.textContent = ''
    }
    if (!draft) {
      const intro = document.createElement('p')
      intro.textContent = '生成会把世界构想发送到本机配置的 DeepSeek 模型。'
      content.append(intro, button('生成或继续第一版', { action: 'generate' }))
      return
    }
    const plan = document.createElement('h2')
    plan.textContent = '第一版资料'
    content.append(plan)
    appendSnapshot(content, draft.artifacts)
    if (!confirmed) {
      const confirm = formFor('确认当前资料', () => ({ action: 'confirm-draft', confirm: true, version: draft.version }))
      checkbox(confirm, '我已核对总览和所列资料，知悉资料目录可能有遗漏。')
      content.append(confirm)
      return
    }
    if (!candidate) {
      const prompt = document.createElement('textarea')
      prompt.required = true
      prompt.maxLength = 12000
      const discuss = formFor('生成局部修改候选', () => ({ action: 'discuss', prompt: prompt.value }))
      const label = document.createElement('label')
      label.textContent = '局部修改请求 · 世界总览'
      label.append(prompt)
      discuss.prepend(label)
      content.append(discuss)
    } else {
      const heading = document.createElement('h2')
      heading.textContent = '局部修改候选'
      content.append(heading)
      appendSnapshot(content, [{ title: candidate.summary, content: candidate.content }])
      content.append(button(review ? '重新检查影响' : '检查影响', { action: 'check' }))
    }
    if (review) {
      const heading = document.createElement('h2')
      heading.textContent = '发布审阅'
      content.append(heading)
      for (const { difference } of review.changes) {
        const list = document.createElement('pre')
        list.className = 'resource-body review-diff'
        list.textContent = [`从第 ${difference.startLine} 行开始`, ...difference.removed.map(line => '- ' + line),
          ...difference.added.map(line => '+ ' + line)].join('\n')
        content.append(list)
      }
      const uncovered = review.scopes.filter(scope => scope.status === 'uncovered')
      const publish = formFor('确认并发布候选', () => ({ action: 'publish', confirm: true, id: review.id, version: review.version,
        acknowledged: uncovered.map(({ reportId, name }) => ({ reportId, scope: name })) }))
      for (const scope of review.scopes) {
        if (scope.status === 'uncovered') checkbox(publish, `知悉未覆盖范围：${scope.name} · ${scope.reason}`)
        else {
          const scopeText = document.createElement('p')
          scopeText.textContent = `${scope.name} · ${scope.reason}`
          publish.append(scopeText)
        }
      }
      checkbox(publish, '我已阅读变更，同意发布此候选。')
      content.append(publish)
    }
    const actions = document.createElement('div')
    actions.className = 'overview-actions'
    if (delivery) {
      const reviewLink = document.createElement('a')
      reviewLink.href = `${worldHref(id)}/delivery-review`
      reviewLink.textContent = '继续交付审阅'
      actions.append(reviewLink)
    }
    actions.append(button(delivery ? '重新准备交付审阅' : '准备交付审阅', { action: 'prepare-delivery' }))
    const history = document.createElement('a')
    history.href = deliveriesHref(id)
    history.textContent = '交付记录'
    actions.append(history)
    content.append(actions)
  }
  await watchInitialization(id, signal, render)
}
