import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { planetSchema, recommendPlanet } from '../planet.js'
import { ManagedWorldStorage, WorldConflict } from '../world-storage.js'

const style = { color: '#ab7c63', land: 44, cloud: 28, size: 95, ring: true, angle: -26 }
const appearance = { ...style, seed: 3278, longitude: 30, texture: Buffer.alloc(384 * 192 * 3, 157).toString('base64') }

test('外观校验、重读和补录保留像素，重试只接受同一份记录', async t => {
  const tmp = join(process.cwd(), 'tmp')
  await mkdir(tmp, { recursive: true })
  const root = await realpath(await mkdtemp(join(tmp, 'planet-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storage = new ManagedWorldStorage(root)
  for (const invalid of [{ seed: -1 }, { longitude: 181 }, { land: 101 }, { size: 3 }, { color: 'red' },
    { texture: 'file:///data' }, { texture: '!'.repeat(appearance.texture.length) }, { extra: true }]) {
    assert.equal(planetSchema.safeParse({ ...appearance, ...invalid }).success, false)
  }
  const world = await storage.create('晨曦', '', undefined, appearance)
  assert.equal(world.formatVersion, 3)
  const reopened = new ManagedWorldStorage(root)
  assert.deepEqual(await reopened.create('晨曦', '', world.id, appearance), world)
  await assert.rejects(reopened.create('晨曦', '', world.id, { ...appearance, ring: false }), WorldConflict)
  assert.equal((await reopened.summaries()).worlds.length, 1)
  await reopened.supplyIdea(world.id, '晨光笼罩山野')
  assert.deepEqual((await storage.get(world.id))?.value.appearance, appearance)
})

test('推荐替身只接收世界文本，拒绝错误、越界及夹带贴图的模型响应', async () => {
  const input = { name: '晨曦', idea: '山野', texture: '不发送' }
  const signal = new AbortController().signal
  assert.deepEqual(await recommendPlanet(input, signal, async options => {
    assert.equal(options.provider, 'deepseek')
    assert.equal(options.signal, signal)
    assert.doesNotMatch(JSON.stringify(options.messages), /不发送/)
    return JSON.stringify(style)
  }), style)
  for (const result of [null, '无结果', JSON.stringify({ ...style, angle: 98 }), JSON.stringify(appearance)]) {
    await assert.rejects(recommendPlanet(input, signal, async () => result))
  }
  await assert.rejects(recommendPlanet(input, signal, async () => { throw new Error('缺少配置') }), /缺少配置/)
  await assert.rejects(recommendPlanet(input, AbortSignal.abort(), async () => JSON.stringify(style)), /abort/i)
})
