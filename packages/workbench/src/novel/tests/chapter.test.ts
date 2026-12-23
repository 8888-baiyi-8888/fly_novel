import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs = require('node:fs/promises')
import { join } from 'node:path'
import { test } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import configured = require('@fly-novel/agents/model')
import { generateNovelChapterDraft, openNovelWorkspace, readChapterMaterial } from '../novel-writing.js'
import { chapterFixture, settleStory } from '@fly-novel/novel-writing/testing/workspace'

test('评估子 Agent 核对结算场景和前文，改稿后重新送评并保存新版报告', async t => {
  const { workspace, options } = await chapterFixture(t)
  const storyId = await settleStory(options.storyRunDirectory)
  const first = await workspace.chapters.save({ title: '夜路', body: '他们已经走了一夜。' }, '开场明确。')
  const selection = { storyIds: [storyId], previousChapterIds: [first.id] }
  const material = await readChapterMaterial(workspace, selection)
  assert.equal(material.stories[0]?.scenes[0]?.simulation.summary, '守卫点亮了城门上的灯。')
  assert.equal(material.previousChapters[0]?.body, '他们已经走了一夜。\n')
  await assert.rejects(readChapterMaterial(workspace, { ...selection, storyIds: ['unsettled'] }), /没有可用的结算素材/)

  const initial = { title: '灯火', body: '守卫把城门推开。' }
  const revised = { title: '灯火', body: '他们抬头。\n城门上多了一点灯光。' }
  const calls = [
    { name: 'read_novel_workspace', args: { source: 'stories', item: storyId } },
    { name: 'read_novel_workspace', args: { source: 'novel', item: first.path } },
    { name: 'submit_chapter', args: { title: '灯火', body: ' ' } },
    { name: 'evaluate_chapter', args: initial },
    { name: 'submit_chapter', args: initial },
    { name: 'submit_chapter', args: revised },
    { name: 'evaluate_chapter', args: revised },
    { name: 'submit_chapter', args: revised },
  ]
  const evaluatorDrafts: string[] = []
  let firstVersion: string | undefined
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const messages = JSON.stringify(options.messages)
      if (messages.includes('你是章节评估 Agent')) {
        assert.deepEqual(options.messages.map(message => message.role), ['system', 'user'])
        assert.equal(options.tools?.length ?? 0, 0)
        assert.match(messages, /守卫点亮了城门上的灯/)
        assert.match(messages, /他们已经走了一夜/)
        const expected = evaluatorDrafts.length === 0 ? initial : revised
        const prompt = options.messages.find(message => message.role === 'user')?.content[0]
        assert.equal(prompt?.type, 'text')
        assert.deepEqual(JSON.parse(prompt.text).draft, expected)
        evaluatorDrafts.push(expected.body)
        const issue = expected === initial ? { line: 1, problem: '素材中守卫没有开门', blocking: true } : { line: 2, problem: '灯火出现可衔接商队视角' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: JSON.stringify({ issues: [issue] }) } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      assert.deepEqual(options.tools?.map(tool => tool.name), ['read_novel_workspace', 'submit_chapter', 'evaluate_chapter'])
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      const call = calls[results.length]
      if (call) {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `chapter-${results.length}` as ToolCallId,
          name: call.name, arguments: JSON.stringify(call.args) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      assert.deepEqual(results.map(item => item.isError), [false, false, true, false, true, true, false, false])
      assert.match(JSON.stringify(results[0]), /守卫点亮了城门上的灯/)
      assert.match(JSON.stringify(results[1]), /他们已经走了一夜/)
      assert.match(JSON.stringify(results[3]), /素材中守卫没有开门/)
      assert.match(JSON.stringify(results[4]), /阻碍阅读的连贯性问题/)
      assert.match(JSON.stringify(results[5]), /当前稿件版本尚未评估/)
      assert.match(JSON.stringify(results[6]), /灯火出现可衔接商队视角/)
      firstVersion = JSON.stringify(results[3]).match(/[a-f0-9]{64}/)?.[0]
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixed', adapter }))
  const draft = await generateNovelChapterDraft(workspace, selection)
  assert.deepEqual(evaluatorDrafts, [initial.body, revised.body])
  assert.ok(firstVersion)
  assert.notEqual(draft.evaluation.draftVersion, firstVersion)
  assert.deepEqual(draft.evaluation.issues, [{ line: 2, problem: '灯火出现可衔接商队视角' }])
  assert.deepEqual(await workspace.chapters.list(), [first])
  await assert.rejects(workspace.chapters.save(initial, draft.evaluation), /评估版本与待保存稿件不一致/)
  const second = await workspace.chapters.save(draft, draft.evaluation)
  assert.equal(first.path, 'chapters/第001章-夜路.md')
  assert.equal(second.path, 'chapters/第002章-灯火.md')
  assert.equal(second.reportPath, 'chapters/第002章-灯火.evaluation.md')
  const reopened = await openNovelWorkspace(options)
  assert.deepEqual(await reopened.chapters.list(), [first, second])
  assert.deepEqual(await reopened.chapters.read(first.id), { entry: first, body: '他们已经走了一夜。\n', report: '开场明确。\n' })
  const saved = await reopened.chapters.read(second.id)
  assert.equal(saved.body, `${draft.body}\n`)
  assert.ok(saved.report)
  assert.ok(saved.report.includes(draft.evaluation.draftVersion))
  assert.match(saved.report, /第 2 行：灯火出现可衔接商队视角/)
  assert.deepEqual(await reopened.chapters.inspect(), { chapters: [first, second], pending: null, issues: [] })
})
