import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import configured = require('@fly-novel/agents/model')
import { actionSchema, WebWorldInitialization } from '../web/world-initialization.js'
import { ManagedWorldStorage } from '../web/world-storage.js'

class ScriptedAdapter extends LlmAdapter {
  private called = false
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const tool = options.tools?.find(item => item.name === 'save_first_world_plan' || item.name === 'discussion_prepare')
    if (tool && !this.called) {
      this.called = true
      const input = tool.name === 'save_first_world_plan'
        ? { content: '城门全天开放。' } : { content: '城门入夜后关闭。', summary: '调整城门开放时间' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'web-test-call' as ToolCallId,
        name: tool.name, arguments: JSON.stringify(input) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已保存。' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

test('Web 初始化保留人工确认、发布和不可变交付的边界', { timeout: 45000 }, async t => {
  t.mock.method(configured, 'loadConfiguredAdapter', async (provider: string) => ({ provider, model: 'fixed', adapter: new ScriptedAdapter() }))
  const temp = join(process.cwd(), 'tmp')
  await mkdir(temp, { recursive: true })
  const root = await realpath(await mkdtemp(join(temp, 'fly-web-init-')))
  const storage = new ManagedWorldStorage(root)
  let web = new WebWorldInitialization(storage, { generate: 30000, discuss: 30000 })
  t.after(async () => { await web.close(); await rm(root, { recursive: true, force: true }) })
  const world = await storage.create('测试世界', '测试城门规则')
  const entry = await storage.get(world.id)
  assert.ok(entry)
  assert.equal((await storage.summaries()).worlds[0]?.deliveryId, undefined)

  async function execute(action: unknown, status = 'completed') {
    const command = actionSchema.parse(action)
    assert.equal(web.start(entry!, command), true)
    assert.equal(web.start(entry!, command), false)
    const deadline = Date.now() + 12000
    while (Date.now() < deadline) {
      const state = await web.state(entry!)
      if (state.operation?.status !== 'running') {
        assert.equal(state.operation?.status, status, state.operation?.messages.join('\n'))
        assert.ok('draft' in state)
        return state
      }
      await delay(40)
    }
    assert.fail('等待操作完成超时')
  }
  assert.equal(web.start(entry, { action: 'generate' }), true)
  assert.equal(web.cancel(world.id), true)
  while (web.running(world.id)) await delay(40)
  assert.equal((await web.state(entry)).operation?.status, 'cancelled')
  let state = await execute({ action: 'generate' })
  assert.ok(state.draft)
  assert.match(state.draft.artifacts[0]?.content ?? '', /全天开放/)
  assert.equal(state.confirmed, false)
  await execute({ action: 'confirm-draft', confirm: true, version: '过期版本' }, 'failed')
  await execute({ action: 'confirm-draft', confirm: true, version: state.draft.version })
  await execute({ action: 'prepare-delivery' })
  await web.close()
  web = new WebWorldInitialization(storage, { generate: 30000, discuss: 30000 })
  const resumed = await web.state(entry)
  assert.ok('delivery' in resumed && resumed.delivery)
  await execute({ action: 'complete-delivery', confirm: true, id: resumed.delivery.id, version: resumed.delivery.version,
    acknowledged: resumed.delivery.uncovered, deferred: [] })
  const [before] = await storage.deliveries(world.id, entry.directory)
  assert.ok(before)
  state = await execute({ action: 'discuss', prompt: '城门入夜后关闭' })
  assert.match(state.candidate?.content ?? '', /入夜后关闭/)
  assert.match(state.draft?.artifacts[0]?.content ?? '', /全天开放/)
  state = await execute({ action: 'check' })
  assert.ok(state.review)
  await execute({ action: 'publish', confirm: true, id: state.review.id, version: state.review.version,
    acknowledged: state.review.scopes.filter(scope => scope.status === 'uncovered').map(scope => ({ reportId: scope.reportId, scope: scope.name })) })
  state = await execute({ action: 'prepare-delivery' }, 'failed')
  assert.equal(state.confirmed, false)
  assert.ok(state.draft)
  await execute({ action: 'confirm-draft', confirm: true, version: state.draft.version })
  state = await execute({ action: 'prepare-delivery' })
  assert.ok(state.delivery)
  await execute({ action: 'complete-delivery', confirm: true, id: state.delivery.id, version: state.delivery.version,
    acknowledged: state.delivery.uncovered, deferred: [] })
  const [latest, original] = await storage.deliveries(world.id, entry.directory)
  assert.match(latest?.artifacts[0]?.content ?? '', /入夜后关闭/)
  assert.deepEqual(original, before)
})
