import { inspectStorage, readStorage } from '../../../api/storage.js'
import type { StorageCheck, StorageInfo } from '../../../api/storage.js'
import { mountModelCredentials } from './model-credentials.js'

export async function mountSettings(page: HTMLElement, signal: AbortSignal): Promise<void> {
  const document = page.ownerDocument
  const heading = document.createElement('h1')
  heading.textContent = '设置'
  const storage = document.createElement('section')
  const storageTitle = document.createElement('h2')
  storageTitle.textContent = '数据存储'
  const models = document.createElement('section')
  models.className = 'model-credential-settings'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  const current = document.createElement('dl')
  current.className = 'novel-bindings'
  const actions = document.createElement('div')
  storage.append(storageTitle, status, current, actions)
  page.replaceChildren(heading, storage, models)

  function button(label: string, type: 'button' | 'submit' = 'button') {
    const element = document.createElement('button')
    element.type = type
    element.textContent = label
    return element
  }

  function report(error: unknown, fallback: string) {
    if (!signal.aborted) status.textContent = error instanceof Error ? error.message : fallback
  }

  function show(info: StorageInfo, message = '') {
    status.textContent = message
    current.replaceChildren()
    actions.replaceChildren()
    if (!info.editable) {
      status.textContent = '本次启动使用了指定的目录。移除目录启动参数后，可在这里更改数据根目录。'
      return
    }
    const label = document.createElement('dt')
    label.textContent = '当前数据根目录'
    const value = document.createElement('dd')
    const path = document.createElement('code')
    path.textContent = info.root
    value.append(path)
    current.append(label, value)
    const edit = button('更改路径')
    actions.append(edit)
    edit.addEventListener('click', () => editLocation(info), { once: true })
  }

  function editLocation(info: Extract<StorageInfo, { editable: true }>) {
    const form = document.createElement('form')
    form.className = 'world-form'
    const label = document.createElement('label')
    label.textContent = '目标目录的完整路径'
    const input = document.createElement('input')
    input.value = info.root
    input.required = true
    input.autocomplete = 'off'
    input.spellcheck = false
    label.append(input)
    const inspect = button('检查目录', 'submit')
    const cancel = button('取消')
    const useDefault = button('填入系统默认位置')
    const group = document.createElement('div')
    group.className = 'overview-actions'
    group.append(inspect)
    if (info.defaultTarget !== null) group.append(useDefault)
    group.append(cancel)
    const preview = document.createElement('p')
    preview.hidden = true
    const confirm = button('确认切换')
    confirm.hidden = true
    form.append(label, group, preview, confirm)
    actions.replaceChildren(form)
    status.textContent = ''
    input.focus()
    input.select()

    let check: StorageCheck | undefined
    function reset() { check = undefined; confirm.hidden = preview.hidden = true; status.textContent = '' }
    function lock(busy: boolean) {
      input.readOnly = busy
      for (const control of [inspect, cancel, useDefault, confirm]) control.disabled = busy
    }
    input.addEventListener('input', reset)
    useDefault.addEventListener('click', () => {
      if (info.defaultTarget === null) return
      input.value = info.defaultTarget
      reset()
      input.focus()
    })
    cancel.addEventListener('click', () => { show(info); actions.querySelector('button')?.focus() })
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (inspect.disabled) return
      reset()
      lock(true)
      try {
        check = await inspectStorage(input.value, signal)
        preview.hidden = false
        if (check.action === 'current') {
          preview.textContent = '当前已使用这个目录。'
          return
        }
        preview.textContent = check.action === 'move'
          ? `将受管数据复制到 ${check.path}，校验后切换，原目录保留。`
          : `打开 ${check.path} 中的已有数据。当前项目继续保存在原目录。`
        confirm.textContent = check.action === 'move' ? '确认迁移并切换' : '确认打开已有目录'
        confirm.hidden = false
      } catch (error) { report(error, '无法检查目录。') }
      finally { lock(false) }
    })
    confirm.addEventListener('click', async () => {
      if (!check || check.action === 'current' || confirm.disabled) return
      lock(true)
      status.textContent = check.action === 'move' ? '正在复制和校验数据…' : '正在打开数据目录…'
      try {
        show(await readStorage(signal, { action: check.action, path: check.path }), '数据目录已切换。')
        actions.querySelector('button')?.focus()
      } catch (error) { report(error, '无法切换数据目录。') }
      finally { lock(false) }
    })
  }

  async function load() {
    status.textContent = '正在读取数据目录…'
    actions.replaceChildren()
    try { show(await readStorage(signal)) }
    catch (error) {
      if (signal.aborted) return
      report(error, '无法读取设置。')
      const retry = button('重试')
      retry.addEventListener('click', () => void load(), { once: true })
      actions.append(retry)
    }
  }
  await Promise.all([load(), mountModelCredentials(models, signal)])
}
