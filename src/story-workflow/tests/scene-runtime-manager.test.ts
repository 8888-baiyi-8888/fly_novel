import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CharacterStore } from '@fly-novel/character'
import { LlmAdapter, createAssistantMessage, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import { Session } from '@fly-novel/session'
import { openSceneRuntimeManager as openManager, openStoryExecution } from '../../app/story-workflow.js'
import { createStoryScene, listStoryScenes } from '../scene-execution/story-scenes.js'
import { openSceneExecution } from '../scene-execution/scene-execution.js'
import { openSceneRuntimeManager } from '../scene-runtime-manager/scene-runtime-manager.js'
import { sceneCharacterOperation, sceneCharacterRequestId } from '../scene-execution/scene-character-interaction.js'
import { type SceneRuntimeTask } from '../scene-runtime/scene-runtime.js'
import { openStoryRunRecords } from '../run/run-records.js'
import { advanceStory, achieved, createTestDirectory, leaf, report as reportText, ScriptedAdapter, setup, simulation } from './story-fixtures.js'
import { bindSceneExecutionRecords } from '../scene-execution/scene-execution-records.js'
import { CollaborationStore } from '../records/story-store.js'
import { inspectSceneToolRecovery, recoverSceneToolCalls } from '../scene-runtime-manager/scene-tool-recovery.js'
import { verifySceneRuntimeScenario } from './scene-runtime-manager-real.manual.js'

async function fixture(t: TestContext) {
  const { baseOptions: roots, plan } = await setup(t, ['北门交涉'])
  const sessionRoot = join(roots.planRoot, '..', 'sessions')
  await mkdir(sessionRoot)
  const story = (verify: (task: Pick<SceneRuntimeTask, 'runId' | 'storyId'>) => Promise<void>) =>
    advanceStory({ ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
      async simulate({ runId, storyId }) { await verify({ runId, storyId }); return simulation },
    }, plan.id)
  return { roots, sessionRoot, story }
}

function tool(name: string, args: object, id = 'call'): StreamChunk {
  return { type: 'block-end', index: 0, block: { type: 'tool-call', id: id as ToolCallId, name, arguments: JSON.stringify(args) } }
}

test('正常演绎两场北门交接，守卫答复经第一场传给第二场书记员', async t => {
  const characterRoot = await createTestDirectory(t, 'fly-scene-fixture-characters-')
  const store = await CharacterStore.open(characterRoot, true)
  try {
    const marker = `GATE-${randomBytes(3).toString('hex').toUpperCase()}`
    const { id: guardId } = await store.create({ name: '北门守卫', summary: '保管交接号', categories: {}, body: `你保管北门交接号 ${marker}。` })
    const { id: clerkId } = await store.create({ name: '登记书记员', summary: '核验交接号', categories: {}, body: '收到交接号后复述。' })
    let plans = 0
    const director = new class extends LlmAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const messages = JSON.stringify(options.messages)
        const planning = options.tools?.some(schema => schema.name === 'plan_scene_continuation')
        const received = messages.match(/GATE-[0-9A-F]{6}/)?.[0]
        const result = options.messages.some(message => message.source.kind === 'tool')
        if (!result && planning) {
          plans++
          if (plans === 2) assert.equal(received, marker)
          const plan = plans === 1 ? { remaining: ['守卫交接', '登记核验'], situation: '商队在北门询问守卫', preparation: '从守卫取得交接号' }
            : plans === 2 ? { remaining: ['登记核验'], situation: '将守卫交接号交给书记员', preparation: `核对 ${received}` }
              : { remaining: [] }
          yield tool('plan_scene_continuation', plan)
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        if (!result && !planning) {
          const call = plans === 1 ? { characterId: guardId, task: '请告知交接号' }
            : { characterId: clerkId, task: '请核对交接号', context: received }
          yield tool(sceneCharacterOperation, call)
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        if (!planning) assert.equal(received, marker)
        yield { type: 'block-end', index: 0, block: { type: 'text', text: planning ? '计划已提交' : '本场角色互动已结束' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }()
    const character = new class extends LlmAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const input = JSON.stringify(options.messages.filter(message => message.role === 'user'))
        const profile = JSON.stringify(options.messages.filter(message => message.role === 'system'))
        const guard = profile.includes('保管北门交接号')
        const received = (guard ? profile : input).match(/GATE-[0-9A-F]{6}/)?.[0]
        assert.equal(received, marker)
        if (!guard) assert.ok(!profile.includes(marker))
        yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: '内部推理' } }
        yield { type: 'block-end', index: 1, block: { type: 'text', text: guard ? `当次交接号：${received}` : `已核对登记：${received}` } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }()
    const goal = '第一场向守卫取得交接号，第二场把交接号交给书记员。两场分别结算。'
    const background = '商队抵达北门。交接号只有守卫知道。'
    const storyRouting = { provider: 'test', model: 'story-fixture' }
    const steps = leaf('完成北门交接')
    steps[1] = JSON.stringify({ background, goal, constraints: [] })
    const storyDirector = new ScriptedAdapter([steps[0]!, steps[1]!, steps[4]!])
    let reportEvidence = ''
    const storyTools = new class extends LlmAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        const name = options.tools?.[0]?.name
        if (!name) { yield* storyDirector.stream(options); return }
        const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
        assert.ok(results.every(result => !result.isError), JSON.stringify(results))
        if (!results.length || (name === 'run_story_scenes' && results.length === 1)) {
          if (name === 'run_story_scenes' && results.length === 1) {
            reportEvidence = JSON.stringify(results[0]?.content)
            yield tool('submit_story_report', { proposal: JSON.parse(reportText) }, 'report')
          } else {
            const proposals: Record<string, unknown> = {
              submit_story_plan: { kind: 'planned', events: ['北门交接'] },
              submit_story_decision: JSON.parse(steps[2]!),
              submit_story_assessment: JSON.parse(achieved),
            }
            yield tool(name, name === 'run_story_scenes' ? {} : { proposal: proposals[name] })
          }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '提交成功' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }()
    const outputs: Array<[string, string]> = []
    const trace = await verifySceneRuntimeScenario(t, { store, characterIds: [guardId, clerkId], goal, background,
      onAgentOutput: (name, output) => outputs.push([name, output]),
      story: {
        planning: { ...storyRouting, adapter: storyTools },
        running: { ...storyRouting, adapter: storyTools },
      },
      director: { provider: 'test', model: 'director', adapter: director },
      character: { provider: 'test', model: 'character', adapter: character },
    })
    assert.equal(trace.length, 2)
    const [first, second] = trace
    assert.equal(first?.role?.characterId, guardId)
    assert.equal(second?.role?.characterId, clerkId)
    assert.ok(second?.setting.includes(marker), '第二场设置应承接第一场角色答复')
    assert.ok(second.role?.input.includes(marker), '第二场角色应收到交接内容')
    assert.ok(second.role.reply.includes(marker))
    assert.ok(reportEvidence.includes(`当次交接号：${marker}`))
    assert.ok(reportEvidence.includes(`已核对登记：${marker}`))
    assert.ok(reportEvidence.includes('本场角色互动已结束'))
    assert.equal(outputs[0]?.[0], '故事导演')
    assert.deepEqual(outputs.filter(([name]) => !name.endsWith('故事导演')), [
      ['场景导演（安排）', '守卫交接\n登记核验\n商队在北门询问守卫\n从守卫取得交接号'],
      ['北门守卫', `当次交接号：${marker}`],
      ['场景导演（演绎）', '本场角色互动已结束'],
      ['场景导演（安排）', `登记核验\n将守卫交接号交给书记员\n核对 ${marker}`],
      ['登记书记员', `已核对登记：${marker}`],
      ['场景导演（演绎）', '本场角色互动已结束'],
      ['场景导演（安排）', '已结束场景演绎。'],
    ])
  } finally { await store.close() }
})

test('首轮规划拒绝空列表，同一轮补交首场后可以演绎和结束', async t => {
  const { roots, sessionRoot, story } = await fixture(t)
  let started = false
  let corrected = false
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const planning = options.tools?.some(schema => schema.name === 'plan_scene_continuation')
      if (planning) {
        const last = [...options.messages].reverse().find(message => message.source.kind === 'tool')
        const response = last?.content.find(block => block.type === 'tool-result')
        if (response?.isError) {
          assert.match(JSON.stringify(response.content), /尚无已结算场景/)
          corrected = true
          yield tool('plan_scene_continuation', { remaining: ['北门议事'], situation: '在北门议事', preparation: '决定核查哪项资料' })
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        if (!response) {
          yield tool('plan_scene_continuation', { remaining: [] })
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
      } else {
        assert.ok(corrected)
        started = true
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '本轮完成' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const manager = await openManager(roots, { provider: 'test', model: 'director', adapter, sessionRoot })
  await story(async task => {
    const completed = await manager.run(task)
    assert.equal(completed.status, 'completed')
    assert.ok(started)
    assert.equal(completed.results.length, 1)
  })
})

test('同一类子故事可按导演的决定演一场或三场', async t => {
  for (const count of [1, 3]) {
    await t.test(`导演在第 ${count} 场后结束`, async subtest => {
      const { roots, sessionRoot, story } = await fixture(subtest)
      const runs: string[] = []
      const manager = await openSceneRuntimeManager(roots, {
        sessionRoot, inspectDirector: async () => 'missing',
        async runDirector(_sessionId, _prompt, _signal, scene) { runs.push(scene.sceneId) },
        async planNext({ results }) {
          assert.equal(results.length, runs.length)
          return results.length < count
            ? { remaining: ['处理当前问题'], next: { situation: '在北门了解现状', preparation: '核对现有决定' } }
            : { remaining: [] }
        },
      })
      await story(async task => {
        const result = await manager.run(task)
        assert.equal(result.status, 'completed')
        assert.equal(result.results.length, count)
        assert.deepEqual(result.results.map(scene => scene.sceneId), runs)
      })
    })
  }
})

test('第一场自动结算并启动第二场，取消后重开接续第二场的导演会话', { timeout: 12000 }, async t => {
  const { roots, sessionRoot, story } = await fixture(t)
  const cancel = new AbortController()
  let planCount = 0
  const stageRequests: string[] = []
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const messages = JSON.stringify(options.messages)
      if (options.tools?.some(schema => schema.name === 'plan_scene_continuation') && !messages.includes('场景安排已提交。')) {
        planCount++
        const result = planCount === 1 ? { remaining: ['门外交涉', '核对登记'], situation: '商队抵达北门', preparation: '先查通行条件' }
          : planCount === 2 ? { remaining: ['重新安排清晨登记'], situation: '按前场结果改在清晨登记', preparation: '确认货物数量' }
            : { remaining: [] }
        if (planCount === 2) assert.match(messages, /前场留下的路线问题/)
        yield tool('plan_scene_continuation', result)
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (!options.tools?.length) {
        stageRequests.push(messages)
        if (stageRequests.length === 2) cancel.abort()
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '本次导演工作完成。' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const config = { provider: 'test', model: 'director', adapter, sessionRoot }
  const bind = () => openManager(roots, config, {
    unresolved: async scene => scene.sceneId.endsWith('.1') ? ['前场留下的路线问题'] : [],
  })
  await story(async task => {
    const manager = await bind()
    await assert.rejects(manager.run(task, cancel.signal), error => error === cancel.signal.reason || error instanceof Error && /取消/.test(error.message))
    const names = (await readdir(roots.collaborationRoot)).filter(name => name.endsWith('.setup.scene.json'))
    assert.equal(names.length, 2)
    const [, second] = await listStoryScenes(roots, task.runId, task.storyId)
    assert.ok(second)
    const secondTask = { ...task, sceneId: second.sceneId }
    const state = await manager.inspect(secondTask)
    assert.equal(state.status, 'cancelled')
    const sessionBefore = await readdir(sessionRoot)
    const resumed = await (await bind()).run(task)
    assert.equal(resumed.status, 'completed')
    assert.equal(resumed.results.length, 2)
    assert.equal(resumed.results[1]?.sceneId, second.sceneId)
    assert.match(stageRequests[1]!, /按前场结果改在清晨登记/)
    assert.match(stageRequests[2]!, /继续当前场景/)
    assert.match(stageRequests[2]!, /按前场结果改在清晨登记/)
    assert.equal(planCount, 3)
    assert.equal((await readdir(sessionRoot)).length, sessionBefore.length + 1)
    assert.deepEqual((await readdir(roots.collaborationRoot)).filter(name => name.endsWith('.setup.scene.json')), names)
    assert.deepEqual(await (await bind()).run(task), resumed)
    assert.equal(stageRequests.length, 3)
  })
})

test('两个进程不能同时执行，持有者异常退出后继续原场景并复用领取', { timeout: 12000 }, async t => {
  const { roots, sessionRoot, story } = await fixture(t)
  await story(async task => {
    const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: '核对' })
    const before = await readdir(roots.collaborationRoot)
    const options = {
      sessionRoot, planNext: async () => ({ remaining: [] }),
      inspectDirector: async () => 'missing' as const,
      runDirector: async () => {},
    }
    const manager = await openSceneRuntimeManager(roots, options)
    assert.equal((await manager.inspect(scene)).status, 'ready')
    assert.deepEqual(await readdir(roots.collaborationRoot), before)
    const source = `
      const { openSceneRuntimeManager } = require(process.argv[1])
      const [roots, sessionRoot, task] = JSON.parse(process.argv[2])
      ;(async () => {
        const manager = await openSceneRuntimeManager(roots, {
          sessionRoot, inspectDirector: async () => 'missing', planNext: async () => ({ remaining: [] }),
          runDirector: async id => { process.send(id); await new Promise(() => {}); },
        })
        await manager.run(task)
      })().catch(error => { console.error(error); process.exitCode = 1 })
      process.on('message', () => {})
    `
    const child = spawn(process.execPath, ['-e', source, require.resolve('../scene-runtime-manager/scene-runtime-manager.js'), JSON.stringify([roots, sessionRoot, task])],
      { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
    const exited = once(child, 'exit')
    try {
      const [original] = await Promise.race([once(child, 'message'), exited.then(() => { throw new Error('测试子进程未进入场景') })])
      assert.equal((await manager.inspect(scene)).status, 'running')
      assert.deepEqual(await manager.run(task), { status: 'running' })
      child.kill()
      await exited
      const owner = await manager.inspect(scene)
      assert.equal(owner.status, 'continuable')
      assert.equal(owner.sessionId, original)
      const resumed = await openSceneRuntimeManager(roots, { ...options, async runDirector(id) { assert.equal(id, original) } })
      assert.equal((await resumed.run(task)).status, 'completed')
      assert.equal((await resumed.inspect(scene)).status, 'settled')
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill()
      await exited
    }
  })
})

test('中断恢复重用角色和世界回执，只首次分派检查点证明未开始的调用', async t => {
  const { roots, sessionRoot, story } = await fixture(t)
  const recovery = new AbortController().signal
  await story(async task => {
    const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: '核对' })
    const calls = [
      { type: 'tool-call' as const, id: 'role' as ToolCallId, name: sceneCharacterOperation, arguments: '{}' },
      { type: 'tool-call' as const, id: 'world' as ToolCallId, name: 'delegate_map', arguments: '{}' },
      { type: 'tool-call' as const, id: 'not-started' as ToolCallId, name: 'delegate_history', arguments: '{}' },
    ]
    const replayed: string[] = []
    const manager = await openSceneRuntimeManager(roots, {
      sessionRoot, inspectDirector: async () => 'missing', planNext: async () => ({ remaining: [] }),
      async runDirector(sessionId) {
        const current = new Session({ id: sessionId })
        current.append('turn/start', { turn: 1 })
        current.append('step/start', { turn: 1, step: 1 })
        current.append('assistant/message', { turn: 1, step: 1, message: createAssistantMessage({ content: calls, source: { provider: 'test', model: 'test' } }) })
        for (const call of calls.slice(0, 2)) current.append('tool/call', { turn: 1, step: 1, callId: call.id, name: call.name, arguments: call.arguments })
        const execution = await openSceneExecution(roots, scene, { operations: new Map([[sceneCharacterOperation, async () =>
          ({ status: 'completed', changes: [], evidenceRefs: [], result: '原角色答复' })]]) })
        await execution.submitChange({ operation: sceneCharacterOperation, decision: '交涉',
          requestId: sceneCharacterRequestId(scene, sessionId, { turn: 1, step: 1, callId: 'role' }) })
        const history = { events: current.read(), checkpointed: true }
        const worldFile = join(roots.planRoot, '..', 'world-receipt.json')
        const worldReceipt = { sessionId, turn: 1, step: 1, callId: 'world', text: '原地图业务回执' }
        await writeFile(worldFile, JSON.stringify(worldReceipt), { flag: 'wx' })
        const dispatch: Parameters<typeof recoverSceneToolCalls>[4] = async (_call, id) => { replayed.push(id.callId); return { text: '首次执行历史任务', isError: false } }
        const before = await readdir(roots.collaborationRoot)
        assert.match((await inspectSceneToolRecovery(roots, scene, sessionId, history))?.reference ?? '', /:1:1:world$/)
        assert.deepEqual(await readdir(roots.collaborationRoot), before)
        await assert.rejects(recoverSceneToolCalls(roots, scene, sessionId, history, dispatch, undefined, recovery), /delegate_map/)
        assert.deepEqual(replayed, [])
        const readWorld: Parameters<typeof recoverSceneToolCalls>[5] = async id => {
          const persisted: unknown = JSON.parse(await readFile(worldFile, 'utf8'))
          assert.deepEqual(persisted, worldReceipt)
          assert.deepEqual([id.sessionId, id.turn, id.step, id.callId], [worldReceipt.sessionId, worldReceipt.turn, worldReceipt.step, worldReceipt.callId])
          return { text: worldReceipt.text, isError: false }
        }
        const first = await recoverSceneToolCalls(roots, scene, sessionId, history, dispatch, readWorld, recovery)
        const second = await recoverSceneToolCalls(roots, scene, sessionId, history, dispatch, undefined, recovery)
        assert.deepEqual(first.map(item => item.text), ['原角色答复', '原地图业务回执', '首次执行历史任务'])
        assert.deepEqual(first, second)
        assert.deepEqual(replayed, ['not-started'])
      },
    })
    assert.equal((await manager.run(task)).status, 'completed')
  })
})

test('续场设置已保存后取消，重开直接使用原第二场身份与设置', async t => {
  const { roots, sessionRoot, story } = await fixture(t)
  const cancel = new AbortController()
  let plans = 0
  const runs: string[] = []
  const options = { sessionRoot, inspectDirector: async () => 'missing' as const,
    async runDirector(_id: string, _prompt: string, _signal: AbortSignal | undefined, scene: SceneRuntimeTask) { runs.push(scene.sceneId) },
    async planNext({ results }: { results: readonly unknown[] }) {
      plans++
      return results.length < 2 ? { remaining: ['北门'], next: { situation: '北门', preparation: '核对' } } : { remaining: [] }
    },
  }
  await story(async task => {
    const first = await openSceneRuntimeManager(roots, { ...options, async checkPermit(_scene, prior) {
      if (prior.length === 1) cancel.abort()
      return undefined
    } })
    await assert.rejects(first.run(task, cancel.signal), error => error === cancel.signal.reason)
    const scenes = await listStoryScenes(roots, task.runId, task.storyId)
    assert.equal(scenes.length, 2)
    assert.deepEqual(runs, [scenes[0]?.sceneId])
    const second = await openSceneRuntimeManager(roots, options)
    const resumed = await second.run(task)
    assert.equal(resumed.status, 'completed')
    assert.deepEqual(resumed.results.map(result => result.sceneId), scenes.map(scene => scene.sceneId))
    assert.deepEqual(runs, scenes.map(scene => scene.sceneId))
    assert.equal(plans, 3)
  })
})

test('冻结的结算请求在重开后继续发布，导演和结算输入均不重复运行', async t => {
  const { roots, sessionRoot, story } = await fixture(t)
  await story(async task => {
    const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: '核对' })
    const records = await openStoryRunRecords(roots.collaborationRoot, [roots.planRoot, sessionRoot])
    const options = { sessionRoot, inspectDirector: async () => 'missing' as const, planNext: async () => ({ remaining: [] }) }
    const first = await openSceneRuntimeManager(roots, { ...options, async runDirector(sessionId) {
      const journal = bindSceneExecutionRecords(records, { ...scene, sessionId })
      const unresolved = ['谁负责清晨登记']
      assert.ok(await journal.publish(undefined, { kind: 'settlement-request', request: { requestId: 'e7e2b251-0bed-4ee3-9c00-1adb6fe42bb1', unresolved },
        result: { status: 'completed', simulation: { kind: 'simulation', summary: '本场没有已确认的场景变更。', changes: [], unresolved, evidence: '本场结束请求' } } }))
      throw new Error('结算请求保存后中断')
    } })
    await assert.rejects(first.run(task), /保存后中断/)
    const second = await openSceneRuntimeManager(roots, { ...options, async runDirector() { assert.fail('不可重跑导演') },
      async unresolved() { assert.fail('不可重选已冻结的结算输入') } })
    const complete = await second.run(task)
    assert.equal(complete.status, 'completed')
    assert.deepEqual(complete.results[0]?.simulation.unresolved, ['谁负责清晨登记'])
    assert.deepEqual(await second.run(task), complete)
  })
})

test('排期许可按角色交付经历，导演在本次运行内询问上级，重开只补排期回执', async t => {
  const { roots, sessionRoot, story } = await fixture(t)
  const profileRoot = join(roots.planRoot, '..', 'characters')
  await mkdir(profileRoot)
  const store = await CharacterStore.open(profileRoot, true)
  t.after(() => store.close())
  const characters = await Promise.all(['守卫', '书记员'].map(async name => {
    const { id } = await store.create({ name, summary: name, categories: {}, body: name })
    return { characterId: id, version: (await store.readVersioned(id)).version, presence: '北门' }
  }))
  const facts = ['守卫此前见过三辆车', '书记员此前收到清单']
  const role = new ScriptedAdapter(['守卫回答', '书记员回答'])
  let actions = 0
  let requests = 0
  let permitAttempts = 0
  let denied = true
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const messages = JSON.stringify(options.messages)
      const planning = options.tools?.some(schema => schema.name === 'plan_scene_continuation')
      if (planning && !messages.includes('场景安排已提交。')) {
        yield tool('plan_scene_continuation', { remaining: [] })
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (!planning && actions < 3) {
        const index = actions++
        if (index === 2) yield tool('request_scene_assistance', { task: '是否按原目标推进？' })
        else yield tool(sceneCharacterOperation, { characterId: characters[index]?.characterId, task: '说出你所知' })
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (!planning) assert.match(messages, /请按原目标推进/)
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已处理' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const manager = await openManager(roots, { provider: 'test', model: 'director', adapter, sessionRoot,
    characters: async () => ({ store, candidates: characters, model: { provider: 'test', model: 'role', adapter: role } }),
    async requestAssistance(scene, task) {
      assert.ok(scene.sceneId)
      assert.equal(task, '是否按原目标推进？')
      requests++
      return '请按原目标推进'
    },
  }, {
    checkPermit: async () => denied ? '排期尚未授权北门' : undefined,
    async withScenePermit(scene, run, signal) {
      permitAttempts++
      const { runId, storyId, sceneId } = scene
      const participantIds = characters.map(item => item.characterId)
      const result = await run(signal, {
        assertCharacter(character, id, run, story) {
          signal?.throwIfAborted()
          assert.deepEqual([id, run, story], [sceneId, runId, storyId])
          assert.ok(participantIds.includes(character))
        },
        async experiences(characterId) {
          return [{ characterId, sceneId, category: 'observation', content: facts[participantIds.indexOf(characterId)]!,
            basis: '前场结算', source: { kind: 'fixed', id: 'prior', version: '1' } }]
        },
      })
      if (permitAttempts === 1) throw new Error('场景已结算，排期回执写入前中断')
      return result
    },
  })
  await story(async task => {
    const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: '核对' })
    assert.deepEqual(await manager.inspect(scene), { status: 'blocked', reason: '排期尚未授权北门' })
    assert.equal((await manager.run(task)).status, 'blocked')
    assert.equal(actions, 0)
    denied = false
    await assert.rejects(manager.run(task), /排期回执写入前中断/)
    assert.deepEqual(await manager.inspect(scene), { status: 'needs-verification',
      reference: `scene-manager.${scene.sceneId}.permit`, reason: '场景已结算，等待核对排期回执' })
    const complete = await manager.run(task)
    assert.equal(complete.status, 'completed')
    assert.equal((await manager.inspect(scene)).status, 'settled')
    assert.deepEqual(await manager.run(task), complete)
    assert.equal(permitAttempts, 2)
    assert.equal(requests, 1)
    for (const [index, adapted] of role.requests.entries()) {
      const input = JSON.stringify(adapted.messages.filter(message => message.role === 'user'))
      assert.ok(input.includes(facts[index]!))
      assert.ok(!input.includes(facts[1 - index]!))
    }
  })
})

test('正式证据诊断关联排期、场景、世界回执和阅读稿，反复读取保持文件原样', async t => {
  const { roots, sessionRoot, story } = await fixture(t)
  await story(async task => {
    const scene = await createStoryScene(roots, task.runId, task.storyId, { order: 1, situation: '北门', preparation: '核对' })
    const store = await CollaborationStore.open(roots.collaborationRoot, roots.planRoot, [])
    const adapter = new ScriptedAdapter([])
    const operation = { operationId: 'allow-caravan', eventId: 'gate-opened', stateVersion: '2' }
    let receipt: unknown
    const options = { ...roots, adapter, diagnostics: {
      scene: { sessionRoot, checkPermit: async () => '排期尚未授权北门', requirePermitReceipt: true },
      world: { required: async () => [operation], readReceipt: async () => receipt },
    } }
    const open = () => openStoryExecution(options, task.runId, () => { throw new Error('诊断不得装配执行') })
    const manager = await open()
    const pending = (await manager.inspectEvidence()).stories[0]?.scenes?.[0]
    assert.deepEqual(pending?.runtime, { status: 'blocked', reason: '排期尚未授权北门' })
    await store.saveSceneResult(task.runId, task.storyId, scene.sceneId, { status: 'completed',
      simulation: { ...simulation, unresolved: [] } })
    const saved = (await manager.inspectEvidence()).stories[0]
    assert.deepEqual(saved?.reading, { status: 'verified', reference: `substories/substory-${task.storyId}.md` })
    assert.equal(saved?.scenes?.[0]?.runtime?.status, 'needs-verification')
    assert.equal(saved?.scenes?.[0]?.world?.status, 'needs-verification')
    const missing = saved?.scenes?.[0]?.world
    assert.ok(missing && 'checks' in missing)
    assert.equal(missing.checks[0]?.status, 'missing')

    // 可信服务保存了已经应用的回执，即使写入方没收到响应，诊断也能读回原效果。
    await assert.rejects(async () => {
      receipt = { ...task, sceneId: scene.sceneId, ...operation }
      throw new Error('状态提交响应丢失')
    }, /响应丢失/)
    const files = await readdir(roots.collaborationRoot, { recursive: true })
    const verified = await (await open()).inspectEvidence()
    assert.equal(verified.stories[0]?.scenes?.[0]?.world?.status, 'verified')
    assert.deepEqual(await manager.inspectEvidence(), verified)
    assert.deepEqual(await readdir(roots.collaborationRoot, { recursive: true }), files)
    assert.deepEqual(await readdir(sessionRoot), [])
    assert.equal(adapter.requests.length, 0)

    receipt = { ...task, sceneId: scene.sceneId, ...operation, stateVersion: '3' }
    await writeFile(join(roots.collaborationRoot, 'substories', `substory-${task.storyId}.md`), '不一致的正文')
    const invalid = (await manager.inspectEvidence()).stories[0]
    const world = invalid?.scenes?.[0]?.world
    assert.ok(world && 'checks' in world && world.checks)
    assert.equal(world.checks[0]?.status, 'mismatch')
    assert.equal(invalid?.reading?.status, 'mismatch')
    const noWorldReader = await openStoryExecution({ ...options, diagnostics: {
      ...options.diagnostics, world: { required: async () => [operation] },
    } }, task.runId, () => { throw new Error('诊断不得装配执行') })
    const unavailable = (await noWorldReader.inspectEvidence()).stories[0]?.scenes?.[0]?.world
    assert.ok(unavailable && 'checks' in unavailable && unavailable.checks)
    assert.equal(unavailable.checks[0]?.status, 'unavailable')
  })
})

test('每个最小子故事连续完成两场，默认五个子故事暂停并可指定下一批数量', async t => {
  const labels = ['甲', '乙', '丙', '丁', '戊', '己', '庚']
  const { baseOptions: roots, plan } = await setup(t, labels)
  const sessionRoot = join(roots.planRoot, '..', 'sessions')
  await mkdir(sessionRoot)
  let performances = 0
  const manager = await openSceneRuntimeManager(roots, {
    sessionRoot, inspectDirector: async () => 'missing',
    async runDirector() { performances++ },
    async planNext({ results }) {
      return results.length < 2
        ? { remaining: [`第 ${results.length + 1} 场`], next: { situation: '北门交涉', preparation: '核对登记' } }
        : { remaining: [] }
    },
  })
  const simulate: Parameters<typeof advanceStory>[0]['simulate'] = async ({ runId, storyId }, signal) => {
    const done = await manager.run({ runId, storyId }, signal)
    assert.equal(done.status, 'completed')
    assert.equal(done.results.length, 2)
    return simulation
  }
  const batch = await advanceStory({ ...roots, adapter: new ScriptedAdapter(labels.slice(0, 5).flatMap(leaf)), simulate }, plan.id)
  assert.equal(batch.status, 'paused')
  assert.equal(batch.completedCount, 5)
  assert.equal(performances, 10)
  const resumed = await advanceStory({ ...roots, limit: 1, adapter: new ScriptedAdapter(leaf(labels[5]!)), simulate }, plan.id)
  assert.equal(resumed.status, 'paused')
  assert.equal(resumed.completedCount, 6)
  assert.equal(performances, 12)
})
