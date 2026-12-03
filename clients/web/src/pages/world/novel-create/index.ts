import { createNovel, listNovelSources } from '../../../api/novels.js'
import { novelsHref, storyRunsHref } from '../../../app/routes.js'

export async function mountNovelCreation(page: HTMLElement, worldId: string, query: URLSearchParams, signal: AbortSignal) {
  const sources = await listNovelSources(worldId, signal)
  const document = page.ownerDocument
  const title = document.createElement('h1')
  title.textContent = '创建小说'
  const back = document.createElement('a')
  back.href = novelsHref(worldId)
  back.textContent = '返回小说管理'
  page.replaceChildren(title, back)
  if (!sources.length) {
    const status = document.createElement('p')
    status.textContent = '暂无可绑定的正式结算素材。请先完成一项故事演绎。'
    const stories = document.createElement('a')
    stories.href = storyRunsHref(worldId)
    stories.textContent = '查看故事演绎'
    page.append(status, stories)
    return
  }
  const form = document.createElement('form')
  form.className = 'world-form'
  const label = document.createElement('label')
  label.textContent = '选择交付和所属演绎'
  const select = document.createElement('select')
  select.required = true
  for (const [index, source] of sources.entries()) {
    const option = document.createElement('option')
    option.value = String(index)
    option.textContent = `${source.storyName ?? '故事演绎'} · ${source.materialCount ?? 0} 项结算 · ${source.deliveryId}`
    select.append(option)
  }
  const wantedStory = query.get('story')
  const wantedDelivery = query.get('delivery')
  const preselected = sources.findIndex(source => source.storyRunId === wantedStory && (!wantedDelivery || source.deliveryId === wantedDelivery))
  if (wantedStory || wantedDelivery) select.selectedIndex = preselected
  label.append(select)
  const accepted = document.createElement('input')
  accepted.type = 'checkbox'
  accepted.required = true
  const acceptLabel = document.createElement('label')
  acceptLabel.append(accepted, '确认绑定选定的交付和正式结算素材。')
  select.addEventListener('change', () => { accepted.checked = false }, { signal })
  const hint = document.createElement('p')
  hint.textContent = '书名和简介由配置的 DeepSeek 模型根据选定素材生成。'
  const submit = document.createElement('button')
  submit.textContent = '确认绑定并创建'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  if ((wantedStory || wantedDelivery) && preselected < 0) status.textContent = '原选素材暂不可用，请重新选择。'
  form.append(label, hint, acceptLabel, submit, status)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const source = sources[select.selectedIndex]
    if (!source) return
    submit.disabled = true
    status.textContent = '正在绑定素材…'
    try {
      const id = await createNovel(worldId, source, signal)
      location.assign(novelsHref(worldId, id))
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : '小说创建失败。'
    } finally { submit.disabled = false }
  }, { signal })
  page.append(form)
}
