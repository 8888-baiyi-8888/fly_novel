import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createStoryScene, readStoryScene } from '../scene-execution/story-scenes.js'
import { openSceneExecution, type SceneOperationHandler } from '../scene-execution/scene-execution.js'
import { openSceneRuntime } from '../scene-runtime/scene-runtime.js'
import { openStoryRunRecords } from '../run/run-records.js'
import { CollaborationStore } from '../records/story-store.js'
import { advanceStory, achieved, leaf, ScriptedAdapter, setup, simulation } from './story-fixtures.js'
import { bindSceneExecutionRecords, changeRequestSchema } from '../scene-execution/scene-execution-records.js'

function completed(result: string, changes: string[], evidenceRefs: string[] = []) {
  return { status: 'completed' as const, result, changes, evidenceRefs }
}

async function fixture(t: TestContext) {
  const { baseOptions, plan } = await setup(t, ['商队夜间抵达'])
  const sessionRoot = join(baseOptions.collaborationRoot, '..', 'scene-sessions')
  await mkdir(sessionRoot)
  const runtime = await openSceneRuntime(baseOptions, { sessionRoot, runDirector: async () => {} })
  const story = (simulate: Parameters<typeof advanceStory>[0]['simulate']) =>
    advanceStory({ ...baseOptions, adapter: new ScriptedAdapter([...leaf('查看城门'), achieved]), simulate }, plan.id)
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

test('变更尚未返回时，结束请求立即指出需要补齐的操作；完成后可正常结算', { timeout: 5000 }, async t => {
  const { runtime, story, baseOptions } = await fixture(t)
  await story(async ({ runId, storyId }) => {
    const { sceneId } = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '侧门关闭', preparation: '核对城门' })
    const task = { runId, storyId, sceneId }
    await runtime.run(task)
    let enter!: () => void
    let release!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const execution = await openSceneExecution(baseOptions, task, {
      allowSettlement: true,
      operations: new Map([['open-side-gate', async () => {
        enter()
        await gate
        return completed('守卫确认', ['侧门已打开'])
      }]]),
    })
    const readOnly = await openSceneExecution(baseOptions, task)
    const change = { requestId: randomUUID(), operation: 'open-side-gate', decision: '打开侧门', input: { evidenceRef: '守卫回执' } } as const
    const end = { requestId: randomUUID(), unresolved: ['是否准许商队入城'] }
    await assert.rejects(readOnly.requestEnd(end), /无权/)
    const running = execution.submitChange(change)
    try {
      await entered
      assert.deepEqual(await execution.requestEnd(end), { status: 'needs-completion', reason: 'change-result-missing', requestId: change.requestId })
      assert.equal((await readStoryScene(baseOptions, runId, storyId, sceneId)).status, 'pending')
    } finally { release() }
    await running
    await assert.rejects(execution.requestEnd({ requestId: change.requestId }), /变更请求已使用/)
    const settlement = await execution.requestEnd(end)
    assert.equal(settlement.status, 'settled')
    assert.deepEqual(settlement.result.simulation.changes, ['侧门已打开'])
    assert.deepEqual(settlement.result.simulation.unresolved, end.unresolved)
    assert.equal((await readOnly.inspect()).status, 'completed')
    await assert.rejects(execution.submitChange({ ...change, requestId: randomUUID() }), /已有结果/)
    await assert.rejects(execution.requestEnd({ ...end, unresolved: [] }), /不同的结算请求/)
    return simulation
  })
})

test('结算领取先阻止新变更，发布结果后丢失回执可重开核对', { timeout: 5000 }, async t => {
  const { runtime, story, baseOptions } = await fixture(t)
  await story(async ({ runId, storyId }) => {
    const { sceneId } = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '侧门关闭', preparation: '核对城门' })
    const task = { runId, storyId, sceneId }
    await runtime.run(task)
    const options = {
      allowSettlement: true,
      operations: new Map([['open-side-gate', async () => { throw new Error('结算占用后不应执行新操作') }]]),
    }
    const execution = await openSceneExecution(baseOptions, task, options)
    const alternate = await openSceneExecution(baseOptions, task, options)
    const save = CollaborationStore.prototype.saveSceneResult
    const end = { requestId: randomUUID() }
    let enter!: () => void
    let release!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    const write = t.mock.method(CollaborationStore.prototype, 'saveSceneResult', async function (
      this: CollaborationStore, ...args: Parameters<typeof save>
    ) {
      enter()
      await gate
      await save.apply(this, args)
      throw new Error('测试模拟结果写入后回执丢失')
    })
    const interrupted = assert.rejects(execution.requestEnd(end), /回执丢失/)
    try {
      await entered
      assert.deepEqual(await alternate.requestEnd(end), {
        status: 'pending-verification', reason: 'settlement-result-missing', requestId: end.requestId,
      })
      assert.equal((await alternate.inspect()).pendingSettlement, end.requestId)
      await assert.rejects(alternate.submitChange({
        requestId: randomUUID(), operation: 'open-side-gate', decision: '打开侧门',
      }), /结算已领取/)
    } finally { release() }
    try {
      await interrupted
      const reopened = await openSceneExecution(baseOptions, task, options)
      const result = await reopened.requestEnd(end)
      assert.equal(result.status, 'settled')
      assert.deepEqual(result.result, (await reopened.inspect()).result)
      assert.deepEqual(await alternate.requestEnd(end), result)
      assert.equal(write.mock.callCount(), 1)
    } finally { write.mock.restore() }
    return simulation
  })
})

