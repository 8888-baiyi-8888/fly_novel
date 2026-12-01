import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import fsPromises = require('node:fs/promises')
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@fly-novel/llm'
import { createStoryScene, readStoryScene } from '../scene/story-scenes.js'
import { openSceneRuntime } from '../../app/story-workflow.js'
import type { SceneRuntimeTask } from '../scene/scene-runtime.js'
import { openStory } from '../story/story-query.js'
import { advanceStory, achieved, leaf, ScriptedAdapter, setup, simulation } from './story-fixtures.js'

async function fixture(t: TestContext, adapter: LlmAdapter) {
  const { baseOptions, plan } = await setup(t, ['商队夜间抵达'])
  const sessionRoot = join(baseOptions.collaborationRoot, '..', 'scene-sessions')
  await mkdir(sessionRoot)
  const options = { adapter, provider: 'test', model: 'test', sessionRoot }
  const runtime = await openSceneRuntime(baseOptions, options)
  const story = (simulate: Parameters<typeof advanceStory>[0]['simulate']) =>
    advanceStory({ ...baseOptions, adapter: new ScriptedAdapter([...leaf('查看城门'), achieved]), simulate }, plan.id)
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
    assert.deepEqual(await readdir(options.sessionRoot), [])
    const running = runtime.run(task, stop.signal)
    let sessionId: string
    try {
      await entered
      const started = await other.inspect(task)
      assert.equal(started.status, 'started')
      sessionId = started.sessionId
      await assert.rejects(other.run(task), /已领取/)
    } finally {
      stop.abort(aborted)
      await assert.rejects(running)
    }
    const reopened = await openSceneRuntime(baseOptions, options)
    const cancelled = await reopened.inspect(task)
    assert.equal(cancelled.status, 'cancelled')
    assert.equal(cancelled.sessionId, sessionId)
    await assert.rejects(reopened.run(task), /已领取/)
    return simulation
  }), /场景尚未结算/)
  assert.equal(calls, 1)
})

test('两个独立入口同时发布同一场景领取，只有发布成功的一方启动导演', { timeout: 5000 }, async t => {
  const model = new ScriptedAdapter(['守卫已到场'])
  const { runtime, story, baseOptions, options } = await fixture(t, model)
  const other = await openSceneRuntime(baseOptions, options)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const task = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '商队在城门外', preparation: '观察城门' })
    const claimName = `${runId}.scene-runtime.${task.sceneId}.start.run.json`
    const claimPath = join(await realpath(baseOptions.collaborationRoot), claimName)
    const link = fsPromises.link
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let attempts = 0
    const publish = t.mock.method(fsPromises, 'link', async (...args: Parameters<typeof link>) => {
      if (args[1] === claimPath) {
        // 两方均到达独占发布点后，再执行实际的文件系统操作。
        if (++attempts === 2) release()
        await gate
      }
      return link(...args)
    })
    try {
      const outcomes = await Promise.allSettled([runtime.run(task), other.run(task)])
      assert.equal(attempts, 2)
      const [winner] = outcomes.filter(outcome => outcome.status === 'fulfilled')
      const [loser] = outcomes.filter(outcome => outcome.status === 'rejected')
      assert.ok(winner && loser)
      assert.match(String(loser.reason), /同一运行步骤已保存不同内容/)
      assert.equal(winner.value.status, 'returned')
      const files = await readdir(baseOptions.collaborationRoot)
      assert.deepEqual(files.filter(name => name.includes('.scene-runtime.') && name.endsWith('.start.run.json')), [claimName])
      const reopened = await openSceneRuntime(baseOptions, options)
      const view = await reopened.inspect(task)
      assert.equal(view.status, 'returned')
      assert.equal(view.sessionId, winner.value.sessionId)
      assert.deepEqual(await readdir(options.sessionRoot), [`s-${Buffer.from(view.sessionId).toString('base64url')}`])
    } finally {
      publish.mock.restore()
    }
    return simulation
  }), /场景尚未结算/)
  assert.equal(model.requests.length, 1)
})

test('导演失败后重开入口可查询退出状态和领取时的 Session', async t => {
  const model = new ScriptedAdapter([])
  const { runtime, story, baseOptions, options } = await fixture(t, model)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const first = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '城门已闭', preparation: '询问守卫' })
    await assert.rejects(runtime.run(first))
    const reopened = await openSceneRuntime(baseOptions, options)
    const failed = await reopened.inspect(first)
    assert.equal(failed.status, 'failed')
    assert.deepEqual(await readdir(options.sessionRoot), [`s-${Buffer.from(failed.sessionId).toString('base64url')}`])
    await assert.rejects(reopened.run(first), /已领取/)
    return simulation
  }), /场景尚未结算/)
  assert.equal(model.requests.length, 1)
})

