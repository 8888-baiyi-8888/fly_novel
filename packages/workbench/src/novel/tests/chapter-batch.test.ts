import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import { chapterDraftVersion } from '@fly-novel/novel-writing'
import { openNovelWorkbench } from '../novel-workbench.js'
import configured = require('@fly-novel/agents/model')
import { advanceChapterBatch, confirmChapterBatch, inspectChapterBatch, openNovelWorkspace, prepareChapterBatch } from '../novel-writing.js'
import { fixture, settleStory } from '@fly-novel/novel-writing/testing/workspace'

const styles = ['节奏克制的白描', '多视角悬疑']

async function setup(t: TestContext) {
  const protagonists = [{ id: randomUUID(), name: '陆霜' }, { id: randomUUID(), name: '江黎' }]
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t, protagonists)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  const storyId = await settleStory(storyRunDirectory)
  const workspace = await openNovelWorkspace(options)
  await workspace.initializeNovel(async () => ({ title: '城门以北', synopsis: '商队夜里抵达。' }))
  return { protagonists, options, storyId, workspace }
}

function model(t: TestContext, storyId: string, failSecond = false) {
  const writingPrompts: string[] = []
  const evaluated: string[] = []
  let stylesGenerated = 0
  let failures = 0
  t.mock.method(configured, 'loadConfiguredAdapter', async () => {
    let title = ''
    return { provider: 'deepseek', model: 'fixed', adapter: new class extends LlmAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const names = options.tools?.map(tool => tool.name) ?? []
        const messages = JSON.stringify(options.messages)
        const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
        if (!names.length) {
          assert.match(messages, /你是章节评估 Agent/)
          assert.ok(messages.includes(storyId))
          evaluated.push(title)
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '{"issues":[]}' } }
        } else if (!names.includes('evaluate_chapter')) {
          assert.match(messages, /拟定不同的写作风格/)
          if (!results.length) {
            yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'styles-read' as ToolCallId,
              name: 'read_novel_workspace', arguments: JSON.stringify({ source: 'stories', item: storyId }) } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          assert.match(JSON.stringify(results[0]), /守卫点亮了城门上的灯/)
          if (results.length === 1) {
            yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'submit-styles' as ToolCallId,
              name: 'submit_chapter_styles', arguments: JSON.stringify({ styles }) } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          assert.equal(results[1]?.isError, false)
          stylesGenerated++
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '候选已根据素材提交。' } }
        } else {
          if (!results.length) {
            writingPrompts.push(messages)
            if (failSecond && writingPrompts.length === 2) {
              failures++
              throw new Error('第二章临时失败')
            }
            title = `章节 ${writingPrompts.length}`
          }
          assert.ok(results.every(result => !result.isError))
          const name = ['evaluate_chapter', 'submit_chapter'][results.length]
          if (name) {
            yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: name as ToolCallId,
              name, arguments: JSON.stringify({ title, body: '商队等待城门的灯。' }) } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交' } }
        }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }() }
  })
  return { writingPrompts, evaluated, stylesGenerated: () => stylesGenerated, failures: () => failures }
}

test('手动空章不计入 AI 批次进度，评估和保存只归属新生成的章节', async t => {
  const { workspace, storyId, protagonists } = await setup(t)
  const scripted = model(t, storyId)
  const id = randomUUID()
  await workspace.chapters.appendBlank(id, '序章')
  const batch = await prepareChapterBatch(workspace)
  assert.deepEqual(batch.completedChapters, [])
  await confirmChapterBatch(workspace, batch.id, { protagonistIds: [protagonists[0]!.id], style: styles[0]! })
  const result = await advanceChapterBatch(workspace, batch.id)
  assert.equal(result.status, 'completed')
  assert.deepEqual(scripted.evaluated, ['章节 1'])
  const manual = await workspace.chapters.read(id)
  assert.equal(manual.body, '')
  assert.equal(manual.report, null)
  assert.equal(result.completedChapters.length, 1)
  assert.ok(result.completedChapters[0]?.reportPath)
  assert.deepEqual(await workspace.chapters.list(), [manual.entry, ...result.completedChapters])
})

