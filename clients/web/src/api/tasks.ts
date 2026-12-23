import { readWorldApi } from './index.js'
import type { PlatformTask, TaskOverview } from '@fly-novel/contracts'

export const taskLabels: Record<PlatformTask['status'], string> = { running: '运行中', waiting: '待处理', failed: '失败' }

function isTask(value: unknown): value is PlatformTask {
  return typeof value === 'object' && value !== null && 'kind' in value &&
    (value.kind === 'world' || value.kind === 'story' || value.kind === 'novel') &&
    'status' in value && typeof value.status === 'string' && Object.hasOwn(taskLabels, value.status) &&
    'worldName' in value && typeof value.worldName === 'string' &&
    'title' in value && typeof value.title === 'string' &&
    'href' in value && typeof value.href === 'string' && /^\/worlds\/[\w%.-]+\/(?:initialization|delivery-review|story-runs\/[^/]+|novels\/[^/]+(?:\/[^/?#]+)*)$/.test(value.href)
}

export async function readTasks(signal: AbortSignal): Promise<TaskOverview> {
  const value = await readWorldApi('/api/tasks', signal)
  if (typeof value !== 'object' || value === null || !('tasks' in value) || !Array.isArray(value.tasks) || !value.tasks.every(isTask) ||
    !('issues' in value) || !Array.isArray(value.issues) || !value.issues.every(item => typeof item === 'string')) {
    throw new Error('任务列表格式无效。')
  }
  return { tasks: value.tasks, issues: value.issues }
}
