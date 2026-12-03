import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import configured = require('../call-llm.js')
import { openNovelWorkbench } from '../novel-workbench.js'
import { openNovelWorkspace } from '../../novel-writing/index.js'
import { fixture, settleStory } from '../../novel-writing/tests/workspace-fixture.js'
import { WebChapterBatches } from '../web/novels/batches.js'
import { WebChapterModel } from './web-chapter-model.js'

test('Web 章节批次保留选择、到期补齐、逐章保存和失败或取消后的续写', { timeout: 30000 }, async t => {
  const first = randomUUID()
  const second = randomUUID()
  const sample = await fixture(t, [{ id: first, name: '守卫' }, { id: second, name: '掌簿' }])
  await settleStory(sample.storyRunDirectory)
  const input = { novelDirectory: sample.first, worldDeliveryPath: sample.worldDeliveryPath, storyRunDirectory: sample.storyRunDirectory }
  const workspace = await openNovelWorkspace(input)
  await workspace.initializeNovel(async () => ({ title: '北门卷', synopsis: '核对商队入城。' }))
  const bytes = await readFile(sample.worldDeliveryPath)
  const model = new WebChapterModel(first)
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixture', adapter: model }))
  t.mock.timers.enable({ apis: ['Date'], now: 100000 })
  const workbench = await openNovelWorkbench(input)
  const context = { workbench, directory: sample.first, key: sample.first, writable: true }
  let service = new WebChapterBatches(15000)
  t.after(() => service.close())

  async function until<T>(get: () => Promise<T>, condition: (value: T) => boolean): Promise<T> {
    for (let i = 0; i < 200; i++) {
      const snapshot = await get()
      if (condition(snapshot)) return snapshot
      await delay(35)
    }
    assert.fail('等待批次操作超时')
  }
  async function prepare(count?: number) {
    service.prepare(context, count)
    const result = await until(() => service.history(context), value => value.preparation?.status !== 'running')
    assert.equal(result.preparation?.status, 'completed', result.preparation?.reason)
    const id = result.preparation.batchId
    assert.ok(id)
    const batch = result.batches.find(item => item.id === id)
    assert.ok(batch)
    return batch
  }
  const progress = (id: string) => until(() => service.detail(context, id), value => value?.batch.status !== 'running')

  assert.throws(() => service.prepare({ ...context, writable: false }), /只读/)
  const single = await prepare()
  assert.equal(single.chapterCount, 1)
  assert.deepEqual(single.styles, ['克制白描', '悬疑推进'])
  await service.confirm(context, single.id, { protagonistIds: [first, second] })
  await assert.rejects(service.advance(context, single.id), /请先确认/)
  await service.close()
  service = new WebChapterBatches(15000)
  const reopened = await service.detail(context, single.id)
  assert.equal(reopened?.batch.deadline, single.deadline)
  assert.deepEqual(reopened?.batch.choices.protagonistIds, [first, second])
  t.mock.timers.tick(single.deadline - Date.now())
  await service.advance(context, single.id)
  const completed = await progress(single.id)
  assert.equal(completed?.batch.status, 'completed', completed?.batch.reason)
  assert.equal(completed.batch.choices.style, '克制白描')
  assert.deepEqual(completed.batch.choices.protagonistIds, [first, second])

  const pair = await prepare(2)
  await service.confirm(context, pair.id, { style: '悬疑推进' })
  t.mock.timers.tick(pair.deadline - Date.now())
  model.failOn = 3
  await service.advance(context, pair.id)
  const failed = await progress(pair.id)
  assert.equal(failed?.batch.status, 'failed')
  assert.equal(failed.batch.completedChapters.length, 1)
  assert.deepEqual(failed.batch.choices, { protagonistIds: [first], style: '悬疑推进' })
  const saved = failed.batch.completedChapters[0]!
  assert.match((await workbench.readChapter(saved.id)).body, /守卫记下商队/)
  await service.close()
  service = new WebChapterBatches(15000)
  assert.equal((await service.detail(context, pair.id))?.batch.status, 'failed')

  model.blockOn = 4
  await service.advance(context, pair.id)
  await until(async () => model.attempts, attempts => attempts === 4)
  service.cancel(context, pair.id)
  const cancelled = await progress(pair.id)
  assert.equal(cancelled?.batch.status, 'cancelled')
  assert.deepEqual(cancelled.batch.completedChapters, [saved])
  await service.advance(context, pair.id)
  const recovered = await progress(pair.id)
  assert.equal(recovered?.batch.status, 'completed', recovered?.batch.reason)
  assert.equal(recovered.batch.completedChapters.length, 2)
  assert.equal(recovered.batch.completedChapters[0]?.id, saved.id)
  assert.match((await workbench.readChapter(recovered.batch.completedChapters[1]!.id)).report ?? '', /未发现问题/)
  assert.deepEqual(await readFile(sample.worldDeliveryPath), bytes)
})
