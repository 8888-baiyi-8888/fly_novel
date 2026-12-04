import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import configured = require('../call-llm.js')
import { WebStoryRuns } from '../web/story-runs/index.js'
import { WebNovels } from '../web/novels/index.js'
import { listWebTasks } from '../web/tasks.js'
import { WebWorldInitialization } from '../web/world-initialization.js'
import { ManagedWorldStorage } from '../web/world-storage.js'
import { WebStorage } from '../web/storage-settings.js'
import type { StoryAction } from '../web/story-runs/types.js'
import { readDeliveredWorldSnapshot } from '../../world-init/recovery/delivery.js'
import { openNovelWorkspace } from '../../novel-writing/workspace.js'
import { fixture } from '../../novel-writing/tests/workspace-fixture.js'
import { WebStoryModel } from './web-story-model.js'

test('选定交付后可审阅、重开和推进，且只有正式结算交给小说工作区', { timeout: 60000 }, async t => {
  const characterId = randomUUID()
  t.mock.method(configured, 'loadConfiguredAdapter', async (provider: string) => ({ provider, model: 'fixture', adapter: new WebStoryModel(characterId) }))
  const sample = await fixture(t, [{ id: characterId, name: '北门守卫' }])
  const sourcePath = join(sample.first, 'delivery.json')
  await copyFile(sample.worldDeliveryPath, sourcePath)
  const delivery = { ...await readDeliveredWorldSnapshot(sourcePath), sourcePath }
  const legacy = join(sample.storyRunDirectory, 'data')
  const root = join(legacy, 'web-story-runs')
  let runs = new WebStoryRuns(root, 45000)
  t.after(async () => { await runs.close() })
  const input = { name: '城门交接', deliveryId: delivery.id, task: '核对商队通行', facts: ['天亮才开门'], directions: ['核对通行簿'] }
  await assert.rejects(runs.create('另一个世界', input, delivery), /不属于/)
  const id = await runs.create(delivery.worldId, input, delivery)
  let entry = await runs.get(delivery.worldId, id)
  assert.ok(entry)
  assert.equal(await runs.get('另一个世界', id), undefined)
  async function complete(action?: StoryAction) {
    if (action) {
      assert.ok(runs.start(entry!, action))
      assert.equal(runs.start(entry!, action), false)
    }
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      const state = await runs.detail(entry!)
      if (state.operation?.status !== 'running') {
        assert.equal(state.operation?.status, 'completed', state.operation?.reason)
        return state
      }
      await delay(75)
    }
    assert.fail('演绎等待超时')
  }
  assert.equal((await complete()).status, 'not-started')
  assert.equal(await runs.materialSource(delivery.worldId, id), undefined)
  const waiting = await complete({ action: 'advance' })
  assert.equal(waiting.status, 'awaiting-review')
  assert.ok('review' in waiting && waiting.review)
  assert.equal(waiting.review.children[0]?.description, '北门交接')
  await runs.close()
  const records = join(root, id, 'stories')
  const bindingName = (await readdir(records)).find(name => name.endsWith('.story-execution.session-root.run.json'))
  assert.ok(bindingName)
  const bindingPath = join(records, bindingName)
  const sessionBinding = JSON.parse(await readFile(bindingPath, 'utf8'))
  assert.equal(sessionBinding.value, 'story-sessions')
  await writeFile(bindingPath, JSON.stringify({ ...sessionBinding, value: join(root, id, 'story-sessions') }))
  const storage = await WebStorage.load(join(sample.second, 'storage.json'), legacy, {})
  await storage.change(join(sample.second, 'moved'), 'move')
  runs = new WebStoryRuns(storage.roots.stories, 45000)
  entry = await runs.get(delivery.worldId, id)
  assert.ok(entry)
  assert.equal((await runs.detail(entry)).status, 'awaiting-review')
  const worldInit = new WebWorldInitialization(new ManagedWorldStorage(join(sample.second, 'web-worlds')), { generate: 15000, discuss: 15000 })
  const novels = new WebNovels(join(sample.second, 'web-novels'), [], runs, 15000)
  const tasks = await listWebTasks([{ deliveryPath: sourcePath, name: '北门世界' }], worldInit, runs, novels)
  assert.deepEqual(tasks.tasks, [{
    kind: 'story', status: 'waiting', worldName: '北门世界', title: '城门交接', href: `/worlds/${delivery.worldId}/story-runs/${id}`,
  }])
  await writeFile(sourcePath, '原交付路径失效')
  await complete({ action: 'review', storyId: waiting.review.storyId, reviewId: waiting.review.reviewId,
    choice: { kind: 'accept', optionId: 'original' } })
  assert.ok(runs.start(entry, { action: 'advance' }))
  assert.equal(runs.cancel(id), true)
  const deadline = Date.now() + 12000
  while ((await runs.detail(entry)).operation?.status === 'running' && Date.now() < deadline) await delay(75)
  assert.equal((await runs.detail(entry)).operation?.status, 'cancelled')
  const done = await complete({ action: 'advance' })
  assert.equal(done.status, 'completed')
  assert.equal(done.completedCount, 1)
  assert.ok('scenes' in done && done.scenes)
  assert.match(done.scenes[0]?.actions[0]?.text ?? '', /商队登记已核对/)
  assert.match(done.reports?.[0]?.result.receipt ?? '', /已收到北门回报/)
  const binding = await runs.materialSource(delivery.worldId, id)
  assert.ok(binding)
  const novelDirectory = join(sample.second, 'novel')
  await mkdir(novelDirectory)
  const novel = await openNovelWorkspace({ ...binding, novelDirectory })
  const materials = await novel.readSettledStories()
  assert.equal(materials.length, 1)
  assert.equal(materials[0]?.scenes.length, 1)
  assert.deepEqual(materials[0]?.report.unresolved, ['等待补录'])
})
