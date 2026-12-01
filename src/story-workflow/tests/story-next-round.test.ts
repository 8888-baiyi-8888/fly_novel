import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import { openStoryExecution } from '../../app/story-workflow.js'
import { createStoryScene } from '../scene-execution/story-scenes.js'
import { readStory } from '../story-execution/story-query.js'
import { achieved, advanceStory, leaf, ScriptedAdapter, setup, simulation } from './story-fixtures.js'

const noScenes = () => { throw new Error('本测试不应分派场景') }
const input = { task: '继续核查北门', facts: ['守卫已确认通行簿'], directions: ['核对城内登记'] }

test('下一轮在规划已写入而关联未完成时重开，复用原规划并保留上一轮', async t => {
  const { baseOptions: roots, plan: previous } = await setup(t, ['北门交涉'])
  const storySessionRoot = join(roots.planRoot, '..', 'story-sessions')
  await mkdir(storySessionRoot)
  const requestId = randomUUID()
  const { kind: _kind, ...report } = simulation
  const unscoped = new ScriptedAdapter(['{"decision":"cancel","reason":"已有资料"}'])
  let planningCalls = 0
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const name = options.tools?.[0]?.name
      if (!name) { yield* unscoped.stream(options); return }
      const called = options.messages.some(message => message.source.kind === 'tool')
      if (name === 'submit_story_plan' && called) throw new Error('规划已写入后断开')
      if (!called) {
        if (name === 'submit_story_plan') planningCalls++
        const proposal = name === 'submit_story_plan' ? { kind: 'planned', events: ['核查城内记录'] } :
          { status: 'achieved', reason: '已有确认资料', report }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', name, id: 'next-round' as ToolCallId,
          arguments: JSON.stringify({ proposal }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交结果' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const options = { ...roots, adapter, storySessionRoot }
  const open = (planId = previous.id) => openStoryExecution(options, planId, noScenes)
  const first = await open()
  await assert.rejects(first.startNextRound(requestId, input), /上一轮尚未完成/)
  assert.equal(planningCalls, 0)
  await advanceStory({ ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
    async simulate(task) {
      const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: '交涉' })
      await task.recordSceneResult(scene.sceneId, { status: 'completed', simulation })
      return simulation
    },
  }, previous.id)
  const before = await first.inspect()
  assert.equal(before.status, 'completed')
  await assert.rejects(first.startNextRound(requestId, input), /规划已写入后断开/)
  assert.equal(planningCalls, 1)
  const files = await readdir(roots.planRoot)
  assert.equal(files.length, 2)
  await first.close()

  const reopened = await open()
  const next = await reopened.startNextRound(requestId, input)
  assert.equal(next.previousPlanId, previous.id)
  assert.equal(next.requestId, requestId)
  assert.notEqual(next.plan.id, previous.id)
  assert.deepEqual(await readdir(roots.planRoot), files)
  assert.deepEqual(await reopened.startNextRound(requestId, input), next)
  await assert.rejects(reopened.startNextRound(requestId, { ...input, task: '其他任务' }), /下一轮请求.*冲突/)
  assert.equal(planningCalls, 1)
  assert.deepEqual(await reopened.inspect(), before)

  const manager = await open(next.plan.id)
  const later = await manager.advance()
  assert.equal(later.status, 'completed')
  assert.notEqual((await readStory(roots, next.plan.id)).node.storyId, (await readStory(roots, previous.id)).node.storyId)
  await assert.rejects(manager.startNextRound(requestId, input), /下一轮请求.*冲突/)
  await manager.close()
  await reopened.close()
})

test('下一轮拒绝未核验的世界效果，回执变化后拒绝复用原请求', async t => {
  const { baseOptions: roots, plan } = await setup(t, ['北门交涉'])
  const storySessionRoot = join(roots.planRoot, '..', 'story-sessions')
  await mkdir(storySessionRoot)
  await advanceStory({ ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
    async simulate(task) {
      const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: '交涉' })
      await task.recordSceneResult(scene.sceneId, { status: 'completed', simulation })
      return simulation
    },
  }, plan.id)
  let stateVersion: string | undefined
  let plans = 0
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      if (!options.messages.some(message => message.source.kind === 'tool')) {
        plans++
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', name: 'submit_story_plan', id: 'plan' as ToolCallId,
          arguments: '{"proposal":{"kind":"planned","events":["核对出入"]}}' } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已保存' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const operation = { operationId: 'gate-check', eventId: 'gate-confirmed' }
  const manager = await openStoryExecution({ ...roots, adapter, storySessionRoot, diagnostics: { world: {
    required: async () => [{ ...operation, stateVersion: stateVersion ?? '1' }],
    readReceipt: async ({ runId, storyId, sceneId }) => stateVersion && ({ runId, storyId, sceneId, ...operation, stateVersion }),
  } } }, plan.id, noScenes)
  const request = randomUUID()
  await assert.rejects(manager.startNextRound(request, input), /上一轮世界效果待核查/)
  assert.equal(plans, 0)
  stateVersion = '1'
  await manager.startNextRound(request, input)
  stateVersion = '2'
  await assert.rejects(manager.startNextRound(request, input), /完成证据冲突/)
  assert.equal(plans, 1)
  await manager.close()
})