test('已有场景结果或角色参与时，查询和启动返回一致的阻塞原因', async t => {
  const model = new ScriptedAdapter([])
  const { runtime, story, baseOptions, options } = await fixture(t, model)
  await assert.rejects(story(async ({ runId, storyId, recordSceneResult }) => {
    for (const [index, status] of (['completed', 'unresolved'] as const).entries()) {
      const scene = await createStoryScene(baseOptions, runId, storyId, { order: index + 1, situation: '商队在城门外', preparation: '查看位置' })
      await recordSceneResult(scene.sceneId, { status, simulation })
      const before = await readdir(baseOptions.collaborationRoot)
      const result = await readStoryScene(baseOptions, runId, storyId, scene.sceneId)
      assert.equal(result.status, status)
      assert.deepEqual(await runtime.inspect(scene), { status: 'blocked', reason: 'scene-result' })
      assert.deepEqual(await readdir(baseOptions.collaborationRoot), before)
      assert.deepEqual(await readdir(options.sessionRoot), [])
      await assert.rejects(runtime.run(scene), /已有场景结果/)
      assert.deepEqual(await readdir(baseOptions.collaborationRoot), before)
      assert.deepEqual(await readStoryScene(baseOptions, runId, storyId, scene.sceneId), result)
    }
    const { sceneId } = await createStoryScene(baseOptions, runId, storyId, { order: 3, situation: '守卫在城门外', preparation: '询问守卫' })
    const { store } = await openStory(baseOptions, runId, storyId)
    const characterId = randomUUID()
    const participationId = randomUUID()
    assert.equal(await store.claimCharacterParticipation({
      formatVersion: 1, configVersion: 'test',
      request: { runId, storyId, sceneId, characterId, participationId, worldId: 'test', profileVersion: '1', invitation: '观察城门' },
      entries: [{ sceneId, characterId, category: 'observation', content: '守卫在城门外', basis: '场景开场',
        source: { kind: 'scene', id: sceneId, version: '1' } }],
    }), true)
    const task = { runId, storyId, sceneId }
    const before = await readdir(baseOptions.collaborationRoot)
    const participation = await store.readCharacterParticipation(runId, storyId, sceneId, participationId)
    assert.equal(participation.result, undefined)
    assert.deepEqual(await runtime.inspect(task), { status: 'blocked', reason: 'character-participation' })
    assert.deepEqual(await readdir(baseOptions.collaborationRoot), before)
    assert.deepEqual(await readdir(options.sessionRoot), [])
    await assert.rejects(runtime.run(task), /已有角色参与记录/)
    assert.deepEqual(await readdir(baseOptions.collaborationRoot), before)
    assert.deepEqual(await readdir(options.sessionRoot), [])
    assert.deepEqual(await store.readCharacterParticipation(runId, storyId, sceneId, participationId), participation)
    return simulation
  }), /场景尚未结算/)
  assert.equal(model.requests.length, 0)
})

test('退出记录缺少对应领取时，查询和启动均报错并保留记录', async t => {
  const model = new ScriptedAdapter([])
  const { runtime, story, baseOptions, options } = await fixture(t, model)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const task = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '商队在城门外', preparation: '观察城门' })
    const key = `scene-runtime.${task.sceneId}.end`
    const path = join(baseOptions.collaborationRoot, `${runId}.${key}.run.json`)
    const value = { sessionId: `scene-director-${randomUUID()}`, status: 'returned' }
    const content = `${JSON.stringify({ formatVersion: 1, runId, key, value })}\n`
    await writeFile(path, content, { flag: 'wx' })
    const before = await readdir(baseOptions.collaborationRoot)
    await assert.rejects(runtime.inspect(task), /退出记录与领取不匹配/)
    await assert.rejects(runtime.run(task), /退出记录与领取不匹配/)
    assert.equal(await readFile(path, 'utf8'), content)
    assert.deepEqual(await readdir(baseOptions.collaborationRoot), before)
    assert.deepEqual(await readdir(options.sessionRoot), [])
    return simulation
  }), /场景尚未结算/)
  assert.equal(model.requests.length, 0)
})
