import { sendInitialization, watchInitialization } from '../../../api/initialization.js'
import { deliveriesHref, initializationHref } from '../../../app/routes.js'
import { appendSnapshot } from '../delivery-detail/index.js'

export async function mountDeliveryReview(page: HTMLElement, id: string, signal: AbortSignal) {
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '交付审阅'
  const back = document.createElement('a')
  back.href = initializationHref(id)
  back.textContent = '返回初始化'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  page.replaceChildren(title, back, status)
  const state = await watchInitialization(id, signal, item => {
    status.textContent = item.operation?.status === 'running' ? '正在处理交付…' : ''
  })
  const review = state.delivery
  if (!review) {
    status.textContent = '没有待确认的交付审阅。'
    const history = document.createElement('a')
    history.href = deliveriesHref(id)
    history.textContent = '查看交付记录'
    page.append(history)
    return
  }
  const scope = document.createElement('h2')
  scope.textContent = `交付范围 · ${review.artifacts.length} 份资料`
  page.append(scope)
  appendSnapshot(page, review.artifacts)
  const form = document.createElement('form')
  form.className = 'world-form'
  const check = (text: string) => {
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.required = true
    label.append(input, text)
    form.append(label)
  }
  for (const candidate of review.deferred) check(`暂留候选：${candidate.summary}`)
  for (const item of review.uncovered) check(`知悉未覆盖范围：${item}`)
  check('我确认以上交付范围并生成不可变快照。')
  const submit = document.createElement('button')
  submit.textContent = '确认交付'
  form.append(submit)
  const result = document.createElement('p')
  result.setAttribute('role', 'status')
  form.append(result)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    submit.disabled = true
    result.textContent = '正在保存交付…'
    try {
      await sendInitialization(id, { action: 'complete-delivery', id: review.id, version: review.version, confirm: true,
        deferred: review.deferred.map(item => item.id), acknowledged: review.uncovered }, signal)
      const finished = await watchInitialization(id, signal, () => {})
      if (finished.operation?.status === 'completed') location.assign(deliveriesHref(id))
      else result.textContent = finished.operation?.messages.at(-1) ?? '交付未完成，请返回初始化核查。'
    } catch (error) {
      if (!signal.aborted) result.textContent = error instanceof Error ? error.message : '交付未完成。'
    } finally {
      submit.disabled = false
    }
  }, { signal })
  page.append(form)
}
