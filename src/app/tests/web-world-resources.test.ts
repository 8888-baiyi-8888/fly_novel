import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixture } from '../../novel-writing/tests/workspace-fixture.js'
import { openWorldResources } from '../web/world-resources.js'

test('目录和详情只读取指定世界交付，且相同资料目标的链接不能跨世界复用', async t => {
  const sample = await fixture(t, [{ id: randomUUID(), name: '测试人物' }])
  const snapshot = await readFile(sample.worldDeliveryPath, 'utf8')
  const otherWorldDelivery = join(sample.second, 'other-world.json')
  await writeFile(otherWorldDelivery, snapshot.replaceAll('"test-world"', '"other-world"'))
  const bindings = [{ deliveryPath: sample.worldDeliveryPath }, { deliveryPath: otherWorldDelivery }]
  const first = await openWorldResources(bindings, 'test-world')
  const second = await openWorldResources(bindings, 'other-world')
  assert.ok(first)
  assert.ok(second)
  const person = first.catalog.categories.find(category => category.id === 'characters')?.resources[0]
  assert.ok(person)
  assert.equal(person.title, '测试人物')
  assert.ok(!('content' in person))
  assert.match(first.resources.get(person.id)?.readingText ?? '', /测试角色正文/)
  assert.ok(!second.resources.has(person.id))
  assert.equal(await openWorldResources(bindings, 'unbound-world'), undefined)
  assert.equal(await readFile(sample.worldDeliveryPath, 'utf8'), snapshot)
})
