import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { runStoryTree } from '../../app/story-workflow.js'
import { bindStorySceneExecution, createStoryScene, listStoryScenes } from '../index.js'
import { achieved, leaf, ScriptedAdapter, setup, simulation } from '../legacy/tests/fixtures.js'

test('仅分派已保存且获准直接演绎的子故事，保留场景执行状态', async t => {
  const { baseOptions: roots, plan } = await setup(t, ['北门交涉'])
  let opened = 0
  const { run: runScenes } = bindStorySceneExecution(roots, async ({ runId, storyId, task, preparation }, signal) => {
    opened++
    assert.equal(runId, plan.id)
    assert.match(task.goal, /入城/)
    assert.equal(preparation, '北门交涉')
    return { async run(identity, runningSignal) {
      assert.deepEqual(identity, { runId, storyId })
      assert.equal(runningSignal, signal)
      return { status: 'blocked', scene: { ...identity, sceneId: 'north-gate' }, reason: '排期未授权' }
    } }
  })
  let replay: (() => Promise<unknown>) | undefined
  await runStoryTree({ ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
    async simulate(input, signal) {
      await assert.rejects(runScenes({ ...input, task: { ...input.task, goal: '伪造任务' } }, signal), /与已保存的子故事任务不匹配/)
      await assert.rejects(runScenes({ ...input, storyId: randomUUID() }, signal), { code: 'ENOENT' })
      const cancelled = new AbortController()
      cancelled.abort()
      await assert.rejects(runScenes(input, cancelled.signal), { name: 'AbortError' })
      assert.equal(opened, 0)
      assert.deepEqual(await runScenes(input, signal), { status: 'blocked',
        scene: { runId: input.runId, storyId: input.storyId, sceneId: 'north-gate' }, reason: '排期未授权' })
      replay = () => runScenes(input, new AbortController().signal)
      return simulation
    },
  }, plan.id)
  assert.ok(replay)
  await assert.rejects(replay(), /已有回报/)
  assert.equal(opened, 1)
})

test('回报输入从持久化结算重建，并拒绝与实际场景不符的结果', async t => {
  const { baseOptions: roots, plan } = await setup(t, ['北门交涉'])
  let sceneResults: Awaited<ReturnType<typeof listStoryScenes>> = []
  let omit = true
  const execution = bindStorySceneExecution(roots, async () => ({
    async run() {
      return { status: 'completed', results: omit ? [] : sceneResults.flatMap(scene => scene.status === 'completed' ? [scene.result] : []) }
    },
  }))
  await runStoryTree({ ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
    async simulate(input, signal) {
      const scene = await createStoryScene(roots, input.runId, input.storyId, { order: 1, situation: '北门', preparation: '核对' })
      await input.recordSceneResult(scene.sceneId, { status: 'completed', simulation: { kind: 'simulation', summary: '同意清晨再议',
        changes: ['约定清晨议事'], unresolved: ['议事地点'], evidence: '守卫确认议事时间' } })
      sceneResults = await listStoryScenes(roots, input.runId, input.storyId)
      await assert.rejects(execution.simulate(input, signal), /与已保存结算不一致/)
      omit = false
      const result = await execution.simulate(input, signal)
      assert.equal(result.summary, '同意清晨再议')
      assert.deepEqual(result.changes, ['约定清晨议事'])
      assert.deepEqual(result.unresolved, ['议事地点'])
      assert.deepEqual(JSON.parse(result.evidence), [{ sceneId: scene.sceneId, settlementEvidence: '守卫确认议事时间' }])
      return result
    },
  }, plan.id)
})
