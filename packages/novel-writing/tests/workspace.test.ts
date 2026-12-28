import assert from 'node:assert/strict'
import { link, readFile, readdir, rmdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { openNovelFiles, openNovelWorkspace, readSynopsis } from '@fly-novel/novel-writing'
import { fixture } from './workspace-fixture.js'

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

test('作品目录独立打开，未填简介与丢失、损坏分开处理，读权限不能发布文件', async t => {
  const { first } = await fixture(t)
  const files = await openNovelFiles(first, true)
  await files.createNovelFile('novel.json', JSON.stringify({ formatVersion: 1, title: '北城', cover: null }))
  await assert.rejects(readSynopsis(files), /synopsis.md/)
  await files.createNovelFile('synopsis.md', '')
  const reopened = await openNovelFiles(first, false)
  assert.equal(reopened.state.status, 'existing')
  assert.equal(await readSynopsis(reopened), '')
  await assert.rejects(reopened.createNovelFile('other.md', '不可写'), /只读/)
  await assert.rejects(reopened.initializeManualNovel('测试'), /只读/)
  await assert.rejects(reopened.initializeNovel(async () => assert.fail()), /只读/)
  for (const invalid of ['  ', Buffer.from([255])]) {
    await writeFile(join(first, 'synopsis.md'), invalid)
    await assert.rejects(readSynopsis(reopened), /简介|synopsis.md/)
  }
  assert.deepEqual(await readdir(first), ['novel.json', 'synopsis.md'])
})

test('仅手动建书允许空简介，AI 建书仍须提供非空简介', async t => {
  const { first } = await fixture(t)
  const files = await openNovelFiles(first, true)
  await assert.rejects(files.initializeNovel(async () => ({ title: '北城', synopsis: '  ' })), /简介不能为空/)
  await assert.rejects(files.initializeManualNovel('   '))
  assert.deepEqual(await readdir(first), [])
  await files.initializeManualNovel('北城')
  const reopened = await openNovelFiles(first, false)
  assert.equal(await readSynopsis(reopened), '')
  assert.deepEqual(await reopened.chapters.list(), [])
  await assert.rejects(files.initializeManualNovel('新书'), /已有小说资料/)
})
