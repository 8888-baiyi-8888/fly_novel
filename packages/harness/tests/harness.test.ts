import assert from 'node:assert/strict'
import test from 'node:test'
import { createHarness, genericSubagentPreset, harnessPlugins } from '@fly-novel/harness'

test('通用 Harness 只注册通用预设，各框架独立管理实例', async t => {
  const first = await createHarness()
  const second = await createHarness()
  t.after(async () => {
    await first.manager.disposeAll()
    await second.manager.disposeAll()
  })
  assert.deepEqual(first.presets.list().map(preset => preset.id), ['generic-subagent'])
  first.presets.register({ ...genericSubagentPreset, id: 'local', role: 'standalone' })
  assert.throws(() => second.presets.get('local'), /local/)
  assert.equal(first.presets.get('local').role, 'standalone')
})

test('创建 Harness 时拒绝缺失的插件绑定', async () => {
  const plugins = harnessPlugins.filter(plugin => plugin.id !== 'session')
  await assert.rejects(createHarness([genericSubagentPreset], plugins), /session.*尚未注册/)
})