test('独立入口竞争同一记录序号，重开时核对身份并拒绝旧格式', async t => {
  const { runtime, story, baseOptions } = await fixture(t)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const task = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '侧门关闭', preparation: '核对城门' })
    const { sessionId } = await runtime.run(task)
    const identity = { ...task, sessionId }
    const open = async () => openStoryRunRecords(baseOptions.collaborationRoot, [baseOptions.planRoot])
    const first = bindSceneExecutionRecords(await open(), identity)
    const second = bindSceneExecutionRecords(await open(), identity)
    const request = changeRequestSchema.parse({
      requestId: randomUUID(), operation: 'open-side-gate', decision: '请求打开侧门', input: { evidenceRef: '城门确认记录' },
    })
    const intent = { kind: 'change-request', request } as const
    const competing = { ...intent, request: { ...request, input: { evidenceRef: '另一条依据' } } }
    const [firstResult, secondResult] = await Promise.all([first.publish(undefined, intent), second.publish(undefined, competing)])
    assert.notEqual(firstResult === undefined, secondResult === undefined)
    const claimed = firstResult ?? secondResult
    assert.ok(claimed)
    assert.ok(claimed.event.kind === 'change-request')
    assert.equal(claimed.event.request.requestId, request.requestId)
    const outcome = { kind: 'change-outcome', requestId: request.requestId, outcome: completed('守卫确认', [' 侧门已打开 ']) } as const
    const recorded = await second.publish(claimed, outcome)
    assert.deepEqual(recorded?.event, { ...outcome, outcome: completed('守卫确认', ['侧门已打开']) })
    const reopened = bindSceneExecutionRecords(await open(), identity)
    assert.deepEqual(await reopened.read(), [claimed, recorded])
    await assert.rejects(bindSceneExecutionRecords(await open(), { ...identity, sessionId: randomUUID() }).read(), /身份或前序摘要不匹配/)
    const path = join(baseOptions.collaborationRoot, `${runId}.scene-execution.${task.sceneId}.2.run.json`)
    const content = await readFile(path, 'utf8')
    const oldFormat = content.replace('"value":{', '"value":{"formatVersion":1,')
    assert.notEqual(oldFormat, content)
    await writeFile(path, oldFormat)
    await assert.rejects(reopened.read(), /unrecognized_keys[\s\S]*formatVersion/)
    assert.equal(await readFile(path, 'utf8'), oldFormat)
    return simulation
  }), /场景尚未结算/)
})

