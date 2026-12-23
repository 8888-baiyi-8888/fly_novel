import assert from 'node:assert/strict'
import { link, readFile, readdir, rmdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { openNovelWorkspace } from '@fly-novel/novel-writing'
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
