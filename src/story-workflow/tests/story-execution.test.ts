import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { runStoryTree } from '../../app/story-workflow.js'
import { bindStorySceneExecution } from '../index.js'
import { achieved, leaf, ScriptedAdapter, setup, simulation } from '../legacy/tests/fixtures.js'

test('仅分派已保存且获准直接演绎的子故事，保留场景执行状态', async t => {
  const { baseOptions: roots, plan } = await setup(t, ['北门交涉'])
  let opened = 0
  const runScenes = bindStorySceneExecution(roots, async ({ runId, storyId, task, preparation }, signal) => {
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