test('开侧门的决定经过可信依据确认，同一请求只核对一次', { timeout: 5000 }, async t => {
  const { runtime, story, baseOptions } = await fixture(t)
  await assert.rejects(story(async ({ runId, storyId }) => {
    const { sceneId } = await createStoryScene(baseOptions, runId, storyId, { order: 1, situation: '侧门关闭', preparation: '核对城门' })
    const task = { runId, storyId, sceneId }
    await runtime.run(task)
    const request = { requestId: randomUUID(), operation: 'open-side-gate', decision: '打开侧门', input: { evidenceRef: '守卫回执' } } as const
    const readOnly = await openSceneExecution(baseOptions, task)
    await assert.rejects(readOnly.submitChange(request), /无权/)
    let enter!: () => void
    let release!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    let calls = 0
    const options = { operations: new Map<string, SceneOperationHandler>([['open-side-gate', async (scene, operation) => {
      calls++
      if (!operation.input || typeof operation.input !== 'object' || !('evidenceRef' in operation.input) ||
        operation.input.evidenceRef !== '守卫回执') return { status: 'rejected', reason: '未找到守卫回执' }
      assert.deepEqual(scene, task)
      assert.equal((await readOnly.inspect()).pendingChange, request.requestId)
      enter()
      await gate
      return completed('守卫已打开侧门', ['侧门已打开'], ['守卫回执'])
    }]]) }
    const first = await openSceneExecution(baseOptions, task, options)
    const other = await openSceneExecution(baseOptions, task, options)
    const rejected = { ...request, requestId: randomUUID(), input: { evidenceRef: '猜测' } }
    const rejection = { status: 'rejected', reason: '未找到守卫回执' }
    assert.deepEqual(await first.submitChange(rejected), rejection)
    assert.deepEqual((await first.inspect()).operationResults, [{ request: rejected, outcome: rejection }])
    const running = first.submitChange(request)
    try {
      await entered
      assert.deepEqual(await other.submitChange(request), { status: 'pending-verification', requestId: request.requestId })
      await assert.rejects(other.submitChange({ ...request, decision: '不同决定' }), /已绑定不同内容/)
    } finally { release() }
    const outcome = await running
    assert.deepEqual(outcome, completed('守卫已打开侧门', ['侧门已打开'], ['守卫回执']))
    assert.deepEqual(await other.submitChange(request), outcome)
    assert.equal(calls, 2)
    const view = await other.inspect()
    assert.equal(view.setup.situation, '侧门关闭')
    assert.deepEqual(view.operationResults, [{ request: rejected, outcome: rejection }, { request, outcome }])
    assert.equal(view.pendingChange, undefined)
    return simulation
  }), /场景尚未结算/)
})

test('导演运行期间完成场景变更和结算，退出后两个业务入口读到同一结果', async t => {
  const { story, baseOptions, sessionRoot } = await fixture(t)
  await story(async ({ runId, storyId }) => {
    const task = await createStoryScene(baseOptions, runId, storyId, {
      order: 1, situation: '侧门关闭，商队在门外', preparation: '向守卫确认侧门',
    })
    const runtime = await openSceneRuntime(baseOptions, {
      sessionRoot,
      runDirector: async sessionId => {
        const execution = await openSceneExecution(baseOptions, task, {
          allowSettlement: true,
          operations: new Map<string, SceneOperationHandler>([
            ['open-side-gate', async (_, request) => {
              assert.deepEqual(request.input, { evidenceRef: '守卫的开门回执' })
              return completed('守卫报告开门完成', ['侧门已打开'], ['守卫的开门回执'])
            }],
            ['relocate-caravan', async (_, request) => {
              assert.deepEqual(request.input, { destination: '北门' })
              return { ...completed('商队已转往北门', ['商队已转往北门']), result: { location: '北门' } }
            }],
            ['ask-guard', async () => completed('天亮后才可登记', [])],
          ]),
        })
        assert.equal((await execution.inspect()).sessionId, sessionId)
        assert.equal((await runtime.inspect(task)).status, 'started')
        assert.equal((await execution.inspect()).status, 'pending')
        await assert.rejects(execution.submitChange({
          requestId: randomUUID(), operation: 'unregistered-operation', decision: '尝试未授权操作',
        }), /无权执行/)
        assert.deepEqual((await execution.inspect()).operationResults, [])
        await execution.submitChange({
          requestId: randomUUID(), operation: 'open-side-gate', decision: '打开侧门', input: { evidenceRef: '守卫的开门回执' },
        })
        await execution.submitChange({
          requestId: randomUUID(), operation: 'relocate-caravan', decision: '让商队去北门', input: { destination: '北门' },
        })
        await execution.submitChange({ requestId: randomUUID(), operation: 'ask-guard', decision: '问何时登记' })
        const settled = await execution.requestEnd({ requestId: randomUUID() })
        assert.equal(settled.status, 'settled')
        assert.equal((await runtime.inspect(task)).status, 'started')
      },
    })
    const returned = await runtime.run(task)
    assert.equal(returned.status, 'returned')
    const reopened = await openSceneExecution(baseOptions, task)
    const view = await reopened.inspect()
    const sceneView = await readStoryScene(baseOptions, runId, storyId, task.sceneId)
    assert.equal(view.sessionId, returned.sessionId)
    assert.equal(view.status, 'completed')
    assert.equal(sceneView.status, 'completed')
    assert.equal(view.setup.situation, '侧门关闭，商队在门外')
    assert.deepEqual(view.result, sceneView.result)
    assert.deepEqual(view.result?.simulation.changes, ['侧门已打开', '商队已转往北门'])
    assert.deepEqual(view.operationResults.map(({ outcome }) => outcome.status === 'completed' ? outcome.result : undefined),
      ['守卫报告开门完成', { location: '北门' }, '天亮后才可登记'])
    return simulation
  })
})
