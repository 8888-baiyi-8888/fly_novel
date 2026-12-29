import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs = require('node:fs/promises')
import { join } from 'node:path'
import { test } from 'node:test'
import { chapterDraftVersion, openNovelWorkspace } from '@fly-novel/novel-writing'
import { chapterFixture } from '@fly-novel/novel-writing/testing/workspace'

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
  assert.ok(mock.mock.callCount() > 1)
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

test('空章独立追加，拒绝空白 AI 正文、无效标题和损坏的重试目标', async t => {
  const { workspace, options } = await chapterFixture(t)
  const { chapters } = workspace
  const id = randomUUID()
  for (const invalid of ['', '　 ', '甲\n乙', '字'.repeat(66), '\ud800']) await assert.rejects(chapters.appendBlank(id, invalid))
  await assert.rejects(chapters.save({ title: '初雪', body: ' ' }))
  assert.equal(await chapters.appendBlank(id, ' 初雪 '), 1)
  assert.equal(await chapters.appendBlank(id, '初雪'), 1)
  await assert.rejects(chapters.appendBlank(id, '初夏'), /标识已占用/)
  assert.equal(await chapters.appendBlank(randomUUID(), '初雪'), 2)
  const item = await chapters.read(id)
  assert.equal(item.body, '')
  assert.equal(item.report, null)
  assert.equal(item.entry.id, id)
  assert.equal(item.entry.reportPath, null)
  const draftVersion = chapterDraftVersion({ title: item.entry.title, body: item.body })
  await assert.rejects(chapters.saveReview(id, { draftVersion, issues: [] }), /空白章节/)
  assert.equal(await chapters.hasReview(id), false)
  assert.equal(await chapters.hasPending(), false)
  const dir = join(options.novelDirectory, 'chapters')
  assert.equal((await fs.readdir(dir)).length, 2)
  await fs.unlink(join(options.novelDirectory, item.entry.path))
  await assert.rejects(chapters.appendBlank(id, '初雪'), /ENOENT/)
  await assert.rejects(chapters.appendBlank(randomUUID(), '第三章'), /ENOENT/)
  assert.equal((await chapters.list()).length, 2)
})

test('空章目录替换中断保留现场，重开不把残留正文视为已成功追加', async t => {
  const { workspace, options } = await chapterFixture(t)
  const id = randomUUID()
  const blocked = t.mock.method(fs, 'rename', async () => { throw new Error('中断') })
  await assert.rejects(workspace.chapters.appendBlank(id, '开端'), /中断/)
  blocked.mock.restore()
  const { chapters } = await openNovelWorkspace(options)
  assert.deepEqual(await chapters.list(), [])
  assert.ok(await chapters.hasPending())
  assert.equal((await chapters.inspect()).pending?.id, id)
  await assert.rejects(chapters.appendBlank(id, '开端'), /中断记录/)
  assert.deepEqual(await chapters.list(), [])
})

test('目录已提交但清理中断时拒写，核对并保留现场后原请求只确认已登记章', async t => {
  const { workspace, options } = await chapterFixture(t)
  const id = randomUUID()
  const pending = join(options.novelDirectory, 'chapters', '.pending.json')
  const unlink = fs.unlink
  const blocked = t.mock.method(fs, 'unlink', async (file: string) => {
    if (file === pending) throw new Error('清理中断')
    return unlink(file)
  })
  await assert.rejects(workspace.chapters.appendBlank(id, '开端'), /清理中断/)
  blocked.mock.restore()
  const { chapters } = await openNovelWorkspace(options)
  const evidence = await chapters.inspect()
  assert.equal(evidence.chapters.length, 1)
  assert.deepEqual(evidence.pending, evidence.chapters[0])
  assert.deepEqual(evidence.issues.map(issue => issue.path), ['chapters/.pending.json'])
  assert.equal((await chapters.read(id)).body, '')
  await assert.rejects(chapters.appendBlank(id, '开端'), /中断记录/)
  await assert.rejects(chapters.appendBlank(randomUUID(), '新章'), /中断记录/)
  // 仅在独占的测试副本模拟人工核实后封存日志，业务代码不推断写入者是否已退出。
  await fs.rename(pending, pending + '.verified')
  assert.equal(await chapters.appendBlank(id, '开端'), 1)
  assert.deepEqual(await chapters.list(), evidence.chapters)
  assert.equal(await chapters.appendBlank(randomUUID(), '新章'), 2)
})
