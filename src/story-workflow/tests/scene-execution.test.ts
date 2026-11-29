import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { runStoryTree } from '../../app/story-workflow.js'
import { createStoryScene, openSceneExecution, openSceneRuntime } from '../index.js'
import { openStoryRunRecords } from '../legacy/run/run-records.js'
import { achieved, leaf, ScriptedAdapter, setup, simulation } from '../legacy/tests/fixtures.js'
import { bindSceneExecutionRecords, sideGateRequestSchema } from '../scene/scene-execution-records.js'

async function fixture(t: TestContext) {
  const { baseOptions, plan } = await setup(t, ['商队夜间抵达'])
  const sessionRoot = join(baseOptions.collaborationRoot, '..', 'scene-sessions')
  await mkdir(sessionRoot)
  const runtime = await openSceneRuntime(baseOptions, { sessionRoot, runDirector: async () => {} })
  const story = (simulate: Parameters<typeof runStoryTree>[0]['simulate']) =>
    runStoryTree({ ...baseOptions, adapter: new ScriptedAdapter([...leaf('查看城门'), achieved]), simulate }, plan.id)
  return { runtime, story, baseOptions, sessionRoot }
}

test('已领取场景可只读查询开场，未领取场景与错误归属被拒绝', async t => {
  const { runtime, story, baseOptions, sessionRoot } = await fixture(t)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const { sceneId } = await createStoryScene(baseOptions, runId, storyId, {
      order: 1, situation: '侧门关闭，商队在门外', preparation: '查看城门',
    })
    const task = { runId, storyId, sceneId }
    const { sceneId: otherSceneId } = await createStoryScene(baseOptions, runId, storyId, {
      order: 2, situation: '商队抵达等候点', preparation: '查看等候点',
    })
    await assert.rejects(openSceneExecution(baseOptions, { ...task, sceneId: otherSceneId }), /尚未被 Scene Runtime 领取/)
    await assert.rejects(openSceneExecution(baseOptions, { ...task, sceneId: 'foreign' }), /不属于指定的运行与故事/)
    const { sessionId } = await runtime.run(task)
    const before = (await readdir(baseOptions.collaborationRoot)).sort()
    const execution = await openSceneExecution(baseOptions, task)
    const view = await execution.inspect()
    assert.equal(view.setup.situation, '侧门关闭，商队在门外')
    assert.equal(view.sessionId, sessionId)
    assert.equal(view.status, 'pending')
    assert.equal(view.result, undefined)
    assert.deepEqual(await (await openSceneExecution(baseOptions, task)).inspect(), view)
    assert.deepEqual((await readdir(baseOptions.collaborationRoot)).sort(), before)
    assert.deepEqual(await readdir(sessionRoot), [])
    return simulation
  }), /场景尚未结算/)
})

test('独立入口竞争同一记录序号，重开时核对请求、身份及版本', async t => {
  const { runtime, story, baseOptions } = await fixture(t)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const task = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '侧门关闭', preparation: '核对城门' })
    const { sessionId } = await runtime.run(task)
    const identity = { ...task, sessionId }
    const open = async () => openStoryRunRecords(baseOptions.collaborationRoot, [baseOptions.planRoot])
    const first = bindSceneExecutionRecords(await open(), identity)
    const second = bindSceneExecutionRecords(await open(), identity)
    const request = sideGateRequestSchema.parse({
      requestId: randomUUID(), operation: 'open-side-gate', decision: '请求打开侧门', evidenceRef: '城门确认记录',
    })
    const intent = { kind: 'change-request', request } as const
    const competing = { ...intent, request: { ...request, evidenceRef: '另一条依据' } }
    const published = await Promise.all([first.publish(undefined, intent), second.publish(undefined, competing)])
    assert.deepEqual(published.sort(), [false, true])
    const claimed = (await first.read())[0]!
    assert.ok(claimed.event.kind === 'change-request')
    assert.equal(claimed.event.request.requestId, request.requestId)
    const outcome = { kind: 'change-outcome', requestId: request.requestId, outcome: { status: 'confirmed', basis: '守卫确认' } } as const
    assert.equal(await second.publish(claimed, outcome), true)
    const reopened = bindSceneExecutionRecords(await open(), identity)
    assert.deepEqual((await reopened.read()).map(record => record.event), [claimed.event, outcome])
    await assert.rejects(bindSceneExecutionRecords(await open(), { ...identity, sessionId: randomUUID() }).read(), /身份或前序摘要不匹配/)
    const path = join(baseOptions.collaborationRoot, `${runId}.scene-execution.${task.sceneId}.2.run.json`)
    const content = await readFile(path, 'utf8')
    await writeFile(path, content.replace('"value":{"formatVersion":1', '"value":{"formatVersion":2'))
    await assert.rejects(reopened.read(), /formatVersion/)
    return simulation
  }), /场景尚未结算/)
})

test('开侧门的决定经过可信依据确认，同一请求只核对一次', { timeout: 5000 }, async t => {
  const { runtime, story, baseOptions } = await fixture(t)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const { sceneId } = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '侧门关闭', preparation: '核对城门' })
    const task = { runId, storyId, sceneId }
    await runtime.run(task)
    const request = { requestId: randomUUID(), operation: 'open-side-gate', decision: '打开侧门', evidenceRef: '守卫回执' } as const
    const readOnly = await openSceneExecution(baseOptions, task)
    await assert.rejects(readOnly.submitChange(request), /无权/)
    let enter!: () => void
    let release!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    let calls = 0
    const options = { confirmSideGate: async (scene: typeof task, ref: string) => {
      calls++
      if (ref !== '守卫回执') return { status: 'rejected' as const, reason: '未找到守卫回执' }
      assert.deepEqual(scene, task)
      assert.equal((await readOnly.inspect()).pendingChange, request.requestId)
      enter()
      await gate
      return { status: 'confirmed' as const, basis: '守卫已打开侧门' }
    } }
    const first = await openSceneExecution(baseOptions, task, options)
    const other = await openSceneExecution(baseOptions, task, options)
    assert.deepEqual(await first.submitChange({ ...request, requestId: randomUUID(), evidenceRef: '猜测' }),
      { status: 'rejected', reason: '未找到守卫回执' })
    assert.deepEqual((await first.inspect()).confirmedChanges, [])
    const running = first.submitChange(request)
    try {
      await entered
      assert.deepEqual(await other.submitChange(request), { status: 'pending-verification', requestId: request.requestId })
      await assert.rejects(other.submitChange({ ...request, decision: '不同决定' }), /已绑定不同内容/)
    } finally { release() }
    const outcome = await running
    assert.deepEqual(outcome, { status: 'confirmed', basis: '守卫已打开侧门' })
    assert.deepEqual(await other.submitChange(request), outcome)
    assert.equal(calls, 2)
    const view = await other.inspect()
    assert.equal(view.setup.situation, '侧门关闭')
    assert.deepEqual(view.confirmedChanges, [{ request, basis: '守卫已打开侧门' }])
    assert.equal(view.pendingChange, undefined)
    return simulation
  }), /场景尚未结算/)
})
