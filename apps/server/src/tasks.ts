import type { PlatformTask, TaskOverview } from '@fly-novel/contracts'
import { listWorkspaceTasks, type WorkspaceTask } from '@fly-novel/workbench'

function link({ worldId, target }: WorkspaceTask): string {
  const base = '/worlds/' + encodeURIComponent(worldId)
  switch (target.type) {
    case 'initialization': return base + '/initialization'
    case 'delivery': return base + '/delivery-review'
    case 'story': return base + '/story-runs/' + encodeURIComponent(target.runId)
    case 'novel': return base + '/novels/' + encodeURIComponent(target.novelId)
    case 'writing': return base + '/novels/' + encodeURIComponent(target.novelId) + '/writing'
    case 'batch': return base + '/novels/' + encodeURIComponent(target.novelId) + '/batches/' + target.batchId
    case 'evaluation': return base + '/novels/' + encodeURIComponent(target.novelId) + '/chapters/' + target.chapterId + '/evaluation'
  }
}

function workbenchLink({ worldId, target }: WorkspaceTask, scope: string) {
  const query = new URLSearchParams({ world: worldId, scope, page: target.type })
  if ('runId' in target) query.set('id', target.runId)
  if ('novelId' in target) query.set('id', target.novelId)
  if ('batchId' in target) query.set('item', target.batchId)
  if ('chapterId' in target) query.set('item', target.chapterId)
  return '/workbench?' + query
}

export function projectTasks(items: readonly WorkspaceTask[], scope?: string): PlatformTask[] {
  return items.map(item => ({
    kind: item.kind, status: item.status, worldName: item.worldName, title: item.title, href: scope ? workbenchLink(item, scope) : link(item),
  })).sort((a, b) => a.worldName.localeCompare(b.worldName, 'zh-CN') || a.href.localeCompare(b.href))
}

export async function listWebTasks(...args: [...Parameters<typeof listWorkspaceTasks>, scope?: string]): Promise<TaskOverview> {
  const { tasks, issues } = await listWorkspaceTasks(args[0], args[1], args[2], args[3])
  return { tasks: projectTasks(tasks, args[4]), issues }
}
