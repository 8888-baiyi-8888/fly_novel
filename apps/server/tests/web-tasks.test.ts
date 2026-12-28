import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectTasks } from '../src/tasks.js'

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

test('新版任务链接保留数据根和完整目标，不把标识当路径', () => {
  const task = { status: 'waiting' as const, title: '核对', worldId: 'a/b', worldName: 'B' }
  const tasks = projectTasks([
    { ...task, kind: 'story', target: { type: 'story', runId: 'c d' } },
    { ...task, kind: 'novel', target: { type: 'batch', novelId: 'x/y', batchId: 'b&c' } },
    { ...task, kind: 'novel', target: { type: 'evaluation', novelId: 'z', chapterId: 'c#2' } },
  ], 'root')
  assert.deepEqual(tasks.map(task => task.href), [
    '/workbench?world=a%2Fb&scope=root&page=batch&id=x%2Fy&item=b%26c',
    '/workbench?world=a%2Fb&scope=root&page=evaluation&id=z&item=c%232',
    '/workbench?world=a%2Fb&scope=root&page=story&id=c+d',
  ])
})
