import assert from 'node:assert/strict'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { runStoryTree } from '../../app/story-workflow.js'
import { createStoryScene, openSceneExecution, openSceneRuntime } from '../index.js'
import { achieved, leaf, ScriptedAdapter, setup, simulation } from '../legacy/tests/fixtures.js'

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
