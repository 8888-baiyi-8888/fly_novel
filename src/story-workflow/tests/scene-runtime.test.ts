import assert from 'node:assert/strict'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@fly-novel/llm'
import { openSceneRuntime, runStoryTree } from '../../app/story-workflow.js'
import { createStoryScene, readStoryScene, type SceneRuntimeTask } from '../index.js'
import { achieved, leaf, ScriptedAdapter, setup, simulation } from '../legacy/tests/fixtures.js'

async function fixture(t: TestContext, adapter: LlmAdapter) {
  const { baseOptions, plan } = await setup(t, ['商队夜间抵达'])
  const sessionRoot = join(baseOptions.collaborationRoot, '..', 'scene-sessions')
  await mkdir(sessionRoot)
  const options = { adapter, provider: 'test', model: 'test', sessionRoot }
  const runtime = await openSceneRuntime(baseOptions, options)
  const story = (simulate: Parameters<typeof runStoryTree>[0]['simulate']) =>
    runStoryTree({ ...baseOptions, adapter: new ScriptedAdapter([...leaf('查看城门'), achieved]), simulate }, plan.id)
  return { runtime, story, baseOptions, options }
}

test('故事树启动独立场景导演，重开后读取初始设置、运行状态及独立 Session', async t => {
  const model = new ScriptedAdapter(['已了解城门情况', '已了解等候点情况'])
  const { runtime, story, baseOptions, options } = await fixture(t, model)
  const targets: SceneRuntimeTask[] = []
  const sessionIds: string[] = []
  await assert.rejects(story(async ({ runId, storyId }) => {
    for (const [index, situation] of ['城门已经关闭', '商队抵达等候点'].entries()) {
      const scene = await createStoryScene(baseOptions, runId, storyId, { order: index + 1, situation, preparation: '核对处境' })
      const target = { runId, storyId, sceneId: scene.sceneId }
      targets.push(target)
      assert.deepEqual(await runtime.inspect(target), { status: 'ready' })
      const returned = await runtime.run(target)
      sessionIds.push(returned.sessionId)
      assert.equal(returned.status, 'returned')
      assert.equal((await readStoryScene(baseOptions, runId, storyId, scene.sceneId)).status, 'pending')
    }
    return simulation
  }), /场景尚未结算/)
  assert.equal(targets.length, 2)
  assert.equal(new Set(sessionIds).size, 2)
  const reopened = await openSceneRuntime(baseOptions, options)
  for (const [index, target] of targets.entries()) {
    const view = await reopened.inspect(target)
    assert.equal(view.status, 'returned')
    assert.ok('context' in view)
    assert.equal(view.sessionId, sessionIds[index])
    assert.equal(view.context.setup.sceneId, target.sceneId)
    assert.equal(view.context.task.goal, '处理入城请求')
    const sessionDirectory = join(options.sessionRoot, `s-${Buffer.from(view.sessionId).toString('base64url')}`)
    const persisted = await readdir(sessionDirectory)
    const sessionPath = join(sessionDirectory, persisted[0]!)
    assert.match(await readFile(sessionPath, 'utf8'), /"type":"turn\/end"/)
    await assert.rejects(reopened.run(target), /已领取/)
  }
  assert.equal(model.requests.length, 2)
  assert.match(JSON.stringify(model.requests[0]?.messages), /当前场景的导演.*城门已经关闭/)
  assert.match(JSON.stringify(model.requests[1]?.messages), /商队抵达等候点/)
  assert.doesNotMatch(JSON.stringify(model.requests[1]?.messages), /已了解城门情况/)
})

test('同一场景跨运行入口只能领取一次，取消后保留现场', { timeout: 5000 }, async t => {
  let enter!: () => void
  const entered = new Promise<void>(resolve => { enter = resolve })
  let calls = 0
  class WaitingModel extends LlmAdapter {
    override async *stream({ signal }: GenerateOptions): AsyncIterable<StreamChunk> {
      calls++
      assert.ok(signal)
      enter()
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      yield { type: 'finish', reason: { kind: 'aborted', failure: { message: '取消', code: 'ABORTED' } } }
    }
  }
  const { runtime, story, baseOptions, options } = await fixture(t, new WaitingModel())
  const other = await openSceneRuntime(baseOptions, options)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const { sceneId } = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '商队在城门外', preparation: '观察城门' })
    const task = { runId, storyId, sceneId }
    const stop = new AbortController()
    const aborted = new Error('停止场景')
    const preCancelled = AbortSignal.abort(aborted)
    await assert.rejects(runtime.run(task, preCancelled), error => error === aborted)
    assert.deepEqual(await other.inspect(task), { status: 'ready' })
    const running = runtime.run(task, stop.signal)
    try {
      await entered
      const started = await other.inspect(task)
      assert.equal(started.status, 'started')
      await assert.rejects(other.run(task), /已领取/)
    } finally {
      stop.abort(aborted)
      await assert.rejects(running)
    }
    assert.equal((await other.inspect(task)).status, 'cancelled')
    await assert.rejects(other.run(task), /已领取/)
    return simulation
  }), /场景尚未结算/)
  assert.equal(calls, 1)
})

test('导演失败保留运行记录，已结算场景拒绝启动', async t => {
  const model = new ScriptedAdapter([])
  const { runtime, story, baseOptions } = await fixture(t, model)
  await assert.rejects(story(async ({ runId, storyId, recordSceneResult }) => {
    const first = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '城门已闭', preparation: '询问守卫' })
    await assert.rejects(runtime.run(first))
    assert.equal((await runtime.inspect(first)).status, 'failed')
    await assert.rejects(runtime.run(first), /已领取/)
    const second = await createStoryScene(baseOptions, runId, storyId, { order: 2, situation: '商队已离开', preparation: '查看位置' })
    await recordSceneResult(second.sceneId, { status: 'completed', simulation })
    await assert.rejects(runtime.run(second), /已有演绎记录/)
    return simulation
  }), /场景尚未结算/)
  assert.equal(model.requests.length, 1)
})
