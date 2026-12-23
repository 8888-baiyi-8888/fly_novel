import { listWorkspaceTasks, type WorkspaceTask } from '@fly-novel/workbench'

export interface WebTask {
  kind: 'world' | 'story' | 'novel'
  status: 'running' | 'waiting' | 'failed'
  worldName: string
  title: string
  href: string
}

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

export function projectTasks(items: readonly WorkspaceTask[]): WebTask[] {
  return items.map(item => ({
    kind: item.kind, status: item.status, worldName: item.worldName, title: item.title, href: link(item),
  })).sort((a, b) => a.worldName.localeCompare(b.worldName, 'zh-CN') || a.href.localeCompare(b.href))
}

export async function listWebTasks(...args: Parameters<typeof listWorkspaceTasks>) {
  const { tasks, issues } = await listWorkspaceTasks(...args)
  return { tasks: projectTasks(tasks), issues }
}
