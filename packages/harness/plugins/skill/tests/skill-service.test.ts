import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SkillService, type SkillDefinition, type SkillProvider } from '@fly-novel/skill'

const signal = new AbortController().signal
const definition = (name: string, provider: string): SkillDefinition => ({
  name, description: '用途', provider, invocation: { modelInvocable: true, userInvocable: true },
  content: '正文', resourceBase: { kind: 'directory', path: '/example' },
})
const provider = (name: string, items: readonly SkillDefinition[]): SkillProvider => ({
  name,
  list: async () => items,
  get: async (item) => {
    const result = items.find(value => value.name === item)
    if (!result) throw new Error('不存在')
    return result
  },
})

test('服务注册来源，按名称查询，并拒绝重名与不完整结果', async () => {
  const service = new SkillService()
  const unregister = service.registerProvider(provider('one', [definition('alpha', 'one')]))
  assert.throws(() => service.registerProvider(provider('one', [])), /已注册/)
  const unregisterOther = service.registerProvider(provider('two', [definition('beta', 'two')]))
  assert.deepEqual((await service.list('.', signal)).map(item => item.name), ['alpha', 'beta'])
  assert.equal((await service.get('beta', '.', signal))?.content, '正文')
  assert.equal(await service.get('missing', '.', signal), undefined)
  unregisterOther()
  const conflict = service.registerProvider(provider('two', [definition('alpha', 'two')]))
  await assert.rejects(service.list('.', signal), /同名冲突/)
  conflict()
  const broken = service.registerProvider({ name: 'broken', list: async () => { throw new Error('读取失败') }, get: async () => definition('x', 'broken') })
  await assert.rejects(service.list('.', signal), /读取失败/)
  broken()
  unregister(); unregister()
  assert.deepEqual(await service.list('.', signal), [])
  service.dispose(); service.dispose()
  await assert.rejects(service.list('.', signal), /已关闭/)
})

test('查询期间注销来源不会返回过时结果', async () => {
  const service = new SkillService()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const unregister = service.registerProvider({ name: 'slow', list: async () => { await pending; return [] }, get: async () => definition('x', 'slow') })
  const query = service.list('.', signal)
  unregister()
  release()
  await assert.rejects(query, /发生变化/)
  service.dispose()
})
