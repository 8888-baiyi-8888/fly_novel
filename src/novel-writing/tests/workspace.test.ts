import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rm, rmdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import fs = require('node:fs/promises')
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import configured = require('../../app/call-llm.js')
import { createWriterAgent } from '../../app/agents/writer.js'
import { createNovel, generateNovelSynopsis, openNovelWorkspace, readNovelSynopsis } from '../../app/novel-writing.js'

async function fixture(t: TestContext) {
  const tmp = join(await realpath('.'), 'tmp')
  await mkdir(tmp, { recursive: true })
  const root = await mkdtemp(join(tmp, 'novel-workspace-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const first = join(root, 'first')
  const second = join(root, 'second')
  const storyRunDirectory = join(root, 'story')
  const worldDeliveryPath = join(root, 'world.json')
  await Promise.all([first, second, join(storyRunDirectory, 'plans'), join(storyRunDirectory, 'stories')].map(path => mkdir(path, { recursive: true })))
  const id = randomUUID()
  const reviewId = randomUUID()
  const taskId = randomUUID()
  const createdAt = new Date().toISOString()
  const content = '城墙向北延伸。'
  const digest = createHash('sha256').update(content).digest('hex')
  const worldId = 'test-world'
  await writeFile(worldDeliveryPath, JSON.stringify({
    formatVersion: 1, id, worldId, taskId, reviewId, reviewVersion: '1', createdAt, deferredCandidateIds: [], acknowledgedUncovered: [],
    review: { formatVersion: 1, id: reviewId, worldId, taskId, judgmentId: randomUUID(), createdAt,
      requestDigest: digest, discoveryDigest: digest, discovery: {}, judgmentVersion: '1',
      artifacts: [{ target: { kind: 'situation-start' }, version: '1', content, digest }], deferred: [], reportIds: [], uncovered: [], notes: [] },
  }))
  return { first, second, storyRunDirectory, worldDeliveryPath, content }
}

test('两个小说目录共享只读来源，文件创建和状态相互独立', async t => {
  const { first, second, worldDeliveryPath, storyRunDirectory, content } = await fixture(t)
  const options = { worldDeliveryPath, storyRunDirectory }
  const original = await readFile(worldDeliveryPath)
  const a = await openNovelWorkspace({ ...options, novelDirectory: first })
  const b = await openNovelWorkspace({ ...options, novelDirectory: second })
  assert.equal(a.state.status, 'uncreated')
  assert.deepEqual(await a.readWorld(), await b.readWorld())
  assert.equal((await a.readWorld()).artifacts[0]?.content, content)
  assert.deepEqual(await a.readSettledStories(), [])
  const metadata = JSON.stringify({ formatVersion: 1, title: '北城', cover: null })
  const writes = await Promise.allSettled([a.createNovelFile('novel.json', metadata), a.createNovelFile('novel.json', metadata)])
  assert.equal(writes.filter(write => write.status === 'fulfilled').length, 1)
  assert.deepEqual(await readdir(first), ['novel.json'])
  assert.deepEqual(await readdir(second), [])
  assert.deepEqual((await openNovelWorkspace({ ...options, novelDirectory: first })).state, { status: 'existing', title: '北城', cover: null })
  assert.equal((await openNovelWorkspace({ ...options, novelDirectory: second })).state.status, 'uncreated')
  await assert.rejects(a.createNovelFile('../second/novel.json', metadata), /相对文件路径/)
  await assert.rejects(a.readNovelFile(worldDeliveryPath), /相对文件路径/)
  await symlink(second, join(first, 'linked'), 'junction')
  await assert.rejects(a.createNovelFile('linked/novel.json', metadata), /须使用真实目录/)
  await link(worldDeliveryPath, join(first, 'linked.json'))
  await assert.rejects(a.readNovelFile('linked.json'), /硬链接/)
  assert.deepEqual(await readFile(worldDeliveryPath), original)
  assert.deepEqual(await readdir(second), [])
})

test('已绑定来源失效时报告具体来源和路径', async t => {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  const workspace = await openNovelWorkspace(options)
  await writeFile(join(first, 'novel.json'), '{"formatVersion":2}')
  await assert.rejects(openNovelWorkspace(options), err => err instanceof Error && err.message.includes(join(first, 'novel.json')))
  await unlink(worldDeliveryPath)
  await assert.rejects(workspace.readWorld(), err => err instanceof Error &&
    err.message.includes('世界初始化交付') && err.message.includes(worldDeliveryPath))
  const stories = join(storyRunDirectory, 'stories')
  await rmdir(stories)
  await assert.rejects(workspace.readSettledStories(), err => err instanceof Error &&
    err.message.includes('故事演绎运行目录') && err.message.includes(stories))
})

test('写作 Agent 可自行调用当前工作区的读取工具', async t => {
  const { first, second, worldDeliveryPath, storyRunDirectory, content } = await fixture(t)
  const options = { worldDeliveryPath, storyRunDirectory }
  const workspace = await openNovelWorkspace({ ...options, novelDirectory: first })
  const other = await openNovelWorkspace({ ...options, novelDirectory: second })
  await other.createNovelFile('synopsis.md', '另一本小说的简介')
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.deepEqual(options.tools?.map(tool => tool.name), ['read_novel_workspace'])
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      if (!results.length) {
        for (const [index, args] of [{ source: 'world', item: '0' }, { source: 'novel', item: '../second/synopsis.md' }].entries()) {
          yield { type: 'block-end', index, block: { type: 'tool-call', id: `read-${index}` as ToolCallId,
            name: 'read_novel_workspace', arguments: JSON.stringify(args) } }
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else {
        assert.equal(results.length, 2)
        assert.equal(results[0]?.isError, false)
        assert.ok(JSON.stringify(results[0]).includes(content))
        assert.equal(results[1]?.isError, true)
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '已读' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
  }()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixed', adapter }))
  const agent = await createWriterAgent(workspace)
  t.after(() => agent.dispose())
  assert.equal((await agent.run({ prompt: '读取当前小说工作区的素材。' })).content, '已读')
})

test('给定书名后可独立生成简介，并读取已保存的 Markdown 简介', async t => {
  const { first, worldDeliveryPath, storyRunDirectory, content } = await fixture(t)
  const workspace = await openNovelWorkspace({ novelDirectory: first, worldDeliveryPath, storyRunDirectory })
  const existing = '旧简介正文。\n\n第二段。\n'
  await workspace.createNovelFile('synopsis.md', existing)
  const synopsis = '城墙尽头，商队在入夜前找到一扇门。\n\n门后有人等了他们十年。'
  const calls = [
    { name: 'read_novel_workspace', args: { source: 'world', item: '0' } },
    { name: 'submit_synopsis', args: { synopsis: ' \n ' } },
    { name: 'submit_synopsis', args: { synopsis: ` ${synopsis}\n` } },
  ]
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.deepEqual(options.tools?.map(tool => tool.name), ['read_novel_workspace', 'submit_synopsis'])
      const messages = JSON.stringify(options.messages)
      assert.match(messages, /北城寻门/)
      assert.match(messages, /你负责为当前小说撰写简介/)
      assert.doesNotMatch(messages, /你是小说章节正文写手/)
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      const call = calls[results.length]
      if (call) {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `synopsis-${results.length}` as ToolCallId,
          name: call.name, arguments: JSON.stringify(call.args) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      assert.deepEqual(results.map(result => result.isError), [false, true, false])
      assert.ok(JSON.stringify(results[0]).includes(content))
      assert.match(JSON.stringify(results[1]), /简介不能为空/)
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  t.mock.method(configured, 'loadConfiguredAdapter', async () => ({ provider: 'deepseek', model: 'fixed', adapter }))
  assert.equal(await generateNovelSynopsis(workspace, ' 北城寻门 '), synopsis)
  assert.equal(await readNovelSynopsis(workspace), existing)
  assert.deepEqual(await readdir(first), ['synopsis.md'])
})

test('简介生成错误能区分原因并保留已有资料', async t => {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const workspace = await openNovelWorkspace({ novelDirectory: first, worldDeliveryPath, storyRunDirectory })
  const metadata = '{"formatVersion":1,"title":"北城","cover":null}\n'
  const synopsis = '已有简介。\n'
  await workspace.createNovelFile('novel.json', metadata)
  await workspace.createNovelFile('synopsis.md', synopsis)
  for (const { kind, message } of [
    { kind: 'empty', message: /简介生成失败：提交的简介为空/ },
    { kind: 'missing', message: /简介生成失败：写作 Agent 未通过 submit_synopsis/ },
    { kind: 'provider', message: /简介生成失败：供应商配置不可用/ },
  ]) {
    await t.test(kind, async st => {
      const adapter = new class extends LlmAdapter {
        override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
          const result = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))[0]
          if (kind === 'empty' && !result) {
            yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'empty-synopsis' as ToolCallId,
              name: 'submit_synopsis', arguments: '{"synopsis":""}' } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '聊天回复中的简介。' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }()
      const load = st.mock.method(configured, 'loadConfiguredAdapter', async () => {
        if (kind === 'provider') throw new Error('供应商配置不可用')
        return { provider: 'deepseek', model: 'fixed', adapter }
      })
      await assert.rejects(generateNovelSynopsis(workspace, '  '), /简介生成失败：书名不能为空/)
      assert.equal(load.mock.callCount(), 0)
      await assert.rejects(generateNovelSynopsis(workspace, '北城'), message)
      assert.equal(await workspace.readNovelFile('novel.json'), metadata)
      assert.equal(await readNovelSynopsis(workspace), synopsis)
      assert.deepEqual(await readdir(first), ['novel.json', 'synopsis.md'])
    })
  }
})

function stubNovelCreation(t: TestContext, failSynopsis = false) {
  const title = '城门以北'
  const synopsis = '夜幕将落，商队仍在寻路。'
  let taskIndex = 0
  const load = t.mock.method(configured, 'loadConfiguredAdapter', async () => {
    const kind = taskIndex++ % 2 === 0 ? 'title' : 'synopsis'
    return { provider: 'deepseek', model: 'fixed', adapter: new class extends LlmAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const tool = `submit_${kind}`
        assert.deepEqual(options.tools?.map(item => item.name), ['read_novel_workspace', tool])
        if (kind === 'synopsis') assert.match(JSON.stringify(options.messages), /城门以北/)
        const submitted = options.messages.some(message => message.content.some(block => block.type === 'tool-result'))
        if (!submitted && !(failSynopsis && kind === 'synopsis')) {
          yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: kind as ToolCallId,
            name: tool, arguments: JSON.stringify({ [kind]: kind === 'title' ? title : synopsis }) } }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '结束' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }() }
  })
  return { title, synopsis, load }
}

test('创建小说可重开读取书名、简介和空目录，并拒绝并发和重复创建', async t => {
  const { first, second, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  const a = await openNovelWorkspace(options)
  const b = await openNovelWorkspace(options)
  const { title, synopsis, load } = stubNovelCreation(t)
  const pending = createNovel(a)
  await assert.rejects(createNovel(b), /已有创建任务在运行/)
  assert.deepEqual(await pending, { status: 'created', title, synopsis, cover: null })
  const reopened = await openNovelWorkspace(options)
  assert.deepEqual(reopened.state, { status: 'existing', title, cover: null })
  assert.equal(await readNovelSynopsis(reopened), `${synopsis}\n`)
  assert.deepEqual(JSON.parse(await reopened.readNovelFile('contents.json')), { formatVersion: 1, chapters: [] })
  assert.deepEqual(await readdir(join(first, 'chapters')), [])
  const files = await readdir(first)
  assert.deepEqual(files, ['chapters', 'contents.json', 'novel.json', 'synopsis.md'])
  const before = await Promise.all(files.slice(1).map(file => readFile(join(first, file))))
  await assert.rejects(createNovel(a), /创建目标已有小说资料.*novel\.json/)
  assert.equal(load.mock.callCount(), 2)
  assert.deepEqual(await Promise.all(files.slice(1).map(file => readFile(join(first, file)))), before)
  assert.deepEqual(await readdir(second), [])
})

test('简介生成失败时尚无初始化写入', async t => {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  const workspace = await openNovelWorkspace(options)
  stubNovelCreation(t, true)
  await assert.rejects(createNovel(workspace), /简介生成失败/)
  assert.deepEqual(await readdir(first), [])
  assert.equal((await openNovelWorkspace(options)).state.status, 'uncreated')
})

test('保存中途失败保留已发布文件，重试指出冲突路径', async t => {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  const workspace = await openNovelWorkspace(options)
  const { synopsis, load } = stubNovelCreation(t)
  const chapters = join(first, 'chapters')
  const mkdirMock = t.mock.method(fs, 'mkdir', async (path: string) => {
    assert.equal(path, chapters)
    throw new Error('测试中断创建目录')
  })
  try {
    await assert.rejects(createNovel(workspace), error => error instanceof Error &&
      error.message.includes('创建小说保存失败') && error.message.includes(chapters) && error.message.includes('测试中断创建目录'))
  } finally {
    mkdirMock.mock.restore()
  }
  assert.deepEqual(await readdir(first), ['contents.json', 'synopsis.md'])
  assert.equal(await readNovelSynopsis(workspace), `${synopsis}\n`)
  const contents = await workspace.readNovelFile('contents.json')
  assert.equal((await openNovelWorkspace(options)).state.status, 'uncreated')
  await assert.rejects(createNovel(workspace), error => error instanceof Error &&
    error.message.includes(join(first, 'contents.json')) && error.message.includes(join(first, 'synopsis.md')))
  assert.equal(load.mock.callCount(), 2)
  assert.equal(await workspace.readNovelFile('contents.json'), contents)
})
