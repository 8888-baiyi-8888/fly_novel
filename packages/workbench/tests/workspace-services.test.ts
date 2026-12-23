import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fixture } from '@fly-novel/novel-writing/testing/workspace'
import { listWorkspaceTasks, openWorkspaceServices, WebStorage } from '@fly-novel/workbench'

async function setup(t: TestContext) {
  const { first } = await fixture(t)
  const storage = await WebStorage.load(join(first, 'settings.json'), join(first, 'data'), { worlds: join(first, 'worlds') })
  const services = await openWorkspaceServices(storage, {
    novels: [], generation: 5000, discussion: 5000, storyTimeout: 5000, novelTimeout: 5000,
  })
  return { services, storage }
}

test('单个来源失败时保留其余任务和诊断，业务结果只含定位标识', async t => {
  const { services } = await setup(t)
  t.after(() => services.close())
  const { initialization, stories, novels } = services.current
  t.mock.method(initialization.storage, 'summaries', async () => ({ worlds: [{ id: 'a/b', name: '北门' }], issues: [] }))
  t.mock.method(stories, 'list', async () => [{ status: 'awaiting-review', id: 'r1', name: '出城' }])
  t.mock.method(novels, 'taskStates', async () => { throw new Error('离线') })
  const result = await listWorkspaceTasks([], initialization, stories, novels)
  assert.deepEqual(result.issues, ['北门的小说任务暂时无法读取。'])
  assert.deepEqual(result.tasks, [{ kind: 'story', status: 'waiting', worldName: '北门', worldId: 'a/b',
    title: '出城', target: { type: 'story', runId: 'r1' } }])
})

test('任务忙时拒绝切根，切换和关闭均等待原工作区释放', async t => {
  const { services, storage } = await setup(t)
  const old = services.current
  const busy = t.mock.getter(old.stories, 'busy', () => true)
  await assert.rejects(services.change('other', 'open'), /正在读写或运行任务/)
  busy.mock.restore()
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  t.mock.method(storage, 'change', async () => storage.roots)
  t.mock.method(old.stories, 'close', () => waiting)
  const changing = services.change('other', 'open')
  await assert.rejects(services.change('another', 'move'), /正在读写或运行任务/)
  assert.notEqual(old, services.current)
  const closed = t.mock.method(services.current.novels, 'close')
  const closing = services.close()
  await Promise.resolve()
  assert.equal(closed.mock.callCount(), 0)
  release()
  await Promise.all([changing, closing])
  assert.equal(closed.mock.callCount(), 1)
  assert.equal(services.changing, false)
})
