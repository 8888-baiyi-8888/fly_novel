import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { bootstrapAgents } from '../core/bootstrap.js'
import { createTestAgent, withAgentLoop } from './agent-loop-fixtures.js'

const signal = new AbortController().signal

test('Skill 插件在各 Agent 中装配并随 Agent 销毁清理', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'fly-skill-plugin-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'skills')
  await mkdir(join(root, 'alpha'), { recursive: true })
  await writeFile(join(root, 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: 用途\n---\n正文')
  const framework = await bootstrapAgents()
  try {
    assert.ok(framework.plugins.get('skills'))
    assert.ok(framework.plugins.get('skill-filesystem'))
    framework.presets.register({
      id: 'skill-plugin-test', version: '1', role: 'character',
      plugins: withAgentLoop([{ pluginId: 'skills' }, { pluginId: 'skill-filesystem' }]),
    })
    const pluginConfigs = { 'skill-filesystem': { root } }
    const first = await createTestAgent(framework, { id: 'skill-a', presetId: 'skill-plugin-test', pluginConfigs })
    const second = await createTestAgent(framework, { id: 'skill-b', presetId: 'skill-plugin-test', pluginConfigs })
    const skills = first.context.get('skills')
    const other = second.context.get('skills')
    assert.ok(skills)
    assert.ok(other)
    assert.notEqual(skills, other)
    assert.equal((await skills.get('alpha', base, signal))?.content, '正文')
    await framework.manager.dispose('skill-a')
    await assert.rejects(skills.list(base, signal), /已关闭/)
    assert.equal((await other.list(base, signal))[0]?.name, 'alpha')
  } finally {
    await framework.manager.disposeAll()
  }
})
