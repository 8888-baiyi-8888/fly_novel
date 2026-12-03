import { batchAction, batchStatus, readBatch } from '../../../api/novel-batches.js'
import type { NovelBatchDetail, NovelDetail } from '../../../api/types.js'
import { batchesHref, chaptersHref } from '../../../app/routes.js'

export async function mountBatchDetail(page: HTMLElement, novel: NovelDetail, batchId: string, signal: AbortSignal): Promise<void> {
  const document = page.ownerDocument
  const view = document.defaultView!
  const { worldId, id } = novel
  const heading = document.createElement('h1')
  heading.textContent = '创作批次详情'
  const history = document.createElement('a')
  history.href = batchesHref(worldId, id)
  history.textContent = '返回批次记录'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  const feedback = document.createElement('p')
  feedback.setAttribute('role', 'status')
  const content = document.createElement('div')
  page.replaceChildren(heading, history, status, feedback, content)
  let sending = false
  let poll: number | undefined
  let clock: number | undefined
  signal.addEventListener('abort', () => { view.clearTimeout(poll); view.clearInterval(clock) }, { once: true })

  const button = (label: string, action: object) => {
    const element = document.createElement('button')
    element.type = 'button'
    element.textContent = label
    element.addEventListener('click', () => void execute(action))
    return element
  }

  function render({ batch, writable, serverTime }: NovelBatchDetail) {
    view.clearInterval(clock)
    content.replaceChildren()
    const running = batch.status === 'running'
    const complete = batch.status === 'completed'
    status.textContent = `${batchStatus(batch.status)} · 已保存 ${batch.completedChapters.length} / ${batch.chapterCount} 章`
    if (batch.reason) {
      const reason = document.createElement('p')
      reason.className = 'batch-reason'
      reason.textContent = batch.reason
      content.append(reason)
    }
    const options = document.createElement('div')
    options.className = 'batch-options'
    const protagonistChoice = batch.choices.protagonistIds
    const styleChoice = batch.choices.style
    const missing = !protagonistChoice || styleChoice === undefined
    const onThisPageAt = view.performance.now()
    const remaining = () => Math.max(0, batch.deadline - serverTime - (view.performance.now() - onThisPageAt))
    const deadline = document.createElement('p')
    const time = document.createElement('time')
    time.dateTime = new Date(batch.deadline).toISOString()
    time.textContent = new Date(batch.deadline).toLocaleString('zh-CN')
    const countdown = document.createElement('span')
    deadline.append('确认截止时间 ', time, countdown)
    content.append(deadline, options)
    const selectors: HTMLFieldSetElement[] = []

    function choiceForm(kind: 'protagonists' | 'style', label: string, values: { id: string; title: string }[], selected?: string[]) {
      const form = document.createElement('form')
      form.className = 'world-form'
      const group = document.createElement('fieldset')
      const legend = document.createElement('legend')
      legend.textContent = label
      group.append(legend)
      for (const [index, value] of values.entries()) {
        const option = document.createElement('label')
        const input = document.createElement('input')
        input.type = kind === 'protagonists' ? 'checkbox' : 'radio'
        input.name = kind
        input.value = value.id
        input.checked = selected?.includes(value.id) ?? false
        option.append(input, value.title, index === 0 ? '（到期默认）' : '')
        group.append(option)
      }
      if (selected) {
        const confirmation = document.createElement('p')
        confirmation.textContent = `已确认：${values.filter(value => selected.includes(value.id)).map(value => value.title).join('、')}`
        form.append(confirmation)
        group.disabled = true
      } else {
        const submit = document.createElement('button')
        submit.textContent = kind === 'protagonists' ? '确认主角' : '确认风格'
        group.append(submit)
        selectors.push(group)
      }
      form.prepend(group)
      form.addEventListener('submit', event => {
        event.preventDefault()
        const values = new FormData(form).getAll(kind).map(String)
        if (!values.length) {
          feedback.textContent = kind === 'protagonists' ? '请勾选至少一位主角。' : '请选择一种风格。'
          return
        }
        void execute(kind === 'protagonists' ? { action: 'confirm', protagonistIds: values } : { action: 'confirm', style: values[0] })
      })
      options.append(form)
    }
    choiceForm('protagonists', '主角（可多选）', batch.protagonists.map(item => ({ id: item.id, title: item.name })), protagonistChoice)
    choiceForm('style', '风格（单选）', batch.styles.map(item => ({ id: item, title: item })), styleChoice === undefined ? undefined : [styleChoice])

    const actions = document.createElement('div')
    actions.className = 'overview-actions batch-actions'
    const advance = button('开始创作', { action: 'advance' })
    if (writable && !complete) actions.append(running ? button('停止本次创作', { action: 'cancel' }) : advance)
    content.append(actions)
    function tick() {
      const milliseconds = remaining()
      const seconds = Math.ceil(milliseconds / 1000)
      const expired = seconds === 0
      countdown.textContent = missing ? expired ? ' · 已到期' : ` · 剩余 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : ''
      for (const selector of selectors) selector.disabled = !writable || running || complete || expired
      advance.disabled = missing && !expired
      advance.textContent = missing && expired ? '按默认补齐并创作' :
        batch.completedChapters.length || batch.status === 'failed' || batch.status === 'cancelled' ? '继续创作' : '开始创作'
      if (expired) view.clearInterval(clock)
    }
    tick()
    if (writable && !complete && !running && missing && remaining() > 0) clock = view.setInterval(tick, 250)

    const savedHeading = document.createElement('h2')
    savedHeading.textContent = '已保存章节'
    const saved = document.createElement('ol')
    saved.className = 'novel-directory'
    for (const chapter of batch.completedChapters) {
      const row = document.createElement('li')
      const link = document.createElement('a')
      link.href = chaptersHref(worldId, id, chapter.id)
      link.textContent = chapter.title
      const report = document.createElement('a')
      report.href = chaptersHref(worldId, id, chapter.id, true)
      report.textContent = '评估报告'
      row.append(link, report)
      saved.append(row)
    }
    content.append(savedHeading)
    if (!saved.children.length) {
      const empty = document.createElement('p')
      empty.textContent = '尚未保存章节。'
      content.append(empty)
    } else content.append(saved)
  }

  async function refresh() {
    view.clearTimeout(poll)
    const detail = await readBatch(worldId, id, batchId, signal)
    render(detail)
    if (detail.batch.status === 'running') poll = view.setTimeout(() => {
      void refresh().catch(error => {
        if (!signal.aborted) feedback.textContent = error instanceof Error ? error.message : '暂时无法读取创作进度。'
      })
    }, 1000)
  }

  async function execute(action: object) {
    if (sending) return
    sending = true
    feedback.textContent = '正在提交操作…'
    try {
      await batchAction(worldId, id, batchId, action, signal)
      await refresh()
      feedback.textContent = ''
    } catch (error) {
      if (!signal.aborted) feedback.textContent = error instanceof Error ? error.message : '批次操作失败。'
    } finally { sending = false }
  }

  await refresh()
}
