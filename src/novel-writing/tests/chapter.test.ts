import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs = require('node:fs/promises')
import { join } from 'node:path'
import { test } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import configured = require('../../app/call-llm.js')
import { generateNovelChapterDraft, openNovelWorkspace, readChapterMaterial } from '../../app/novel-writing.js'
import { fixture, settleStory } from './workspace-fixture.js'
import type { TestContext } from 'node:test'

async function chapterFixture(t: TestContext) {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  const workspace = await openNovelWorkspace(options)
  await workspace.initializeNovel(async () => ({ title: '城门以北', synopsis: '入夜前最后一辆马车赶来。' }))
  return { options, workspace }
}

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

test('Windows 短暂占用章节目录文件时重试原子替换', { skip: process.platform !== 'win32' }, async t => {
  const { options, workspace } = await chapterFixture(t)
  const contents = join(options.novelDirectory, 'contents.json')
  const original = await fs.readFile(contents, 'utf8')
  const rename = fs.rename
  let blocked = false
  const mock = t.mock.method(fs, 'rename', async (source: string, target: string) => {
    assert.equal(target, contents)
    if (!blocked) {
      blocked = true
      assert.equal(await fs.readFile(contents, 'utf8'), original)
      throw Object.assign(new Error('测试模拟文件短暂占用'), { code: 'EPERM' })
    }
    await rename(source, target)
  })
  const chapter = await workspace.chapters.save({ title: '北门', body: '守卫推开了城门。' })
  assert.equal(mock.mock.callCount(), 2)
  assert.deepEqual(await workspace.chapters.inspect(), { chapters: [chapter], pending: null, issues: [] })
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
  await fs.writeFile(path, '{"formatVersion":3,"chapters":[]}')
  await assert.rejects(workspace.chapters.list(), /章节目录格式无效/)
  await fs.writeFile(path, JSON.stringify({ formatVersion: 1, chapters: [{ id: randomUUID(), title: '标题', path: 'synopsis.md', reportPath: null }] }))
  await assert.rejects(workspace.chapters.list(), /章节文件路径与 ID 或章序不匹配/)
})

test('旧 UUID 文件仍可读取，继续写作沿用目录章序并清理标题中的文件名非法字符', async t => {
  const { options, workspace } = await chapterFixture(t)
  const id = randomUUID()
  const legacy = { id, title: '旧章', path: `chapters/${id}.md`, reportPath: null }
  await workspace.createNovelFile(legacy.path, '旧章正文。\n')
  await fs.writeFile(join(options.novelDirectory, 'contents.json'), JSON.stringify({ formatVersion: 1, chapters: [legacy] }))
  assert.equal((await workspace.chapters.read(id)).body, '旧章正文。\n')
  const next = await workspace.chapters.save({ title: '北门：河/堤?', body: '新章正文。' })
  assert.equal(next.path, 'chapters/第002章-北门：河 堤.md')
  const reopened = await openNovelWorkspace(options)
  assert.deepEqual(await reopened.chapters.list(), [legacy, next])
  assert.equal(JSON.parse(await reopened.readNovelFile('contents.json')).formatVersion, 2)
})

test('阻止把 Markdown 分隔线作为章节正文保存', async t => {
  const { workspace } = await chapterFixture(t)
  await assert.rejects(workspace.chapters.save({ title: '过渡', body: '顾潮下城。\n\n---\n\n议厅开了门。' }), /不能使用分隔线/)
  assert.deepEqual(await workspace.chapters.list(), [])
})
