import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { test, type TestContext } from 'node:test'
import type { Agent } from '@fly-novel/agents'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import { openStoryDirectors } from '../../app/agents/story-director.js'
import { runStoryDecision } from '../../app/story-workflow.js'
import { CollaborationStore } from '../records/story-store.js'
import { readStory } from '../story-execution/story-query.js'
import { runStoryDecision as runDecision } from '../story-runtime/story-task-runtime.js'
import { ScriptedAdapter, setup } from './story-fixtures.js'

async function assignedStory(t: TestContext) {
  const { baseOptions: roots, plan } = await setup(t, ['北门交涉', '核对南门账册'])
  assert.equal(plan.outcome.kind, 'planned')
  const [event, other] = plan.outcome.events
  assert.ok(event && other)
  const rootId = randomUUID()
  const runId = plan.id
  const store = await CollaborationStore.open(roots.collaborationRoot, roots.planRoot, roots.protectedRoots)
  await store.startSiblings(runId, rootId)
  await store.saveStoryNode({ formatVersion: 1, runId, storyId: rootId, parentStoryId: null, description: plan.input.task,
    task: { goal: plan.input.task, background: JSON.stringify({ facts: plan.input.facts, directions: plan.input.directions }), constraints: [] } })
  await store.saveStoryStep({ formatVersion: 1, runId, storyId: rootId, kind: 'decision',
    value: { kind: 'split', children: plan.outcome.events } })
  for (const child of [event, other]) {
    await store.saveStoryChoice({ formatVersion: 1, runId, parentStoryId: rootId, childStoryId: child.id, description: child.description,
      decision: 'continue', reason: '按当前任务推进' })
    await store.saveStoryNode({ formatVersion: 1, runId, parentStoryId: rootId, storyId: child.id, description: child.description,
      task: { background: '商队抵达城门', goal: child.description, constraints: ['夜间不开门'] } })
  }
  return { roots, task: { runId, storyId: event.id }, other, rootId }
}

test('故事任务按已保存的子故事装配导演，只保存本任务的演绎决定', async t => {
  const { roots, task, other } = await assignedStory(t)
  const decision = { kind: 'direct', preparation: '商队在北门与守卫交涉' }
  const calls = [
    { name: 'submit_story_report', args: {} },
    { name: 'submit_story_decision', args: { proposal: decision, storyId: other.id } },
    { name: 'submit_story_decision', args: { proposal: decision } },
    { name: 'submit_story_decision', args: { proposal: { kind: 'split', children: ['不应覆盖原决定'] } } },
  ]
  let requests = 0
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      requests++
      assert.deepEqual(options.tools?.map(tool => tool.name), ['submit_story_decision'])
      const prompt = JSON.stringify(options.messages.filter(message => message.role === 'user'))
      assert.ok(prompt.includes(task.storyId))
      assert.ok(prompt.includes('北门交涉') && prompt.includes('夜间不开门'))
      assert.ok(!prompt.includes(other.id) && !prompt.includes(other.description))
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      const call = calls[results.length]
      if (call) {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `decision-${results.length}` as ToolCallId,
          name: call.name, arguments: JSON.stringify(call.args) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      assert.deepEqual(results.map(result => result.isError), [true, true, false, true])
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const result = { status: 'completed', decision }
  assert.deepEqual(await runStoryDecision({ ...roots, adapter }, task), result)
  assert.equal(requests, calls.length + 1)
  assert.deepEqual((await readStory(roots, task.runId, task.storyId)).decision, decision)
  assert.equal((await readStory(roots, task.runId, other.id)).decision, undefined)
  assert.deepEqual(await runStoryDecision({ ...roots, adapter }, task), result)
  assert.equal(requests, calls.length + 1)
})

test('故事导演的结束文本不能替代业务决定，根故事不能开启此任务', async t => {
  const { roots, task, rootId } = await assignedStory(t)
  const adapter = new ScriptedAdapter(['已经完成'])
  await assert.rejects(runStoryDecision({ ...roots, adapter }, { ...task, storyId: rootId }), /已分派的子故事/)
  assert.equal(adapter.requests.length, 0)
  assert.deepEqual(await runStoryDecision({ ...roots, adapter }, task),
    { ...task, status: 'needs-verification', reason: 'decision-missing' })
  assert.equal((await readStory(roots, task.runId, task.storyId)).decision, undefined)
})

test('取消故事任务会等待模型退出并释放已创建的导演', { timeout: 5000 }, async t => {
  const { roots, task } = await assignedStory(t)
  const events = new EventEmitter()
  const started = once(events, 'started')
  let released = false
  let director: Agent | undefined
  const controller = new AbortController()
  t.after(() => controller.abort())
  const adapter = new class extends LlmAdapter {
    override async *stream({ signal }: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.ok(signal)
      events.emit('started')
      try {
        await new Promise<void>((_, reject) => {
          if (signal.aborted) reject(signal.reason)
          else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      } finally { released = true }
    }
  }()
  const run = runDecision(roots, task, toolScope => async () => {
    const scope = await openStoryDirectors({ ...roots, adapter }, toolScope)()
    return { async create(role) { return director = await scope.create(role) }, dispose: scope.dispose }
  }, controller.signal)
  const ended = assert.rejects(run, { code: 'ABORTED' })
  await started
  controller.abort()
  await ended
  assert.equal(released, true)
  assert.equal(director?.state, 'disposed')
  assert.equal((await readStory(roots, task.runId, task.storyId)).decision, undefined)
})

test('导演装配失败后仍释放已创建的实例', async t => {
  const { roots, task } = await assignedStory(t)
  const adapter = new ScriptedAdapter([])
  const failure = new Error('导演装配未完成')
  let director: Agent | undefined
  await assert.rejects(runDecision(roots, task, toolScope => async () => {
    const scope = await openStoryDirectors({ ...roots, adapter }, toolScope)()
    return {
      async create(role) {
        director = await scope.create(role)
        throw failure
      },
      dispose: scope.dispose,
    }
  }), error => error === failure)
  assert.equal(director?.state, 'disposed')
  assert.equal(adapter.requests.length, 0)
})
