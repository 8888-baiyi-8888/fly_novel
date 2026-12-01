import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { jsonlSessionPersistencePlugin, type Agent } from '@fly-novel/agents'
import { CharacterStore } from '@fly-novel/character'
import { createAssistantMessage, LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import { Session } from '@fly-novel/session'
import { openStoryDirectors, storySessionStorage } from '../../app/agents/story-director.js'
import { bindStoryScenes, openStoryExecution, openStoryRuntimeExecution, runDirectStory, runStoryDecision, runStoryPlanning } from '../../app/story-workflow.js'
import { CollaborationStore } from '../records/story-store.js'
import { bindStoryAssistance } from '../story-execution/story-assistance.js'
import { readStory } from '../story-execution/story-query.js'
import { openStoryRunRecords } from '../run/run-records.js'
import { openSceneExecution } from '../scene-execution/scene-execution.js'
import { createStoryScene, listStoryScenes } from '../scene-execution/story-scenes.js'
import { sceneCharacterOperation } from '../scene-execution/scene-character-interaction.js'
import { runDirectStory as runDirect, runStoryDecision as runDecision } from '../story-runtime/story-task-runtime.js'
import { openStoryTreeExecution, StoryWorkflowManager } from '../story-workflow-manager/story-tree-execution.js'
import { bindStoryTaskSession, withStoryTaskSession } from '../story-runtime/story-task-session.js'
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

async function seedInterruptedTool(roots: Awaited<ReturnType<typeof assignedStory>>['roots'], sessionRoot: string,
  runId: string, key: string, scope: unknown, name: string, args: object, started: boolean) {
  const storage = storySessionStorage(sessionRoot)
  const bound = await bindStoryTaskSession(roots, storage, runId, key, scope)
  assert.ok(bound)
  const { id } = bound.binding
  const session = new Session({ id })
  const tool = { type: 'tool-call' as const, id: 'original-call' as ToolCallId, name, arguments: JSON.stringify(args) }
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('assistant/message', { turn: 1, step: 1, message: createAssistantMessage({
    source: { provider: roots.provider, model: roots.model }, content: [tool],
  }) })
  if (started) session.append('tool/call', { turn: 1, step: 1, callId: tool.id, name, arguments: tool.arguments })
  const context = new Context()
  const backend = context.plugin(jsonlSessionPersistencePlugin, { root: sessionRoot })
  try {
    await backend
    const handle = await context.sessionPersistence.create({ id, createdAt: session.createdAt.toISOString(), toolCallCheckpoint: true })
    try { await handle.append(session.read()) }
    finally { await handle.close() }
  } finally { await backend.dispose() }
  return bound
}

for (const simulationSaved of [true, false]) test(
  simulationSaved ? '故事导演从同一会话接续已保存的模拟输入' : '场景管理器在原结算基础上补齐缺少的模拟输入', async t => {
  const { roots, store, task } = await assignedStory(t)
  const storySessionRoot = join(roots.planRoot, '..', 'story-sessions')
  const sceneSessionRoot = join(roots.planRoot, '..', 'scene-sessions')
  await Promise.all([mkdir(storySessionRoot), mkdir(sceneSessionRoot)])
  const decision = { kind: 'direct' as const, preparation: '北门核查' }
  await store.saveStoryStep({ formatVersion: 1, ...task, kind: 'decision', value: decision })
  const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: decision.preparation })
  await store.saveSceneResult(task.runId, task.storyId, scene.sceneId, { status: 'completed', simulation })
  if (simulationSaved) await store.saveStoryStep({ formatVersion: 1, ...task, kind: 'simulation', value: simulation })
  const { node, parent } = await readStory(roots, task.runId, task.storyId)
  const bound = await seedInterruptedTool(roots, storySessionRoot, task.runId, `direct.${task.storyId}`,
    { node, parent, decision }, 'run_story_scenes', {}, true)
  const { kind: _kind, ...report } = simulation
  let receipts = 0
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      if (!options.tools?.length) {
        receipts++
      } else if (!JSON.stringify(options.messages).includes('resumed-report')) {
        const prompt = JSON.stringify(options.messages)
        assert.match(prompt, /按原调用核对并恢复/)
        assert.match(prompt, /original-call/)
        assert.match(prompt, /守卫拒绝开门/)
        yield toolCall('submit_story_report', { proposal: report }, 'resumed-report')
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已接收' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  let plans = 0
  const sceneAdapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.deepEqual(options.tools?.map(tool => tool.name), ['plan_scene_continuation'])
      if (!options.messages.some(message => message.source.kind === 'tool')) {
        plans++
        assert.match(JSON.stringify(options.messages), /守卫拒绝开门/)
        yield toolCall('plan_scene_continuation', { remaining: [] }, 'finish-scene')
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已确认收场' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const configure = () => {
    assert.equal(simulationSaved, false, '已有模拟输入时直接重读')
    return { director: { ...roots, adapter: sceneAdapter, sessionRoot: sceneSessionRoot } }
  }
  const result = await runDirectStory({ ...roots, storySessionRoot, adapter }, task, configure)
  assert.equal(result.status, 'completed')
  assert.deepEqual(result.result.value, report)
  assert.equal(receipts, 1)
  const history = await bound.storage.read(bound.binding.id)
  assert.deepEqual(history?.events.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind), ['interrupted', 'completed'])
  assert.deepEqual(await runDirectStory({ ...roots, storySessionRoot, adapter }, task, configure), result)
  assert.equal(receipts, 1)
  assert.equal(plans, simulationSaved ? 0 : 1)
  assert.deepEqual((await store.readSettledScenes(task.runId, task.storyId)).map(item => item.sceneId), [scene.sceneId])
})

