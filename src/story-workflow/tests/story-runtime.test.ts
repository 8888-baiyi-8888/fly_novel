import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { jsonlSessionPersistencePlugin, type Agent } from '@fly-novel/agents'
import { CharacterStore } from '@fly-novel/character'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import type { Session } from '@fly-novel/session'
import { openStoryDirectors } from '../../app/agents/story-director.js'
import { bindStoryScenes, runDirectStory, runStoryDecision } from '../../app/story-workflow.js'
import { CollaborationStore } from '../records/story-store.js'
import { bindStoryAssistance } from '../story-execution/story-assistance.js'
import { readStory } from '../story-execution/story-query.js'
import { openStoryRunRecords } from '../run/run-records.js'
import { openSceneExecution } from '../scene-execution/scene-execution.js'
import { createStoryScene } from '../scene-execution/story-scenes.js'
import { sceneCharacterOperation } from '../scene-execution/scene-character-interaction.js'
import { runDirectStory as runDirect, runStoryDecision as runDecision } from '../story-runtime/story-task-runtime.js'
import { ScriptedAdapter, setup, simulation } from './story-fixtures.js'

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
  return { roots, store, task: { runId, storyId: event.id }, other, rootId }
}

function toolCall(name: string, args: object, id: string): StreamChunk {
  return { type: 'block-end', index: 0, block: { type: 'tool-call', id: id as ToolCallId, name, arguments: JSON.stringify(args) } }
}

