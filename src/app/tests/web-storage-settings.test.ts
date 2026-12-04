import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fixture } from '../../novel-writing/tests/workspace-fixture.js'
import { portableWorldBindingFingerprint, worldBindingFingerprint } from '../../world-init/recovery/task-store.js'
import { initializationWorld } from '../world-initialization-layout.js'
import { WebStorage } from '../web/storage-settings.js'

test('切换单一数据根目录会校验副本、转换旧路径绑定并保留原资料', { timeout: 30000 }, async t => {
  const { first, second } = await fixture(t)
  const legacy = join(first, 'data')
  const preference = join(first, 'settings.json')
  const world = randomUUID()
  const story = randomUUID()
  const run = randomUUID()
  const task = randomUUID()
  const worldSource = join(legacy, 'web-worlds', world)
  const storySource = join(legacy, 'web-story-runs', story)
  const taskName = task + '.json'
  const sessionName = run + '.story-execution.session-root.run.json'
  const originalTask = { formatVersion: 1, id: task, worldId: world, createdAt: '2026-01-01T00:00:00.000Z',
    sessionIds: ['main'], worldBinding: worldBindingFingerprint(initializationWorld(worldSource, world)) }
  const originalSession = { formatVersion: 1, runId: run, key: 'story-execution.session-root', value: join(storySource, 'story-sessions') }
  const sources = [
    [join(worldSource, 'task', 'tasks', taskName), JSON.stringify(originalTask)],
    [join(storySource, 'stories', sessionName), JSON.stringify(originalSession)],
    [join(legacy, 'web-novels', 'book', 'chapter.md'), '未迁移的正文\n'],
  ]
  for (const [path, content] of sources) {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
  }

  const storage = await WebStorage.load(preference, legacy, {})
  assert.ok(storage.info.editable)
  assert.equal(storage.info.root, legacy)
  assert.match(storage.info.defaultTarget ?? '', /fly-novel$/)
  const target = join(second, 'portable')
  const unrelated = join(second, 'other-project')
  await mkdir(unrelated)
  await writeFile(join(unrelated, 'keep.txt'), '保留')
  await assert.rejects(storage.inspect(unrelated), /空目录/)
  await assert.rejects(storage.inspect(join(legacy, 'child')), /相互包含/)
  await assert.rejects(storage.inspect('relative'), /完整路径/)
  await assert.rejects(storage.change(target, 'open'), /重新检查/)
  await storage.change(target, 'move')
  const next = await WebStorage.load(preference, legacy, {})
  assert.equal(next.roots.root, target)
  assert.equal((await next.inspect(legacy)).action, 'open')
  const movedTask = JSON.parse(await readFile(join(next.roots.worlds, world, 'task', 'tasks', taskName), 'utf8'))
  assert.equal(movedTask.worldBinding, portableWorldBindingFingerprint(initializationWorld(join(next.roots.worlds, world), world)))
  const movedSession = JSON.parse(await readFile(join(next.roots.stories, story, 'stories', sessionName), 'utf8'))
  assert.equal(movedSession.value, 'story-sessions')
  assert.equal(await readFile(join(next.roots.novels, 'book', 'chapter.md'), 'utf8'), sources[2][1])
  for (const [path, content] of sources) assert.equal(await readFile(path, 'utf8'), content)

  const restored = join(second, 'new-machine')
  await cp(target, restored, { recursive: true })
  const newProfile = await WebStorage.load(join(second, 'other-settings.json'), join(second, 'no-legacy'), {})
  assert.ok(newProfile.info.editable)
  assert.match(newProfile.info.root, /fly-novel$/)
  assert.equal(newProfile.info.defaultTarget, null)
  assert.equal((await newProfile.inspect(restored)).action, 'open')
  await newProfile.change(restored, 'open')
  assert.equal(newProfile.roots.root, restored)
})
