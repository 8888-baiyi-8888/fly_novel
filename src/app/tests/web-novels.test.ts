import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import configured = require('../call-llm.js')
import { openNovelWorkspace } from '../../novel-writing/index.js'
import { parseChapterEvaluation } from '../../novel-writing/chapter/index.js'
import { fixture, settleStory } from '../../novel-writing/tests/workspace-fixture.js'
import { readDeliveredWorld } from '../../world-init/recovery/delivery.js'
import { WebNovels } from '../web/novels/index.js'
import { WebStoryRuns } from '../web/story-runs/index.js'
import { WebNovelModel } from './web-novel-model.js'

test('Web 打开已有小说、定位同章评估，并从正式结算创建独立工作区', { timeout: 30000 }, async t => {
  const sample = await fixture(t)
  await settleStory(sample.storyRunDirectory)
  const delivery = await readDeliveredWorld(sample.worldDeliveryPath)
  const options = { novelDirectory: sample.first, worldDeliveryPath: sample.worldDeliveryPath, storyRunDirectory: sample.storyRunDirectory }
  const old = await openNovelWorkspace(options)
  await old.initializeNovel(async () => ({ title: '旧书', synopsis: '旧书简介。' }))
  const draft = { title: '第二场', body: '第一段。\n\n第二段。' }
  const first = await old.chapters.save({ title: '第一场', body: '第一章正文。' })
  const second = await old.chapters.save(draft, parseChapterEvaluation(draft, '{"issues":[{"line":3,"problem":"补足人物动作"}]}'))
  const original = await readFile(join(sample.first, 'contents.json'))
  const storyRunId = randomUUID()
  const stories = new WebStoryRuns(sample.storyRunDirectory, 15000)
  t.mock.method(stories, 'materialSource', async (worldId: string, id: string) => worldId === delivery.worldId && id === storyRunId
    ? { ...options, deliveryId: delivery.id, storyRunId, storyName: '北门演绎', materialCount: 1 } : undefined)
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixture', adapter: new WebNovelModel(randomUUID()) }))
  const importedId = randomUUID()
  const root = join(sample.second, 'web-novels')
  let app = new WebNovels(root, [{ ...options, id: importedId, worldId: delivery.worldId }], stories, 15000)
  t.after(async () => app.close())
  assert.equal(await app.get('other-world', importedId), undefined)
  const imported = await app.get(delivery.worldId, importedId)
  assert.ok(imported)
  assert.equal(app.start(imported), false)
  const overview = await app.detail(imported)
  assert.equal(overview.novel.status, 'existing')
  assert.deepEqual(overview.novel.chapters.map(chapter => [chapter.number, chapter.id]), [[1, first.id], [2, second.id]])
  const chapter = await app.chapter(imported, second.id)
  assert.equal(chapter?.evaluation?.versionStatus, 'current')
  assert.deepEqual(chapter.evaluation.issues, [{ line: 3, problem: '补足人物动作' }])
  assert.equal(await app.chapter(imported, randomUUID()), undefined)
  await assert.rejects(app.create(delivery.worldId, { storyRunId, deliveryId: randomUUID(), confirm: true }), /未找到匹配/)
  const created = await app.create(delivery.worldId, { storyRunId, deliveryId: delivery.id, confirm: true })
  const entry = await app.get(delivery.worldId, created)
  assert.ok(entry)
  const deadline = Date.now() + 12000
  while ((await app.detail(entry)).operation === 'running' && Date.now() < deadline) await delay(50)
  assert.equal((await app.detail(entry)).operation, 'completed')
  await app.close()
  app = new WebNovels(root, [], stories, 15000)
  const reopened = await app.get(delivery.worldId, created)
  assert.ok(reopened)
  const result = await app.detail(reopened)
  assert.equal(result.novel.status, 'existing')
  assert.equal(result.novel.title, '北门新卷')
  assert.match(result.novel.synopsis, /守卫与商队/)
  assert.equal(result.novel.chapters.length, 0)
  assert.equal(result.sources.storyRunId, storyRunId)
  assert.deepEqual(await readFile(join(sample.first, 'contents.json')), original)
  await writeFile(join(sample.first, second.path), '改过的旧稿。\n\n第二段。')
  const changed = await app.chapter(imported, second.id)
  assert.equal(changed?.evaluation?.versionStatus, 'stale')
  assert.deepEqual(changed.evaluation.issues, [])
})