test('同一故事导演轮取得两场结算并提交回报，父导演在独立会话提供回执', async t => {
  const { roots, store, task, other } = await assignedStory(t)
  const sessionRoot = join(roots.planRoot, '..', 'sessions')
  const roleRoot = join(roots.planRoot, '..', 'characters')
  await Promise.all([mkdir(sessionRoot), mkdir(roleRoot)])
  const characters = await CharacterStore.open(roleRoot, true)
  t.after(() => characters.close())
  const { id: characterId } = await characters.create({ name: '北门守卫', summary: '值守北门', categories: {}, body: '核对商队通行记录。' })
  const rootsWithRoles = { ...roots, protectedRoots: [roleRoot] }
  await store.saveStoryStep({ formatVersion: 1, ...task, kind: 'decision', value: { kind: 'direct', preparation: '商队在北门等候' } })
  const proposals = ['河道', '通行簿']
  let plans = 0
  let scenes = 0
  const sceneModel = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const planning = options.tools?.some(tool => tool.name === 'plan_scene_continuation')
      if (!options.messages.some(message => message.source.kind === 'tool')) {
        if (planning) {
          const pending = proposals.slice(plans++)
          const next = pending.length ? { situation: pending[0]!, preparation: '向守卫查证' } : {}
          yield toolCall('plan_scene_continuation', { remaining: pending, ...next }, 'next-scene')
        } else {
          yield toolCall(sceneCharacterOperation, { characterId, task: `核对${proposals[scenes++]}` }, 'guard')
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: planning ? '场景已安排' : '查证已完成' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const character = new ScriptedAdapter(['河道可走', '通行簿已有登记'])
  const report = { summary: '守卫已核对两项', changes: [], unresolved: [], evidence: '守卫确认河道和通行簿' }
  let receipts = 0
  const story = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      if (!options.tools?.length) {
        receipts++
        const context = JSON.stringify(options.messages)
        assert.ok(context.includes('你是直接上级导演') && context.includes(report.summary))
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '直属上级已接收查证结果' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      assert.deepEqual(options.tools.map(tool => tool.name), ['run_story_scenes', 'submit_story_report'])
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      switch (results.length) {
        case 0:
          yield toolCall('submit_story_report', { proposal: report }, 'early-report')
          break
        case 1:
          assert.equal(results[0]?.isError, true)
          assert.match(JSON.stringify(results[0]?.content), /尚未保存演绎结果/)
          assert.equal(receipts, 0)
          yield toolCall('run_story_scenes', {}, 'first-scenes')
          break
        case 2: {
          assert.equal(results[1]?.isError, false)
          const saved = await store.readStoryStep(task.runId, task.storyId, 'simulation')
          const body = results[1]?.content[0]
          assert.equal(body?.type, 'text')
          assert.deepEqual(JSON.parse(body.text), saved.value)
          assert.match(body.text, /河道可走/)
          assert.match(body.text, /通行簿已有登记/)
          yield toolCall('run_story_scenes', {}, 'repeat-scenes')
          break
        }
        case 3:
          assert.equal(results[2]?.isError, false)
          assert.deepEqual(results[2]?.content, results[1]?.content)
          assert.equal(scenes, 2)
          yield toolCall('submit_story_report', { proposal: report }, 'final-report')
          break
        default:
          assert.equal(results.length, 4)
          assert.equal(results[3]?.isError, false)
          assert.match(JSON.stringify(results[3]?.content), /直属上级已接收查证结果/)
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '回报已提交' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }()
  const configure = async () => ({ director: {
    ...roots, adapter: sceneModel, sessionRoot,
    characters: async () => ({ store: characters, candidates: [{
      characterId, version: (await characters.readVersioned(characterId)).version, presence: '北门值守',
    }], model: { ...roots, adapter: character } }),
  } })
  const roleSessions = new Map<string, { session: Session; turns?: number }>()
  const outcome = await runDirect(rootsWithRoles, task, toolScope => async () => {
    const scope = await openStoryDirectors({ ...roots, adapter: story }, toolScope)()
    let observed: { session: Session; turns?: number } | undefined
    return {
      async create(role) {
        const agent = await scope.create(role)
        const [session] = agent.context.sessions.list()
        assert.ok(session)
        observed = { session }
        assert.ok(!roleSessions.has(role))
        roleSessions.set(role, observed)
        return agent
      },
      async dispose() {
        if (observed) observed.turns = observed.session.read().filter(event => event.type === 'turn/start').length
        await scope.dispose()
      },
    }
  }, bindStoryScenes(rootsWithRoles, configure).simulate, t.signal)

  assert.equal(outcome.status, 'completed')
  assert.equal(outcome.result.formatVersion, 2)
  assert.equal(outcome.result.receipt, '直属上级已接收查证结果')
  assert.deepEqual(outcome.result.value, report)
  const scenesFromStore = await store.readSettledScenes(task.runId, task.storyId)
  assert.equal(scenesFromStore.length, 2)
  assert.deepEqual(outcome.result.sceneIds, scenesFromStore.map(scene => scene.sceneId))
  const sessionIds = new Set<string>()
  for (const { session, turns } of roleSessions.values()) {
    assert.equal(turns, 1)
    assert.equal(session.active, false)
    sessionIds.add(session.id)
  }
  assert.equal(sessionIds.size, 2)
  const context = new Context()
  const backend = context.plugin(jsonlSessionPersistencePlugin, { root: sessionRoot })
  try {
    await backend
    for (const sceneId of outcome.result.sceneIds) {
      const view = await (await openSceneExecution(rootsWithRoles, { ...task, sceneId })).inspect()
      const reply = view.operationResults.find(entry => entry.request.operation === sceneCharacterOperation)
      assert.equal(reply?.outcome.status, 'completed')
      const roleId = /^session:([^:]+):event:\d+$/.exec(reply.outcome.evidenceRefs[0] ?? '')?.[1]
      assert.ok(roleId)
      for (const sessionId of [view.sessionId, roleId]) {
        assert.ok(!sessionIds.has(sessionId))
        sessionIds.add(sessionId)
        const session = await context.sessionPersistence.open(sessionId, 'read')
        try { assert.equal((await session.read()).events.filter(event => event.type === 'turn/start').length, 1) }
        finally { await session.close() }
      }
    }
  } finally { await backend.dispose() }
  assert.equal(sessionIds.size, 6)
  assert.equal(receipts, 1)
  assert.equal(plans, 3)
  await assert.rejects(runDirectStory({ ...rootsWithRoles, adapter: story }, { ...task, storyId: other.id }, configure), /已获准直接演绎/)
  assert.deepEqual(await runDirectStory({ ...rootsWithRoles, adapter: story }, task, () => { throw new Error('不得重复装配场景') }), outcome)
  assert.equal(receipts, 1)
})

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

test('已结算的终止场景按已保存裁决补写评估和回报', async t => {
  const { roots, store, task, rootId } = await assignedStory(t)
  const preparation = '商队在北门等候'
  await store.saveStoryStep({ formatVersion: 1, ...task, kind: 'decision', value: { kind: 'direct', preparation } })
  const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '核对商队身份', preparation })
  const view = await readStory(roots, task.runId, task.storyId)
  const records = await openStoryRunRecords(roots.collaborationRoot, [roots.planRoot])
  const { kind: _kind, ...report } = simulation
  const decision = { action: 'terminate' as const, reason: '守卫收到封门命令' }
  const assistance = await bindStoryAssistance(records, store, {
    ...task, task: view.node.task, preparation,
    async reportEarly({ id }) {
      const identity = { formatVersion: 1 as const, ...task, noticeId: id, parentStoryId: rootId }
      await store.saveStoryNotice({ ...identity, kind: 'report', value: report })
      await store.saveStoryNotice({ ...identity, kind: 'decision', value: decision })
      return decision
    },
    async recordSceneResult() { throw new Error('本测试从已保存的结算继续') },
  }, rootId, t.signal)
  await assistance.requestAssistance(scene, '守卫收到封门命令', t.signal)
  await store.saveSceneResult(task.runId, task.storyId, scene.sceneId, { status: 'terminated', simulation })
  await store.saveStoryStep({ formatVersion: 1, ...task, kind: 'simulation', value: simulation })
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      if (options.tools?.length && !options.messages.some(item => item.source.kind === 'tool')) {
        assert.match(JSON.stringify(options.messages), /商队扎营/)
        yield toolCall('submit_story_report', { proposal: report }, 'terminated-report')
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '直属上级已接收' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const result = await runDirectStory({ ...roots, adapter }, task, () => { throw new Error('已有结算不应重新分派') }, t.signal)
  assert.equal(result.status, 'completed')
  assert.equal(result.result.formatVersion, 2)
  assert.deepEqual(result.result.sceneIds, [scene.sceneId])
  const assessment = await store.readStoryStep(task.runId, task.storyId, 'assessment')
  assert.deepEqual(assessment.value, { status: 'terminated', reason: decision.reason, report })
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