test('默认一章，超时只补风格，保留跨重开的主角多选和候选顺序', async t => {
  const { protagonists, options, storyId, workspace } = await setup(t)
  const scripted = model(t, storyId)
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const batch = await prepareChapterBatch(workspace)
  assert.deepEqual(batch.protagonists, protagonists)
  assert.deepEqual(batch.styles, styles)
  assert.equal(batch.chapterCount, 1)
  await assert.rejects(confirmChapterBatch(workspace, batch.id, { style: '其他风格' }), /已保存的风格候选/)
  const protagonistIds = protagonists.map(item => item.id)
  await confirmChapterBatch(workspace, batch.id, { protagonistIds })
  const reopened = await openNovelWorkspace(options)
  const original = await inspectChapterBatch(reopened, batch.id)
  assert.equal(original.deadline, batch.deadline)
  assert.deepEqual(original.protagonists, protagonists)
  assert.deepEqual(original.styles, styles)
  assert.deepEqual(original.choices.protagonistIds, protagonistIds)
  assert.equal((await advanceChapterBatch(reopened, batch.id)).status, 'awaiting-confirmation')
  assert.equal(scripted.writingPrompts.length, 0)
  t.mock.timers.tick(batch.deadline - Date.now())
  await assert.rejects(confirmChapterBatch(reopened, batch.id, { style: styles[1] }), /确认已到期/)
  const result = await advanceChapterBatch(reopened, batch.id)
  assert.equal(result.status, 'completed')
  assert.deepEqual(result.choices, { protagonistIds, style: styles[0] })
  assert.equal(result.completedChapters.length, 1)
  for (const text of ['陆霜', '江黎', styles[0]!]) assert.ok(scripted.writingPrompts[0]?.includes(text))
  assert.deepEqual(scripted.evaluated, ['章节 1'])
  const first = await reopened.chapters.read(result.completedChapters[0]!.id)
  assert.match(first.report ?? '', /稿件版本：/)
  assert.deepEqual(await advanceChapterBatch(reopened, batch.id), result)
  assert.equal(scripted.stylesGenerated(), 1)
})

test('指定两章，超时保留风格并默认首位主角，第二章失败后从已完成进度续写', async t => {
  const { protagonists, options, storyId, workspace } = await setup(t)
  const scripted = model(t, storyId, true)
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const batch = await prepareChapterBatch(workspace, { chapterCount: 2, confirmationTimeoutMs: 50 })
  await confirmChapterBatch(workspace, batch.id, { style: styles[1]! })
  t.mock.timers.tick(50)
  const result = await advanceChapterBatch(workspace, batch.id)
  assert.equal(result.status, 'failed')
  if (result.status === 'failed') assert.match(result.error, /第二章临时失败/)
  assert.deepEqual(result.choices, { protagonistIds: [protagonists[0]!.id], style: styles[1] })
  assert.equal(result.completedChapters.length, 1)
  assert.equal(scripted.failures(), 1)
  const reopened = await openNovelWorkspace(options)
  assert.deepEqual((await inspectChapterBatch(reopened, batch.id)).completedChapters, result.completedChapters)
  const resumed = await advanceChapterBatch(reopened, batch.id)
  assert.equal(resumed.status, 'completed')
  assert.deepEqual(resumed.completedChapters, await reopened.chapters.list())
  assert.deepEqual(resumed.completedChapters.map(entry => entry.title), ['章节 1', '章节 3'])
  assert.deepEqual(scripted.evaluated, ['章节 1', '章节 3'])
  assert.equal(scripted.stylesGenerated(), 1)
  for (const prompt of scripted.writingPrompts) {
    assert.match(prompt, /陆霜/)
    assert.match(prompt, /多视角悬疑/)
    assert.doesNotMatch(prompt, /江黎/)
  }
  assert.match(scripted.writingPrompts[2] ?? '', /章节 1/)
  for (const { id } of resumed.completedChapters) {
    const chapter = await reopened.chapters.read(id)
    assert.match(chapter.report ?? '', /未发现问题/)
  }
})

test('无效章数和素材不足时在生成风格之前失败', async t => {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const workspace = await openNovelWorkspace({ novelDirectory: first, worldDeliveryPath, storyRunDirectory })
  await workspace.initializeNovel(async () => ({ title: '新书', synopsis: '简介。' }))
  const load = t.mock.method(configured, 'loadConfiguredAdapter', async () => { throw new Error('不应调用模型') })
  await assert.rejects(prepareChapterBatch(workspace, { chapterCount: 0 }))
  await assert.rejects(prepareChapterBatch(workspace), /没有已结算故事素材/)
  await settleStory(storyRunDirectory)
  await assert.rejects(prepareChapterBatch(workspace), /交付中没有角色候选/)
  assert.equal(load.mock.callCount(), 0)
})

test('工作台在装配评估模型前拒绝空白章节', async t => {
  const { workspace, options } = await setup(t)
  const id = randomUUID()
  await workspace.chapters.appendBlank(id, '开端')
  const load = t.mock.method(configured, 'loadConfiguredAdapter', async () => { throw new Error('不应装配模型') })
  const operations = await openNovelWorkbench(options)
  await assert.rejects(operations.reviewChapter(id, chapterDraftVersion({ title: '开端', body: '' })), /空白章节/)
  assert.equal(load.mock.callCount(), 0)
  await workspace.chapters.syncDraft(id, { title: '开端', body: '  ', baseRevision: 0, requestId: randomUUID() })
  await assert.rejects(operations.reviewChapter(id, chapterDraftVersion({ title: '开端', body: '  ' })), /空白章节/)
  assert.equal(load.mock.callCount(), 0)
  assert.equal(await workspace.chapters.hasReview(id), false)
})