test('原调用仅凭未开始检查点补执行，结果未知的调用保留待核查', async t => {
  for (const started of [true, false]) {
    await t.test(started ? '结果未知' : '确认未开始', async subtest => {
      const { roots, store, task } = await assignedStory(subtest)
      const storySessionRoot = join(roots.planRoot, '..', 'story-sessions')
      await mkdir(storySessionRoot)
      const { node, parent } = await readStory(roots, task.runId, task.storyId)
      const decision = { kind: 'direct', preparation: '北门' }
      const bound = await seedInterruptedTool(roots, storySessionRoot, task.runId, `decision.${task.storyId}`,
        { node, parent }, 'submit_story_decision', { proposal: decision }, started)
      const adapter = new ScriptedAdapter([])
      const options = { ...roots, storySessionRoot, adapter }
      const run = () => runStoryDecision(options, task)
      await withStoryTaskSession(bound, undefined, async () => {
        await assert.rejects(run(), /已有执行者/)
      })
      await assert.rejects(runStoryDecision({ ...roots, adapter }, task), /原会话目录/)
      const outcome = await runStoryDecision({ ...options, adapter: new ScriptedAdapter(started ? [] : ['已提交']) }, task)
      if (started) {
        assert.equal(outcome.status, 'needs-verification')
        assert.equal(outcome.director.reason, 'recovery-blocked')
        assert.match(outcome.director.reference ?? '', /original-call$/)
        const choice = await store.readStoryChoice(task.runId, task.storyId)
        const choicePath = join(roots.collaborationRoot, `${task.runId}.${task.storyId}.choice.story.json`)
        await writeFile(choicePath, JSON.stringify({ ...choice, decision: 'cancel' }) + '\n')
        await assert.rejects(run(), /缺少有效的上级推进决定/)
        await writeFile(choicePath, JSON.stringify(choice) + '\n')
      } else {
        assert.equal(outcome.status, 'completed')
        assert.deepEqual(outcome.decision, decision)
      }
      assert.deepEqual((await readStory(roots, task.runId, task.storyId)).decision, started ? undefined : decision)
    })
  }
})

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

