import { batchAction, prepareBatch, readBatchHistory } from '../../../api/novel-batches.js'
import type { NovelDetail } from '../../../api/types.js'
import { batchesHref } from '../../../app/routes.js'

export async function mountWriting(page: HTMLElement, detail: NovelDetail, signal: AbortSignal): Promise<void> {
  const document = page.ownerDocument
  const view = document.defaultView!
  const { worldId, id } = detail
  const heading = document.createElement('h1')
  heading.textContent = '章节创作'
  const history = document.createElement('a')
  history.href = batchesHref(worldId, id)
  history.textContent = '查看批次记录'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  page.replaceChildren(heading, history, status)
  if (!detail.writable || detail.novel.status !== 'existing') {
    status.textContent = detail.writable ? '请先完成小说创建。' : '当前小说以只读方式登记，可查看已有批次。'
    return
  }
  const form = document.createElement('form')
  form.className = 'world-form'
  const label = document.createElement('label')
  label.textContent = '本次创作章数'
  const count = document.createElement('input')
  count.type = 'number'
  count.required = true
  count.min = '1'
  count.step = '1'
  count.value = '1'
  label.append(count)
  const submit = document.createElement('button')
  submit.textContent = '准备主角和风格'
  submit.disabled = count.disabled = true
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = '取消准备'
  cancel.hidden = true
  const latest = document.createElement('a')
  latest.hidden = true
  latest.textContent = '查看已准备的批次'
  form.append(label, submit, cancel)
  page.append(form, latest)
  let timer: number | undefined
  let latestBatchId: string | undefined
  let request: { previousBatchId: string | undefined } | undefined
  signal.addEventListener('abort', () => view.clearTimeout(timer), { once: true })

  async function refresh() {
    view.clearTimeout(timer)
    const { preparation } = await readBatchHistory(worldId, id, signal)
    const waitingForRequest = request !== undefined && preparation?.status === 'completed' &&
      preparation.batchId === request.previousBatchId
    const running = preparation?.status === 'running' || waitingForRequest
    submit.disabled = count.disabled = running
    cancel.hidden = !running
    latestBatchId = preparation?.batchId
    latest.hidden = !latestBatchId || waitingForRequest
    if (latestBatchId && !waitingForRequest) {
      latest.href = batchesHref(worldId, id, latestBatchId)
      status.textContent = '候选已保存，可以进入批次确认。'
      if (request) view.location.assign(latest.href)
    } else {
      status.textContent = running ? '正在生成风格候选。候选齐备后开始计时。' : preparation?.reason ?? ''
    }
    if (running) timer = view.setTimeout(() => void update(), 1000)
    else request = undefined
  }
  async function update() {
    try { await refresh() }
    catch (error) {
      if (!signal.aborted) {
        submit.disabled = count.disabled = false
        status.textContent = error instanceof Error ? error.message : '无法读取候选准备状态。'
      }
    }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = count.disabled = true
    status.textContent = '正在提交候选准备请求…'
    try {
      const previousBatchId = latestBatchId
      await prepareBatch(worldId, id, count.valueAsNumber, signal)
      request = { previousBatchId }
      await update()
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : '候选准备失败。'
      submit.disabled = count.disabled = false
    }
  }, { signal })
  cancel.addEventListener('click', async () => {
    cancel.disabled = true
    try { await batchAction(worldId, id, undefined, { action: 'cancel' }, signal); await update() }
    catch (error) { if (!signal.aborted) status.textContent = error instanceof Error ? error.message : '取消准备失败。' }
    finally { cancel.disabled = false }
  }, { signal })
  await refresh()
}
