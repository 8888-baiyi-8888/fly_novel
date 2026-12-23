import type { WebNovels } from './novel/novels/index.js'
import type { WebStoryRuns } from './story/story-runs/index.js'
import type { WorldBinding } from './world/types.js'
import type { WebWorldInitialization } from './world/world-initialization.js'
import { listWorlds } from './world/world-list.js'

type TaskTarget =
  | { type: 'initialization' | 'delivery' }
  | { type: 'story'; runId: string }
  | { type: 'novel' | 'writing'; novelId: string }
  | { type: 'batch'; novelId: string; batchId: string }
  | { type: 'evaluation'; novelId: string; chapterId: string }

export interface WorkspaceTask {
  kind: 'world' | 'story' | 'novel'
  status: 'running' | 'waiting' | 'failed'
  worldName: string
  title: string
  worldId: string
  target: TaskTarget
}

/** 返回任务状态和业务定位信息。一个来源失败时保留其他来源的结果。 */
export async function listWorkspaceTasks(bindings: readonly WorldBinding[], initialization: WebWorldInitialization,
  storyRuns: WebStoryRuns, novels: WebNovels) {
  const [managed, external] = await Promise.all([initialization.storage.summaries(), listWorlds(bindings)])
  const worlds = new Map([...external.worlds, ...managed.worlds].map(world => [world.id, world]))
  const tasks: WorkspaceTask[] = []
  const issues = [...managed.issues, ...external.issues].map(issue => issue.reason)
  async function collect(source: string, kind: string, read: () => Promise<void>) {
    try { await read() }
    catch (error) {
      console.error('Web 任务索引读取失败', source, kind, error instanceof Error ? error.name : typeof error)
      issues.push(`${source}的${kind}任务暂时无法读取。`)
    }
  }
  await Promise.all([...worlds.values()].map(async world => {
    const add = (kind: WorkspaceTask['kind'], status: WorkspaceTask['status'], title: string, target: TaskTarget) =>
      tasks.push({ kind, status, worldId: world.id, worldName: world.name, title, target })
    await Promise.all([
      !world.managed ? undefined : collect(world.name, '世界初始化', async () => {
        const entry = await initialization.storage.get(world.id)
        if (!entry) return
        const state = await initialization.state(entry)
        const { operation } = state
        if (operation?.status === 'running' || operation?.status === 'failed') add('world', operation.status, '世界初始化', { type: 'initialization' })
        if ('draft' in state && operation?.status !== 'running') {
          if (operation?.status !== 'failed') {
            if (state.draft && !state.confirmed) add('world', 'waiting', '确认世界第一版', { type: 'initialization' })
            else if (state.candidate) add('world', 'waiting', state.review ? '审阅世界修改' : '检查世界修改', { type: 'initialization' })
          }
          if (state.delivery) add('world', 'waiting', '确认世界交付', { type: 'delivery' })
        }
      }),
      collect(world.name, '故事演绎', async () => {
        for (const run of await storyRuns.list(world.id)) {
          const status = run.operation?.status === 'running' || run.operation?.status === 'failed' ? run.operation.status :
            run.status === 'awaiting-review' ? 'waiting' : undefined
          if (status) add('story', status, run.name, { type: 'story', runId: run.id })
        }
      }),
      collect(world.name, '小说', async () => {
        for (const state of await novels.taskStates(world.id)) {
          const { item, creation, history, reviews } = state
          if (creation === 'running' || creation === 'failed') add('novel', creation, '创建小说', { type: 'novel', novelId: item.id })
          if (item.status === 'unavailable' || state.unavailable) issues.push(`${world.name}的小说 ${item.title ?? item.id} 任务暂时无法读取。`)
          const name = item.title ?? '小说'
          const preparation = history?.preparation
          if (preparation?.status === 'running' || preparation?.status === 'failed') {
            add('novel', preparation.status, `${name} · 准备创作候选`, { type: 'writing', novelId: item.id })
          }
          for (const batch of history?.batches ?? []) {
            const status = batch.status === 'running' || batch.status === 'failed' ? batch.status :
              history?.writable && (batch.status === 'awaiting-confirmation' || batch.status === 'ready') ? 'waiting' : undefined
            if (status) {
              const label = batch.status === 'awaiting-confirmation' && batch.deadline > Date.now() ? '确认创作候选' : '章节创作'
              add('novel', status, `${name} · ${label}（${batch.completedChapters.length}/${batch.chapterCount} 章）`, { type: 'batch', novelId: item.id, batchId: batch.id })
            }
          }
          for (const review of reviews ?? []) {
            if (review.status === 'running' || review.status === 'failed') {
              add('novel', review.status, `${name} · 章节评估`, { type: 'evaluation', novelId: item.id, chapterId: review.id })
            }
          }
        }
      }),
    ])
  }))
  return { tasks, issues }
}
