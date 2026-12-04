import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { LlmAdapter, type StreamChunk } from '@fly-novel/llm'
import configured = require('../call-llm.js')
import { openNovelWorkspace } from '../../novel-writing/index.js'
import { fixture, settleStory } from '../../novel-writing/tests/workspace-fixture.js'
import { readDeliveredWorld } from '../../world-init/recovery/delivery.js'
import { WebNovels } from '../web/novels/index.js'
import { WebStoryRuns } from '../web/story-runs/index.js'
import { listWebTasks } from '../web/tasks.js'
import { ManagedWorldStorage } from '../web/world-storage.js'
import { WebWorldInitialization } from '../web/world-initialization.js'
import { WebChapterModel } from './web-chapter-model.js'

test('Web 只写获准的章稿，保留旧稿和旧评估，并以新版本重新送评', { timeout: 30000 }, async t => {
  const protagonist = randomUUID()
  const sample = await fixture(t, [{ id: protagonist, name: '守卫' }])
  await settleStory(sample.storyRunDirectory)
  const delivery = await readDeliveredWorld(sample.worldDeliveryPath)
  const paths = { novelDirectory: sample.first, worldDeliveryPath: sample.worldDeliveryPath, storyRunDirectory: sample.storyRunDirectory }
  const workspace = await openNovelWorkspace(paths)
  await workspace.initializeNovel(async () => ({ title: '北门札记', synopsis: '写商队进城。' }))
  const chapter = await workspace.chapters.save({ title: '天亮', body: '商队入城。' }, '# 原稿评估\n\n- 第 1 行：补充天色。')
  const original = await readFile(join(sample.first, chapter.path), 'utf8')
  const contents = await readFile(join(sample.first, 'contents.json'))
  const sources = await readFile(sample.worldDeliveryPath)

  const runs = new WebStoryRuns(join(sample.second, 'runs'), 15000)
  const binding = { ...paths, worldId: delivery.worldId, id: randomUUID() }
  const readonly = new WebNovels(join(sample.second, 'novels-readonly'), [binding], runs, 15000)
  const app = new WebNovels(join(sample.second, 'novels'), [{ ...binding, writable: true }], runs, 15000)
  const init = new WebWorldInitialization(new ManagedWorldStorage(join(sample.second, 'worlds')), { generate: 15000, discuss: 15000 })
  t.after(async () => { await Promise.all([app.close(), readonly.close(), runs.close(), init.close()]) })
  const entry = (await app.get(binding.worldId, binding.id))!
  const read = async () => (await app.chapter(entry, chapter.id))!
  const first = await read()
  const save = (body: string, version = first.version) => app.chapterAction(entry, chapter.id, { action: 'save', version, body })
  await assert.rejects(readonly.chapterAction((await readonly.get(binding.worldId, binding.id))!, chapter.id,
    { action: 'save', version: first.version, body: '只读' }), /只读/)
  await assert.rejects(save('新稿\n\n---\n\n场景'), /分隔线/)
  await save('天亮后，守卫推开城门。\n\n商队依次进城。')
  await assert.rejects(save('旧标签页覆盖正文。'), /已更新/)
  const edited = await read()
  assert.notEqual(edited.version, first.version)
  assert.equal(edited.evaluation?.versionStatus, 'stale')
  assert.deepEqual(edited.evaluation?.issues, [])
  assert.equal(await readFile(join(sample.first, 'chapters', `.${chapter.id}.draft-${first.version}.md`), 'utf8'), original)
  assert.equal((await readFile(join(sample.first, chapter.path), 'utf8')).trim(), edited.body)
  assert.deepEqual(await readFile(join(sample.first, 'contents.json')), contents)

  let unblock = () => {}
  const gate = new Promise<void>(resolve => { unblock = resolve })
  const adapter = new class extends LlmAdapter {
    override async *stream(): AsyncIterable<StreamChunk> {
      await gate
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '{"issues":[{"line":3,"problem":"说明进城顺序","blocking":true}]}' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixture', adapter }))
  await app.chapterAction(entry, chapter.id, { action: 'evaluate', version: edited.version })
  const taskIndex = () => listWebTasks([{ deliveryPath: sample.worldDeliveryPath, name: '北门世界' }], init, runs, app)
  try {
    const tasks = await taskIndex()
    assert.equal(tasks.tasks.find(task => task.kind === 'novel')?.href, `/worlds/${binding.worldId}/novels/${binding.id}/chapters/${chapter.id}/evaluation`)
    assert.equal(tasks.tasks[0]?.status, 'running')
  } finally { unblock() }
  const deadline = Date.now() + 8000
  let result = await read()
  while (result.evaluationOperation === 'running' && Date.now() < deadline) { await delay(40); result = await read() }
  assert.equal(result.evaluationOperation, 'completed')
  assert.equal(result.evaluation?.versionStatus, 'current')
  assert.deepEqual(result.evaluation?.issues, [{ line: 3, problem: '【阻碍阅读】说明进城顺序' }])
  assert.deepEqual(await readFile(sample.worldDeliveryPath), sources)
  assert.equal((await workspace.chapters.inspect()).pending, null)

  t.mock.restoreAll()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixture', adapter: new WebChapterModel(protagonist) }))
  const context = await app.batchContext(entry)
  const batch = await context.workbench.createChapters()
  const tasks = await taskIndex()
  assert.deepEqual(tasks.tasks.map(task => [task.status, task.href]), [['waiting',
    `/worlds/${binding.worldId}/novels/${binding.id}/batches/${batch.id}`]])
})
