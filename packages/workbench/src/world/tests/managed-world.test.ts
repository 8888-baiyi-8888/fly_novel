import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { ManagedWorldStorage, WorldConflict } from '../world-storage.js'
import { WebWorldInitialization } from '../world-initialization.js'

test('空白世界可重开，构想补录互斥，初始化在写任务前核验', async t => {
  const tmp = join(process.cwd(), 'tmp')
  await mkdir(tmp, { recursive: true })
  const root = await realpath(await mkdtemp(join(tmp, 'world-empty-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storage = new ManagedWorldStorage(root)
  await assert.rejects(storage.create('  '))
  const world = await storage.create('  雾港 ')
  assert.equal(world.name, '雾港')
  assert.equal(world.formatVersion, 2)
  const reopened = new ManagedWorldStorage(root)
  const entry = await reopened.get(world.id)
  assert.deepEqual(entry?.value, world)
  assert.ok(entry)
  assert.deepEqual(await reopened.create(world.name, '', world.id), world)
  await assert.rejects(reopened.create('另一个世界', '', world.id), WorldConflict)
  assert.equal((await reopened.summaries()).worlds.length, 1)
  const web = new WebWorldInitialization(reopened, { generate: 1000, discuss: 1000 })
  assert.throws(() => web.start(entry, { action: 'generate' }), /构想/)
  assert.equal(web.running(world.id), false)
  await web.close()
  const results = await Promise.allSettled(['云海', '潮汐'].map(idea => reopened.supplyIdea(world.id, idea)))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal((await storage.get(world.id))?.value.idea, '云海')
  await assert.rejects(storage.supplyIdea(world.id, '改写'), WorldConflict)
  const file = join(entry.directory, 'web.json')
  for (const formatVersion of [1, 99]) {
    const json = JSON.stringify({ ...world, formatVersion, idea: '原构想' })
    await writeFile(file, json)
    if (formatVersion === 1) assert.equal((await storage.get(world.id))?.value.idea, '原构想')
    else {
      await assert.rejects(storage.get(world.id))
      assert.equal((await storage.summaries()).issues.length, 1)
    }
    await assert.rejects(storage.supplyIdea(world.id, '误写'))
    await assert.rejects(storage.create(world.name, '', world.id))
    assert.equal(await readFile(file, 'utf8'), json)
  }
})
