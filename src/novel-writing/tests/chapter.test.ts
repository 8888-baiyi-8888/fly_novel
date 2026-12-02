import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs = require('node:fs/promises')
import { join } from 'node:path'
import { test } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import configured = require('../../app/call-llm.js')
import { generateNovelChapterDraft, openNovelWorkspace, readChapterMaterial } from '../../app/novel-writing.js'
import { CollaborationStore, PlanStore } from '../../story-workflow/records/story-store.js'
import { createPlanRecord } from '../../story-workflow/records/story-record-formats.js'
import { fixture } from './workspace-fixture.js'
import type { TestContext } from 'node:test'

async function chapterFixture(t: TestContext) {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  const workspace = await openNovelWorkspace(options)
  await workspace.initializeNovel(async () => ({ title: '城门以北', synopsis: '入夜前最后一辆马车赶来。' }))
  return { options, workspace }
}

async function settleStory(storyRunDirectory: string) {
  const planRoot = join(storyRunDirectory, 'plans')
  const collaborationRoot = join(storyRunDirectory, 'stories')
  const input = { task: '处理入城请求', facts: ['夜间关闭城门'], directions: [] }
  const plan = createPlanRecord(input, { kind: 'planned', events: ['商队抵达城门'] })
  assert.equal(plan.outcome.kind, 'planned')
  const planStore = await PlanStore.open(planRoot, [collaborationRoot])
  await planStore.save(plan)
  const store = await CollaborationStore.open(collaborationRoot, planRoot, [])
  const runId = plan.id
  const root = randomUUID()
  const event = plan.outcome.events[0]!
  const storyId = event.id
  const task = { goal: input.task, background: JSON.stringify({ facts: input.facts, directions: input.directions }), constraints: [] }
  await store.startSiblings(runId, root)
  await store.saveStoryNode({ formatVersion: 1, runId, storyId: root, parentStoryId: null, description: input.task, task })
  await store.saveStoryStep({ formatVersion: 1, runId, storyId: root, kind: 'decision', value: { kind: 'split', children: plan.outcome.events } })
  await store.saveStoryChoice({ formatVersion: 1, runId, parentStoryId: root, childStoryId: storyId,
    description: event.description, decision: 'continue', reason: '推进任务' })
  await store.saveStoryNode({ formatVersion: 1, runId, storyId, parentStoryId: root, description: event.description, task })
  await store.saveStoryStep({ formatVersion: 1, runId, storyId, kind: 'decision', value: { kind: 'direct', preparation: '与守卫交涉' } })
  const report = { summary: '守卫点亮了城门上的灯。', changes: [], unresolved: [], evidence: '守卫举起灯。' }
  const simulation = { kind: 'simulation' as const, ...report }
  const scene = await store.saveSceneSetup({ runId, storyId, order: 1, situation: '商队到达城门外', preparation: '守卫交涉' })
  await store.saveSceneResult(runId, storyId, scene.sceneId, { status: 'completed', simulation })
  await store.saveStoryStep({ formatVersion: 1, runId, storyId, kind: 'simulation', value: simulation })
  await store.saveStoryStep({ formatVersion: 2, runId, storyId, kind: 'result', value: report, receipt: '已接收', sceneIds: [scene.sceneId] })
  return storyId
}

