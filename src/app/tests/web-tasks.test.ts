import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectTasks } from '../web/tasks.js'

test('任务按世界名和跳转地址排序，编码世界、故事和小说标识', () => {
  const task = { status: 'waiting' as const, title: '核对', worldId: 'a/b', worldName: 'B' }
  const tasks = projectTasks([
    { ...task, kind: 'story', target: { type: 'story', runId: 'c d' } },
    { ...task, kind: 'novel', target: { type: 'batch', novelId: 'x/y', batchId: 'b' } },
    { ...task, worldName: 'A', kind: 'world', target: { type: 'delivery' } },
  ])
  assert.deepEqual(tasks.map(task => task.href), [
    '/worlds/a%2Fb/delivery-review', '/worlds/a%2Fb/novels/x%2Fy/batches/b', '/worlds/a%2Fb/story-runs/c%20d',
  ])
})
