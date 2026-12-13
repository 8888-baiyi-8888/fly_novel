import { changeModelProvider, listModelProviders } from '../../../api/model-credentials.js'
import type { ModelProvider } from '../../../api/model-credentials.js'

const labels: Record<string, string> = { deepseek: 'DeepSeek', qwen: 'Qwen' }
const statuses: Record<ModelProvider['status'], string> = {
  new: '未添加供应商配置', missing: '尚未保存 API Key', configured: 'API Key 已配置', invalid: '本机配置或凭据需要核查',
}

export async function mountModelCredentials(section: HTMLElement, signal: AbortSignal): Promise<void> {
  const document = section.ownerDocument
  const title = document.createElement('h2')
  title.textContent = '模型凭据'
  const feedback = document.createElement('p')
  feedback.setAttribute('role', 'status')
  section.replaceChildren(title, feedback)
  feedback.textContent = '正在读取模型供应商…'

  const form = document.createElement('form')
  form.className = 'world-form provider-form'
  form.autocomplete = 'off'
  function labeled(label: string, control: HTMLElement) {
    const field = document.createElement('label')
    field.textContent = label
    field.append(control)
    return field
  }
  function input(type: string) {
    const control = document.createElement('input')
    control.type = type
    control.required = true
    control.spellcheck = false
    return control
  }
  const providers = document.createElement('select')
  const status = document.createElement('p')
  status.className = 'provider-status'
  status.setAttribute('role', 'status')
  const header = document.createElement('div')
  header.className = 'provider-header'
  header.append(labeled('供应商', providers), status)
  const setup = document.createElement('fieldset')
  setup.className = 'provider-connection'
  const baseURL = input('url')
  baseURL.placeholder = 'https://'
  const model = input('text')
  const reference = input('text')
  const endpoint = labeled('接口地址', baseURL)
  endpoint.className = 'provider-endpoint'
  setup.append(endpoint, labeled('模型名称', model), labeled('凭据引用', reference))
  const key = input('password')
  key.autocomplete = 'new-password'
  key.maxLength = 4096
  const save = document.createElement('button')
  save.type = 'submit'
  function actionButton(label: string) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    return button
  }
  const remove = actionButton('删除供应商')
  remove.className = 'provider-remove'
  const cancel = actionButton('取消')
  const confirm = actionButton('确认删除')
  confirm.className = 'provider-confirm'
  const confirmation = document.createElement('p')
  confirmation.className = 'provider-confirmation'
  confirmation.setAttribute('role', 'status')
  const keyLabel = labeled('API Key', key)
  const actions = document.createElement('div')
  actions.className = 'provider-actions'
  actions.append(save, remove, cancel, confirm)
  form.append(header, setup, keyLabel, confirmation, actions)

  let items: ModelProvider[]
  try { items = await listModelProviders(signal) }
  catch (error) {
    if (!signal.aborted) feedback.textContent = error instanceof Error ? error.message : '无法读取模型供应商。'
    return
  }
  if (signal.aborted) return
  if (!items.length) { feedback.textContent = '当前没有已接入的模型供应商。'; return }
  for (const { provider } of items) {
    const option = document.createElement('option')
    option.value = provider
    option.textContent = Object.hasOwn(labels, provider) ? labels[provider] : provider
    providers.append(option)
  }
  function show(item: ModelProvider) {
    status.textContent = statuses[item.status]
    status.dataset.state = item.status
    key.required = item.status === 'new'
    keyLabel.firstChild!.textContent = key.required ? 'API Key' : '新 API Key（留空保留现有 Key）'
    save.textContent = item.status === 'new' ? '添加供应商并保存' : '保存修改'
    remove.hidden = item.status === 'new'
    save.hidden = false
    confirmation.hidden = confirm.hidden = cancel.hidden = true
    setup.disabled = false
    save.disabled = key.disabled = false
  }
  function select() {
    const current = items.find(item => item.provider === providers.value)
    if (!current) return
    key.value = ''
    feedback.textContent = ''
    const defaults = current.status === 'new' && current.provider === 'deepseek'
    baseURL.value = current.connection?.baseURL ?? (defaults ? 'https://api.deepseek.com' : '')
    model.value = current.connection?.model ?? (defaults ? 'deepseek-chat' : '')
    reference.value = current.connection?.credentialRef ?? (current.provider.toUpperCase().replace(/[^A-Z0-9_]/g, '_') + '_API_KEY')
    show(current)
  }
  providers.addEventListener('change', select, { signal })
  remove.addEventListener('click', () => {
    const label = providers.selectedOptions[0]?.textContent ?? providers.value
    confirmation.textContent = '删除 ' + label + ' 的本机配置？该供应商独占的凭据也会一并删除。'
    confirmation.hidden = confirm.hidden = cancel.hidden = false
    remove.hidden = true
    save.hidden = true
    setup.disabled = key.disabled = save.disabled = true
    confirm.focus()
  }, { signal })
  cancel.addEventListener('click', () => {
    const item = items.find(entry => entry.provider === providers.value)
    if (item) show(item)
    remove.focus()
  }, { signal })

  async function submit(item: ModelProvider, edit: Parameters<typeof changeModelProvider>[1]) {
    providers.disabled = setup.disabled = key.disabled = save.disabled = remove.disabled = confirm.disabled = cancel.disabled = true
    feedback.textContent = edit.action === 'delete' ? '正在删除…' : '正在保存…'
    try {
      const updated = await changeModelProvider(item.provider, edit, signal)
      items = items.map(entry => entry === item ? updated : entry)
      select()
      feedback.textContent = edit.action === 'delete' ? '供应商配置已删除。' : '模型配置已保存。'
    } catch (error) {
      if (!signal.aborted) feedback.textContent = error instanceof Error ? error.message : '无法更新模型配置。'
      show(item)
    } finally { providers.disabled = remove.disabled = confirm.disabled = cancel.disabled = false }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const item = items.find(item => item.provider === providers.value)
    if (save.disabled || !item) return
    const connection = { baseURL: baseURL.value, model: model.value, credentialRef: reference.value }
    await submit(item, { action: item.status === 'new' ? 'add' : 'edit', connection, apiKey: key.value.trim() || undefined })
  }, { signal })
  confirm.addEventListener('click', async () => {
    const item = items.find(entry => entry.provider === providers.value)
    if (item && !confirm.disabled && !confirm.hidden) await submit(item, { action: 'delete' })
  }, { signal })
  select()
  section.replaceChildren(title, form, feedback)
}