test('受控故事树通过工具规划、拆分和评估，接续补充故事并保存上级终止裁决', async t => {
  const { baseOptions: roots } = await setup(t)
  const sessionRoot = join(roots.planRoot, '..', 'sessions')
  const storySessionRoot = join(roots.planRoot, '..', 'story-sessions')
  await Promise.all([mkdir(sessionRoot), mkdir(storySessionRoot)])
  const reason = '北门落闸，停止本场'
  const report = { summary: '核查了通行条件', changes: [], unresolved: ['通行时间'], evidence: '场景结算' }
  const finalAssessment = { status: 'achieved', reason: '已取得核查结果', report }
  let rulings = 0
  let stopBeforeRootAssessment = true
  const assessed: string[] = []
  const story = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const prompt = options.messages.filter(message => message.role === 'user')
        .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      const tool = options.tools?.[0]?.name
      let call: { name: string; args: object } | undefined
      let text = '环节完成'
      switch (tool) {
        case 'submit_story_plan':
          assert.deepEqual(options.tools?.map(item => item.name), [tool])
          assert.match(prompt, /核查北门/)
          if (!results.length) call = { name: tool, args: { proposal: { kind: 'planned', events: ['处理北门事项'] } } }
          break
        case 'submit_story_decision':
          assert.deepEqual(options.tools?.map(item => item.name), [tool])
          if (!results.length) call = { name: tool, args: { proposal: prompt.includes('"description":"处理北门事项"')
            ? { kind: 'split', children: ['先问值守'] } : { kind: 'direct', preparation: '在北门核查' } } }
          break
        case 'run_story_scenes':
          assert.deepEqual(options.tools?.map(item => item.name), [tool, 'submit_story_report'])
          if (!results.length) call = { name: tool, args: {} }
          if (results.length === 1) call = { name: 'submit_story_report', args: { proposal: report } }
          break
        case 'submit_story_assessment':
          assert.deepEqual(options.tools?.map(item => item.name), [tool])
          if (!results.length) {
            const nested = prompt.includes('"goal":"处理北门事项"')
            const hasSupplement = prompt.includes('补查通行记录')
            assert.match(prompt, /核查了通行条件/)
            if (nested) assert.match(prompt, /先问值守/)
            if (!nested && stopBeforeRootAssessment) {
              stopBeforeRootAssessment = false
              throw new Error('父级评估中断')
            }
            assessed.push(nested ? hasSupplement ? '补充后评估' : '安排补充' : '根评估')
            call = { name: tool, args: { proposal: nested && !hasSupplement
              ? { status: 'supplement', reason: '需要交叉核对', description: '补查通行记录' } : finalAssessment } }
          }
          break
        case undefined:
          if (prompt.startsWith('你是父导演。')) text = '{"decision":"continue","reason":"按安排推进"}'
          else if (prompt.startsWith('你是父导演，制定')) {
            const source = JSON.parse(prompt.slice(prompt.indexOf('。{') + 1)) as { child: { description: string } }
            text = JSON.stringify({ background: '商队抵达', goal: source.child.description, constraints: [] })
          } else if (prompt.startsWith('你是当前子导演。')) text = JSON.stringify(report)
          else if (prompt.startsWith('你是当前子故事的直接上级导演。')) {
            rulings++
            text = JSON.stringify({ action: 'terminate', reason })
          } else {
            assert.match(prompt, /^你是直接上级导演/)
            text = '直属上级已接收'
          }
          break
        default:
          assert.fail(`未知故事工具 ${tool}`)
      }
      assert.ok(results.every(result => !result.isError), JSON.stringify(results))
      if (call) {
        yield toolCall(call.name, call.args, `story-${results.length}`)
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const options = { ...roots, adapter: story, storySessionRoot }
  const planningOptions = { ...options, planningTaskId: randomUUID() }
  const input = { task: '核查北门', facts: [], directions: [] }
  const planning = await runStoryPlanning(planningOptions, input)
  assert.equal(planning.status, 'completed')
  assert.equal(planning.plan.outcome.kind, 'planned')
  assert.deepEqual(await runStoryPlanning(planningOptions, input), planning)
  await assert.rejects(runStoryPlanning(planningOptions, { ...input, task: '另一个任务' }), /当前任务或权限不匹配/)
  const { id: runId } = planning.plan
  const dispatched: string[] = []
  const configure: Parameters<typeof openStoryRuntimeExecution>[2] = ({ task }) => {
    dispatched.push(task.goal)
    let plans = 0
    const adapter = new class extends LlmAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const planning = options.tools?.some(tool => tool.name === 'plan_scene_continuation')
        if (!options.messages.some(message => message.source.kind === 'tool')) {
          if (planning) {
            yield toolCall('plan_scene_continuation', plans++ ? { remaining: [] }
              : { remaining: [task.goal], situation: '北门外等候', preparation: '核对来访商队' }, 'plan')
          } else if (task.goal === '先问值守') {
            yield toolCall('request_scene_assistance', { task: '北门落闸，是否在原处继续？' }, 'assistance')
          } else {
            yield { type: 'block-end', index: 0, block: { type: 'text', text: '已观察通行记录' } }
            yield { type: 'finish', reason: { kind: 'stop' } }
            return
          }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '本轮结束' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }()
    return { director: { ...roots, adapter, sessionRoot } }
  }
  const interrupted = await openStoryRuntimeExecution(options, runId, configure)
  await assert.rejects(interrupted.advance(t.signal), /父级评估中断/)
  const state = await interrupted.inspect()
  assert.equal(state.status, 'needs-review')
  assert.equal(state.completedCount, 1)
  await assert.rejects((await openStoryRuntimeExecution({ ...options, storySessionRoot: undefined }, runId, configure)).advance(),
    /原导演会话目录/)
  const execution = await openStoryRuntimeExecution(options, runId, configure)
  const outcome = await execution.advance(t.signal)
  assert.equal(outcome.status, 'completed')
  assert.equal(outcome.completedCount, 1)
  assert.deepEqual(dispatched, ['先问值守', '补查通行记录'])
  assert.deepEqual(assessed, ['安排补充', '补充后评估', '根评估'])
  assert.equal(rulings, 1)
  const root = await readStory(roots, runId)
  assert.deepEqual(root.result?.value, report)
  const nested = await readStory(roots, runId, root.children[0]?.id)
  assert.deepEqual(nested.children.map(child => child.description), ['先问值守', '补查通行记录'])
  const [first, supplement] = nested.children
  assert.ok(first && supplement)
  assert.deepEqual((await listStoryScenes(roots, runId, first.id)).map(scene => scene.status), ['terminated'])
  assert.deepEqual((await listStoryScenes(roots, runId, supplement.id)).map(scene => scene.status), ['completed'])
  const store = await CollaborationStore.open(roots.collaborationRoot, roots.planRoot, roots.protectedRoots)
  assert.deepEqual((await store.readStoryStep(runId, first.id, 'assessment')).value, { ...finalAssessment, status: 'terminated', reason })
  assert.deepEqual(await execution.advance(), outcome)
  assert.deepEqual(await (await openStoryExecution(options, runId, configure)).advance(), outcome)
})

test('受控运行入口沿用已启动故事的执行方式', async t => {
  const { baseOptions, plan } = await setup(t, ['北门交涉'])
  const adapter = new ScriptedAdapter([])
  const options = { ...baseOptions, adapter }
  const configure = () => { throw new Error('本测试不应分派场景') }
  const existing = await openStoryTreeExecution({ ...options, simulate: bindStoryScenes(options, configure).simulate },
    openStoryDirectors(options), plan.id)
  await assert.rejects(existing.advance(), /父导演推进决定/)
  assert.equal((await existing.inspect()).status, 'needs-review')
  const { kind: _kind, ...report } = simulation
  const continuation = new ScriptedAdapter([
    '{"decision":"cancel","reason":"已有充分资料"}',
    JSON.stringify({ status: 'achieved', reason: '资料充分', report }),
  ])
  const controlled = await openStoryRuntimeExecution({ ...options, adapter: continuation }, plan.id, configure)
  assert.equal((await controlled.advance()).status, 'completed')
  assert.equal(continuation.requests.length, 2)
  assert.ok(continuation.requests.every(request => !request.tools?.length))
  assert.equal(adapter.requests.length, 1)
})

test('正式管理器关闭时取消场景并释放执行权，重开后继续同一场景', { timeout: 12000 }, async t => {
  const { baseOptions: roots, plan, eventId } = await setup(t, ['北门交涉'])
  const storySessionRoot = join(roots.planRoot, '..', 'story-sessions')
  const sceneSessionRoot = join(roots.planRoot, '..', 'scene-sessions')
  await Promise.all([mkdir(storySessionRoot), mkdir(sceneSessionRoot)])
  const sceneStarted = new EventEmitter()
  const started = once(sceneStarted, 'started')
  let sceneRuns = 0
  let plans = 0
  const sceneAdapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const planning = options.tools?.some(tool => tool.name === 'plan_scene_continuation')
      if (planning && !options.messages.some(message => message.source.kind === 'tool')) {
        yield toolCall('plan_scene_continuation', plans++ ? { remaining: [] } :
          { remaining: ['北门'], situation: '核查北门', preparation: '记录守卫回应' }, 'plan')
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (!planning && sceneRuns++ === 0) {
        const { signal } = options
        assert.ok(signal)
        sceneStarted.emit('started')
        await new Promise<void>((_, reject) => {
          if (signal.aborted) reject(signal.reason)
          else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '本轮完成' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const { kind: _kind, ...report } = simulation
  const unscoped = new ScriptedAdapter([
    '{"decision":"continue","reason":"需要核查"}',
    '{"background":"商队抵达","goal":"核查北门","constraints":[]}',
    '直属上级已接收',
  ])
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const name = options.tools?.[0]?.name
      if (!name) { yield* unscoped.stream(options); return }
      const messages = JSON.stringify(options.messages)
      const results = options.messages.some(message => message.source.kind === 'tool')
      let call: StreamChunk | undefined
      if (!results && name === 'submit_story_decision') {
        call = toolCall(name, { proposal: { kind: 'direct', preparation: '核查北门' } }, 'decision')
      } else if (!results && name === 'run_story_scenes') {
        call = toolCall(name, {}, 'original-scenes')
      } else if (name === 'run_story_scenes' && !messages.includes('after-resume-report')) {
        assert.match(messages, /按原调用核对并恢复/)
        call = toolCall('submit_story_report', { proposal: report }, 'after-resume-report')
      } else if (!results && name === 'submit_story_assessment') {
        call = toolCall(name, { proposal: { status: 'achieved', reason: '完成核查', report } }, 'assessment')
      }
      if (call) {
        yield call
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const open = () => openStoryExecution({ ...roots, adapter, storySessionRoot }, plan.id,
    () => ({ director: { ...roots, adapter: sceneAdapter, sessionRoot: sceneSessionRoot } }))
  const manager = await open()
  assert.ok(manager instanceof StoryWorkflowManager)
  assert.equal(manager.planId, plan.id)
  const active = manager.advance(t.signal)
  const cancelled = assert.rejects(active, error => error instanceof Error && /取消|关闭/.test(error.message))
  const activeResult = active.then(() => assert.fail('场景未暂停'), error => { throw error })
  await Promise.race([started, activeResult])
  const [original] = await listStoryScenes(roots, plan.id, eventId)
  assert.ok(original)
  const closing = manager.close()
  assert.equal(manager.close(), closing)
  await assert.rejects(manager.advance(), /管理器已关闭/)
  await closing
  await cancelled
  assert.equal((await manager.inspect()).status, 'needs-review')
  const resumed = await open()
  try {
    const result = await resumed.advance(t.signal)
    assert.equal(result.status, 'completed')
    assert.equal(result.completedCount, 1)
    const settled = await listStoryScenes(roots, plan.id, eventId)
    assert.deepEqual(settled.map(scene => [scene.sceneId, scene.status]), [[original.sceneId, 'completed']])
    assert.equal(sceneRuns, 2)
    assert.equal(plans, 2)
  } finally { await resumed.close() }
})

test('旧审阅暂停和没有场景设置的旧领取保留为只读诊断', async t => {
  for (const record of ['review', 'claim', 'version']) {
    await t.test(record, async subtest => {
      const { baseOptions: roots, plan, eventId } = await setup(subtest, ['北门交涉'])
      const suffix = record === 'version' ? 'siblings.json' : record === 'review'
        ? '1.review-paused.story.json' : `${eventId}.1.legacy.character-claim.json`
      const path = join(roots.collaborationRoot, `${plan.id}.${suffix}`)
      await writeFile(path, record === 'version' ? JSON.stringify({ formatVersion: 999, planId: plan.id, parentStoryId: eventId }) + '\n' : '{}\n')
      const adapter = new ScriptedAdapter([])
      const execution = await openStoryRuntimeExecution({ ...roots, adapter }, plan.id, () => { throw new Error('旧记录不得分派') })
      const diagnostic = await execution.inspect()
      assert.equal(diagnostic.status, 'needs-review')
      const reason = record === 'version' ? /formatVersion/ : record === 'review' ? /不支持审阅暂停记录/ : /不支持旧角色参与/
      assert.match(diagnostic.reason, reason)
      await assert.rejects(execution.advance(), reason)
      assert.deepEqual(await execution.inspect(), diagnostic)
      assert.equal(adapter.requests.length, 0)
    })
  }
})

test('故事导演的结束文本不能替代业务决定，根故事不能开启此任务', async t => {
  const { roots, task, rootId } = await assignedStory(t)
  const adapter = new ScriptedAdapter(['已经完成'])
  await assert.rejects(runStoryDecision({ ...roots, adapter }, { ...task, storyId: rootId }), /已分派的子故事/)
  assert.equal(adapter.requests.length, 0)
  assert.deepEqual(await runStoryDecision({ ...roots, adapter }, task),
    { ...task, status: 'needs-verification', reason: 'decision-missing', director: { reason: 'returned' } })
  assert.equal((await readStory(roots, task.runId, task.storyId)).decision, undefined)
})

test('工具失败后正常返回时，受管故事树报告阻塞步骤和工具调用位置', async t => {
  const { baseOptions: roots, plan, eventId } = await setup(t, ['北门交涉'])
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const messages = JSON.stringify(options.messages)
      const tool = options.tools?.[0]?.name
      if (tool && !options.messages.some(message => message.source.kind === 'tool')) {
        assert.equal(tool, 'submit_story_decision')
        yield toolCall(tool, { proposal: { kind: 'split', children: [] } }, 'invalid-split')
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const content = tool ? '已处理' : messages.includes('制定当前子故事任务')
        ? '{"background":"商队抵达","goal":"核对入城","constraints":[]}'
        : '{"decision":"continue","reason":"按计划执行"}'
      yield { type: 'block-end', index: 0, block: { type: 'text', text: content } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const execution = await openStoryRuntimeExecution({ ...roots, adapter }, plan.id, () => { throw new Error('尚未获准演绎') })
  const state = await execution.advance(t.signal)
  assert.equal(state.status, 'needs-review')
  assert.ok('runtimeIssue' in state)
  assert.deepEqual(state.runtimeIssue, {
    runId: plan.id, storyId: eventId, stage: 'decision', status: 'needs-verification', reason: 'decision-missing',
    director: { reason: 'returned', toolFailure: { tool: 'submit_story_decision', callId: 'invalid-split', step: 1, code: 'TOOL_ERROR' } },
  })
  assert.equal(state.completedCount, 0)
  assert.equal((await readStory(roots, plan.id, eventId)).decision, undefined)
})

test('导演步数耗尽时只根据已保存的决定判定子任务完成', async t => {
  for (const saved of [false, true]) {
    await t.test(saved ? '已有决定' : '缺少决定', async subtest => {
      const { roots, task } = await assignedStory(subtest)
      let calls = 0
      const decision = { kind: 'direct', preparation: '在北门核查' }
      const adapter = new class extends LlmAdapter {
        override async *stream(): AsyncIterable<StreamChunk> {
          const proposal = calls++ === 0 && saved ? decision : { kind: 'split', children: [] }
          yield toolCall('submit_story_decision', { proposal }, `limited-${calls}`)
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
        }
      }()
      const outcome = await runStoryDecision({ ...roots, adapter }, task)
      assert.equal(outcome.director?.reason, 'max-steps')
      assert.equal(outcome.director?.toolFailure?.step, calls)
      assert.equal(outcome.director?.toolFailure?.callId, `limited-${calls}`)
      assert.equal(outcome.status, saved ? 'completed' : 'needs-verification')
      assert.deepEqual((await readStory(roots, task.runId, task.storyId)).decision, saved ? decision : undefined)
    })
  }
})

test('不一致的场景引用及评估回报提供可定位的核查原因', async t => {
  const { roots, store, task, rootId } = await assignedStory(t)
  await store.saveStoryStep({ formatVersion: 1, ...task, kind: 'decision', value: { kind: 'direct', preparation: '核查北门' } })
  const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: '核查北门' })
  await store.saveSceneResult(task.runId, task.storyId, scene.sceneId, { status: 'completed', simulation })
  await store.saveStoryStep({ formatVersion: 1, ...task, kind: 'simulation', value: simulation })
  const { kind: _kind, ...report } = simulation
  const receipt = '已接收'
  const result = { formatVersion: 2 as const, ...task, kind: 'result' as const, value: report, receipt, sceneIds: [scene.sceneId] }
  await store.saveStoryStep(result)
  const resultPath = join(roots.collaborationRoot, `${task.runId}.${task.storyId}.result.story.json`)
  await writeFile(resultPath, JSON.stringify({ ...result, sceneIds: ['其他场景'] }) + '\n')
  const adapter = new ScriptedAdapter([])
  await assert.rejects(runDirectStory({ ...roots, adapter }, task, () => { throw new Error('场景引用无效') }),
    { message: `子故事回报的场景引用不匹配：${task.storyId}` })
  assert.equal(adapter.requests.length, 0)

  await store.saveStoryStep({ formatVersion: 1, runId: task.runId, storyId: rootId, kind: 'assessment',
    value: { status: 'achieved', reason: '已核对', report } })
  await store.saveStoryStep({ formatVersion: 1, runId: task.runId, storyId: rootId, kind: 'result',
    value: { ...report, summary: '与评估不一致' }, receipt })
  await assert.rejects(readStory(roots, task.runId), { message: `故事回报与评估不一致：${rootId}` })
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
