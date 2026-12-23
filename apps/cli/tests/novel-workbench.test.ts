import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import configured = require('@fly-novel/agents/model')
import { runNovelWorkbench } from '../src/novel-workbench-cli.js'
import { openNovelWorkbench } from '@fly-novel/workbench'
import { fixture, settleStory } from '@fly-novel/novel-writing/testing/workspace'

function end(text: string): StreamChunk {
  return { type: 'block-end', index: 0, block: { type: 'text', text } }
}

function call(name: string, args: unknown): StreamChunk {
  return { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'workbench-call' as ToolCallId,
    name, arguments: JSON.stringify(args) } }
}

function mockModel(t: TestContext) {
  let evaluated = 0
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const names = options.tools?.map(tool => tool.name) ?? []
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      if (names.includes('create_novel')) {
        assert.deepEqual([...names].sort(), ['create_chapters', 'create_novel', 'read_novel'])
        const prompt = options.messages.find(message => message.role === 'user')?.content[0]
        assert.equal(prompt?.type, 'text')
        const request = JSON.parse(prompt.text)
        if (!results.length) {
          yield call(request.name, request.args)
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        const result = results[0]!
        assert.equal(result.isError, request.error === true)
        const content = result.content[0]
        assert.equal(content?.type, 'text')
        yield end(content.text)
      } else if (names.includes('submit_title') && !results.length) {
        yield call('submit_title', { title: '城门以北' })
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      } else if (names.includes('submit_synopsis') && !results.length) {
        yield call('submit_synopsis', { synopsis: '商队在北门前等候。' })
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      } else if (names.includes('evaluate_chapter') && results.length < 2) {
        assert.ok(results.every(result => !result.isError))
        yield call(results.length ? 'submit_chapter' : 'evaluate_chapter', { title: '第一盏灯', body: '守卫举起了灯。' })
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      } else if (!names.length) {
        assert.match(JSON.stringify(options.messages), /商队抵达城门/)
        evaluated++
        yield end('{"issues":[]}')
      } else if (names.includes('submit_chapter_styles') && !results.length) {
        yield call('submit_chapter_styles', { styles: ['简洁白描', '悬疑节奏'] })
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      } else {
        assert.ok(results.every(result => !result.isError))
        yield end('已提交')
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixed', adapter }))
  return () => evaluated
}

test('终端和操作 Agent 交叉创建、确认、推进和读取同一份小说资料', async t => {
  const protagonist = { id: randomUUID(), name: '陆霜' }
  const { first, second, worldDeliveryPath, storyRunDirectory } = await fixture(t, [protagonist])
  await settleStory(storyRunDirectory)
  const evaluations = mockModel(t)
  async function run(novelDirectory: string, ...args: string[]) {
    const output: string[] = []
    const exit = await runNovelWorkbench([novelDirectory, worldDeliveryPath, storyRunDirectory, ...args],
      { out: text => output.push(text), progress() {} })
    assert.equal(exit, 0)
    assert.equal(output.length, 1)
    return output[0]!
  }
  const agent = (directory: string, name: string, args: object = {}, error = false) =>
    run(directory, 'agent', JSON.stringify({ name, args, error }))

  assert.deepEqual(JSON.parse(await run(first, 'status')), { status: 'uncreated' })
  assert.match(await agent(first, 'create_novel', { novelDirectory: second }, true), /novelDirectory/)
  assert.deepEqual(JSON.parse(await run(second, 'status')), { status: 'uncreated' })
  assert.equal(JSON.parse(await agent(first, 'create_novel')).status, 'created')
  assert.equal(JSON.parse(await run(first, 'status')).title, '城门以北')

  const batch = JSON.parse(await run(first, 'prepare'))
  assert.equal(batch.chapterCount, 1)
  assert.equal(JSON.parse(await agent(first, 'create_chapters', { batchId: batch.id })).status, 'awaiting-confirmation')
  const assumed = JSON.parse(await agent(first, 'read_novel', { batchId: batch.id }))
  assert.deepEqual(assumed.styles, batch.styles)
  assert.equal(assumed.deadline, batch.deadline)
  assert.equal(JSON.parse(await run(first, 'confirm', batch.id, '--protagonist', protagonist.id, '--style', '悬疑节奏')).status, 'ready')
  const completed = JSON.parse(await agent(first, 'create_chapters', { batchId: batch.id }))
  assert.equal(completed.status, 'completed')
  const [entry] = completed.completedChapters
  assert.deepEqual(JSON.parse(await run(first, 'list')), [entry])
  const humanText = await run(first, 'read', entry.id)
  const agentRead = JSON.parse(await agent(first, 'read_novel', { chapterId: entry.id }))
  assert.equal(humanText, [entry.title, agentRead.body.trimEnd(), agentRead.report.trimEnd()].join('\n\n'))
  assert.match(agentRead.report, /稿件版本：/)

  assert.equal(JSON.parse(await run(second, 'create')).status, 'created')
  const secondBatch = JSON.parse(await agent(second, 'create_chapters', { chapterCount: 1 }))
  await run(second, 'confirm', secondBatch.id, '--protagonist', protagonist.id, '--style', '简洁白描')
  assert.equal(JSON.parse(await run(second, 'advance', secondBatch.id)).status, 'completed')
  assert.equal(JSON.parse(await agent(second, 'read_novel')).chapters.length, 1)
  assert.equal(evaluations(), 2)
  assert.match(await agent(second, 'read_novel', { chapterId: entry.id }, true), /未登记/)
})

test('取消操作 Agent 的创建任务会取消嵌套写作 Agent，小说仍可重新打开', { timeout: 5000 }, async t => {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  let notifyEntered!: () => void
  const entered = new Promise<void>(resolve => { notifyEntered = resolve })
  let nestedAborted = false
  const controller = new AbortController()
  t.after(() => controller.abort())
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      if (options.tools?.some(tool => tool.name === 'create_novel')) {
        yield call('create_novel', {})
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      assert.ok(options.tools?.some(tool => tool.name === 'submit_title'))
      const signal = options.signal
      assert.ok(signal)
      notifyEntered()
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      nestedAborted = true
      signal.throwIfAborted()
    }
  }()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixed', adapter }))
  const operation = runNovelWorkbench([first, worldDeliveryPath, storyRunDirectory, 'agent', '创建小说'],
    { out() {}, progress() {} }, controller.signal)
  const cancelled = assert.rejects(operation, /取消|abort/i)
  await entered
  controller.abort(new Error('用户取消'))
  await cancelled
  assert.ok(nestedAborted)
  assert.deepEqual(await (await openNovelWorkbench(options)).readNovel(), { status: 'uncreated' })
})