test('从结算场景和前文提交章节草稿，两章按目录顺序保存并可重开读取', async t => {
  const { workspace, options } = await chapterFixture(t)
  const storyId = await settleStory(options.storyRunDirectory)
  const first = await workspace.chapters.save({ title: '夜路', body: '他们已经走了一夜。' }, '开场明确。')
  const selection = { storyIds: [storyId], previousChapterIds: [first.id] }
  const material = await readChapterMaterial(workspace, selection)
  assert.equal(material.stories[0]?.scenes[0]?.simulation.summary, '守卫点亮了城门上的灯。')
  assert.equal(material.previousChapters[0]?.body, '他们已经走了一夜。\n')
  await assert.rejects(readChapterMaterial(workspace, { ...selection, storyIds: ['unsettled'] }), /没有可用的结算素材/)

  const calls = [
    { name: 'read_novel_workspace', args: { source: 'stories', item: storyId } },
    { name: 'read_novel_workspace', args: { source: 'novel', item: first.path } },
    { name: 'submit_chapter', args: { title: '灯火', body: ' ' } },
    { name: 'submit_chapter', args: { title: '灯火', body: '抬眼时，城门上多了一点灯光。' } },
  ]
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.deepEqual(options.tools?.map(tool => tool.name), ['read_novel_workspace', 'submit_chapter'])
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      const call = calls[results.length]
      if (call) {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `chapter-${results.length}` as ToolCallId,
          name: call.name, arguments: JSON.stringify(call.args) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      assert.deepEqual(results.map(item => item.isError), [false, false, true, false])
      assert.match(JSON.stringify(results[0]), /守卫点亮了城门上的灯/)
      assert.match(JSON.stringify(results[1]), /他们已经走了一夜/)
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixed', adapter }))
  const draft = await generateNovelChapterDraft(workspace, selection)
  assert.deepEqual(await workspace.chapters.list(), [first])
  const second = await workspace.chapters.save(draft)
  const reopened = await openNovelWorkspace(options)
  assert.deepEqual(await reopened.chapters.list(), [first, second])
  assert.deepEqual(await reopened.chapters.read(first.id), { entry: first, body: '他们已经走了一夜。\n', report: '开场明确。\n' })
  assert.deepEqual(await reopened.chapters.read(second.id), { entry: second, body: `${draft.body}\n`, report: null })
  assert.deepEqual(await reopened.chapters.inspect(), { chapters: [first, second], pending: null, issues: [] })
})

test('目录更新中断时保留正文和报告，重开可核查待提交记录及缺失文件', async t => {
  const { options, workspace } = await chapterFixture(t)
  const first = await workspace.chapters.save({ title: '先前章节', body: '先前正文。' })
  const mock = t.mock.method(fs, 'rename', async () => { throw new Error('目录发布中断') })
  try {
    await assert.rejects(workspace.chapters.save({ title: '下一章', body: '待提交正文。' }, '待提交评价。'), /目录发布中断/)
  } finally {
    mock.mock.restore()
  }
  const reopened = await openNovelWorkspace(options)
  const { pending, issues } = await reopened.chapters.inspect()
  assert.ok(pending?.reportPath)
  assert.equal(issues[0]?.path, 'chapters/.pending.json')
  assert.deepEqual(await reopened.chapters.list(), [first])
  assert.equal(await reopened.readNovelFile(pending.path), '待提交正文。\n')
  assert.equal(await reopened.readNovelFile(pending.reportPath), '待提交评价。\n')
  await assert.rejects(reopened.chapters.read(pending.id), /未登记/)
  await assert.rejects(reopened.chapters.save({ title: '重试', body: '正文。' }), /无法取得章节写入权/)
  await fs.unlink(join(options.novelDirectory, first.path))
  await fs.unlink(join(options.novelDirectory, pending.reportPath))
  const afterLoss = await reopened.chapters.inspect()
  assert.deepEqual(afterLoss.issues.map(issue => issue.path), ['chapters/.pending.json', first.path, pending.reportPath])
  await assert.rejects(reopened.chapters.read(first.id), /ENOENT/)
})

test('拒绝未知目录版本和以章节 ID 冒用的正文路径', async t => {
  const { options, workspace } = await chapterFixture(t)
  const path = join(options.novelDirectory, 'contents.json')
  await fs.writeFile(path, '{"formatVersion":2,"chapters":[]}')
  await assert.rejects(workspace.chapters.list(), /章节目录格式无效/)
  await fs.writeFile(path, JSON.stringify({ formatVersion: 1, chapters: [{ id: randomUUID(), title: '标题', path: 'synopsis.md', reportPath: null }] }))
  await assert.rejects(workspace.chapters.list(), /章节文件路径与 ID 不匹配/)
})
