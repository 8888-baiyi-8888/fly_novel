import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import type { ToolDefinition } from '@fly-novel/tools'
import { readSettledStoryMaterials } from '../index.js'
import { bindStoryScenes } from '../../app/story-workflow.js'
import { openStoryDirectors } from '../../app/agents/story-director.js'
import { bindStorySceneExecution } from '../story-execution/story-execution.js'
import { bindStoryPlanSubmission } from '../story-execution/story-planning.js'
import { createRunStoryScenesTool } from '../story-execution/tools/run-story-scenes.js'
import { createStoryAssessmentTool, createStoryDecisionTool, createStoryPlanTool, createStoryReportTool } from '../story-execution/tools/story-decision-tools.js'
import { createStoryScene, listStoryScenes } from '../scene-execution/story-scenes.js'
import { openStoryTreeExecution } from '../story-workflow-manager/story-tree-execution.js'
import { readStory } from '../story-execution/story-query.js'
import { CollaborationStore, PlanStore } from '../records/story-store.js'
import { planRecordSchema } from '../records/story-record-formats.js'
import { advanceStory, achieved, leaf, report, ScriptedAdapter, setup, simulation } from './story-fixtures.js'

async function callStoryTool(roots: { provider: string; model: string; collaborationRoot: string }, tool: ToolDefinition,
  ...proposals: unknown[]) {
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.deepEqual(options.tools?.map(schema => schema.name), [tool.name])
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      if (results.length < proposals.length) {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `proposal-${results.length}` as ToolCallId,
          name: tool.name, arguments: JSON.stringify({ proposal: proposals[results.length] }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const outcomes = results.map(result => ({ isError: result.isError, text: result.content[0]?.type === 'text' ? result.content[0].text : '' }))
      yield { type: 'block-end', index: 0, block: { type: 'text', text: JSON.stringify(outcomes) } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const scope = await openStoryDirectors({ ...roots, adapter }, { workingDirectory: roots.collaborationRoot, tools: [tool] })()
  try {
    const agent = await scope.create('director')
    const output = (await agent.run({ prompt: '提交当前故事任务的决定。' })).content
    assert.ok(output)
    return JSON.parse(output) as Array<{ isError: boolean; text: string }>
  } finally {
    await scope.dispose()
  }
}

test('故事工具由导演工厂注册，并按当前任务校验和保存决定', async t => {
  const { baseOptions: roots, plan: fixture } = await setup(t)
  const planTool = createStoryPlanTool(bindStoryPlanSubmission({ root: roots.planRoot, protectedRoots: [roots.collaborationRoot] }, fixture.input))
  const [badPlan, planned, duplicatePlan] = await callStoryTool(roots, planTool,
    { kind: 'planned', events: [] }, { kind: 'planned', events: ['北门交涉', '查找来路'] }, { kind: 'no_events', reason: '结束' })
  assert.equal(badPlan?.isError, true)
  assert.equal(planned?.isError, false)
  assert.match(duplicatePlan?.text ?? '', /已经提交/)
  const plan = planRecordSchema.parse(JSON.parse(planned.text))
  assert.deepEqual(await (await PlanStore.open(roots.planRoot, [roots.collaborationRoot])).read(plan.id), plan)
  assert.equal(plan.outcome.kind, 'planned')
  const [first, second] = plan.outcome.events
  assert.ok(first && second)
  const store = await CollaborationStore.open(roots.collaborationRoot, roots.planRoot, roots.protectedRoots)
  const rootId = randomUUID()
  const runId = plan.id
  await store.startSiblings(runId, rootId)
  await store.saveStoryNode({ formatVersion: 1, runId, storyId: rootId, parentStoryId: null, description: plan.input.task,
    task: { goal: plan.input.task, background: JSON.stringify({ facts: plan.input.facts, directions: plan.input.directions }), constraints: [] } })
  await store.saveStoryStep({ formatVersion: 1, runId, storyId: rootId, kind: 'decision', value: { kind: 'split', children: plan.outcome.events } })
  for (const event of [first, second]) {
    await store.saveStoryChoice({ formatVersion: 1, runId, parentStoryId: rootId, childStoryId: event.id, description: event.description,
      decision: 'continue', reason: '推进本轮任务' })
    await store.saveStoryNode({ formatVersion: 1, runId, storyId: event.id, parentStoryId: rootId, description: event.description,
      task: { background: '商队抵达', goal: event.description, constraints: [] } })
  }
  const direct = { runId, storyId: first.id }
  const parent = { runId, storyId: second.id }
  const directProposal = { kind: 'direct', preparation: '与守卫讨论' }
  const [crossStory, accepted] = await callStoryTool(roots, createStoryDecisionTool(roots, direct),
    { ...directProposal, storyId: second.id }, directProposal)
  assert.equal(crossStory?.isError, true)
  assert.equal(accepted?.isError, false)
  assert.deepEqual((await readStory(roots, runId, first.id)).decision, directProposal)
  const [split] = await callStoryTool(roots, createStoryDecisionTool(roots, parent), { kind: 'split', children: ['核对出入记录'] })
  assert.equal(split?.isError, false)
  const [child] = (await readStory(roots, runId, second.id)).children
  assert.equal(child?.description, '核对出入记录')

  const { kind: _kind, ...reportProposal } = simulation
  let receipts = 0
  const reportTool = createStoryReportTool(roots, direct, async (node, upper, submitted) => {
    assert.equal(node.storyId, first.id)
    assert.equal(upper.storyId, rootId)
    assert.deepEqual(submitted, reportProposal)
    receipts++
    return '直属上级已接收'
  })
  const [prematureReport] = await callStoryTool(roots, reportTool, reportProposal)
  assert.match(prematureReport?.text ?? '', /尚未保存演绎结果/)
  assert.equal(receipts, 0)
  const scene = await createStoryScene(roots, runId, first.id, { order: 1, situation: '北门', preparation: '与守卫讨论' })
  await store.saveSceneResult(runId, first.id, scene.sceneId, { status: 'completed', simulation })
  assert.deepEqual(await readSettledStoryMaterials(roots), [])
  await store.saveStoryStep({ formatVersion: 1, ...direct, kind: 'simulation', value: simulation })
  const [reported, repeatedReport] = await callStoryTool(roots, reportTool, reportProposal, reportProposal)
  assert.equal(reported?.isError, false)
  assert.match(repeatedReport?.text ?? '', /已有回报/)
  assert.equal(receipts, 1)
  const result = (await readStory(roots, runId, first.id)).result
  assert.equal(result?.receipt, '直属上级已接收')
  assert.deepEqual(result?.formatVersion === 2 && result.sceneIds, [scene.sceneId])
  assert.deepEqual(await readSettledStoryMaterials(roots), [{
    runId, storyId: first.id, description: first.description, report: reportProposal,
    scenes: [{ sceneId: scene.sceneId, order: 1, situation: '北门', status: 'completed', simulation }],
  }])

  const assessmentTool = createStoryAssessmentTool(roots, parent)
  const assessment = JSON.parse(achieved)
  const [pending] = await callStoryTool(roots, assessmentTool, assessment)
  assert.match(pending?.text ?? '', /子项均已完成或取消/)
  assert.ok(child)
  await store.saveStoryChoice({ formatVersion: 1, runId, parentStoryId: second.id, childStoryId: child.id, description: child.description,
    decision: 'cancel', reason: '记录已由上级提供' })
  const supplement = { status: 'supplement', reason: '还需确认商队身份', description: '复查商队账册' }
  const [supplemented, waiting] = await callStoryTool(roots, assessmentTool, supplement, assessment)
  assert.equal(supplemented?.isError, false)
  assert.match(waiting?.text ?? '', /子项均已完成或取消/)
  const extra = (await readStory(roots, runId, second.id)).children.find(item => item.description === supplement.description)
  assert.ok(extra)
  await store.saveStoryChoice({ formatVersion: 1, runId, parentStoryId: second.id, childStoryId: extra.id, description: extra.description,
    decision: 'cancel', reason: '上级确认账册已经核实' })
  const [duplicateSupplement, assessed] = await callStoryTool(roots, assessmentTool, supplement, assessment)
  assert.match(duplicateSupplement?.text ?? '', /最多补充一个/)
  assert.equal(assessed?.isError, false)
  assert.deepEqual(await store.readStoryStep(runId, second.id, 'assessment'),
    { formatVersion: 1, ...parent, kind: 'assessment', value: assessment })
})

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
  await advanceStory({ ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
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
  await advanceStory({ ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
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
      let calls = 0
      const adapter = new class extends LlmAdapter {
        override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
          assert.deepEqual(options.tools?.map(tool => tool.name), ['run_story_scenes'])
          const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
          if (results.length === 0 || results.length === 1) {
            if (results.length === 1) {
              assert.equal(results[0]?.isError, true)
              assert.equal(calls, 0)
            }
            yield { type: 'block-end', index: 0, block: { type: 'tool-call',
              id: `scene-call-${results.length}` as ToolCallId, name: 'run_story_scenes',
              arguments: results.length === 0 ? '{"storyId":"other-story"}' : '{}' } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          assert.equal(results.length, 2)
          assert.equal(results[1]?.isError, false)
          assert.deepEqual(results[1]?.content, [{ type: 'text', text: JSON.stringify(result) }])
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '已取得场景结算' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }()
      const scope = await openStoryDirectors({ ...roots, adapter }, {
        workingDirectory: roots.collaborationRoot,
        tools: [createRunStoryScenesTool(toolSignal => {
          calls++
          return execution.simulate(input, AbortSignal.any([signal, toolSignal]))
        })],
      })()
      try {
        const agent = await scope.create('child-director')
        assert.equal((await agent.run({ prompt: '读取当前故事的场景结算。' })).content, '已取得场景结算')
        assert.equal(calls, 1)
      } finally {
        await scope.dispose()
      }
      return result
    },
  }, plan.id)
})

test('场景向直接上级求助，复用相同裁决并按终止决定收尾', async t => {
  for (const action of ['continue', 'adjust', 'terminate'] as const) {
    await t.test(action, async subtest => {
      const { baseOptions: roots, plan } = await setup(subtest, ['北门交涉'])
      const sessionRoot = join(roots.planRoot, '..', 'sessions')
      await mkdir(sessionRoot)
      const decision = { action, reason: '按上级判断处理', ...(action === 'adjust' ? { direction: '先讨论滩地界址' } : {}) }
      const responses = [...leaf('北门交涉').slice(0, 3), report, JSON.stringify(decision), report, '已接收', achieved]
      const stopped = action === 'terminate'
      const story = new ScriptedAdapter(stopped ? responses.slice(0, 5) : responses)
      let requests = 0
      let plans = 0
      const scene = new class extends LlmAdapter {
        override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
          const planning = options.tools?.some(tool => tool.name === 'plan_scene_continuation')
          const results = options.messages.filter(message => message.source.kind === 'tool')
          let call: { name: string; args: object } | undefined
          if (planning && !results.length) {
            plans++
            if (plans > 1 && decision.direction) assert.ok(JSON.stringify(options.messages).includes(decision.direction))
            call = { name: 'plan_scene_continuation', args: plans === 1
              ? { remaining: ['议事'], situation: '北门议事', preparation: '听取上级意见' } : { remaining: [] } }
          } else if (!planning) {
            if (results.length) assert.ok(JSON.stringify(results).includes(decision.direction ?? decision.reason))
            if (requests < 2) {
              requests++
              call = { name: 'request_scene_assistance', args: { task: '当前任务应怎样推进？' } }
            }
          }
          if (call) {
            yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `call-${plans}-${requests}` as ToolCallId,
              name: call.name, arguments: JSON.stringify(call.args) } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '本轮结束' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }()
      const execution = bindStoryScenes(roots, () => ({ director: { provider: 'test', model: 'scene', adapter: scene, sessionRoot } }))
      const open = (adapter: ScriptedAdapter) => {
        const options = { ...roots, adapter, simulate: execution.simulate }
        return openStoryTreeExecution(options, openStoryDirectors(options), plan.id)
      }
      const resume = stopped ? new ScriptedAdapter(responses.slice(5)) : story
      if (stopped) {
        await assert.rejects((await open(story)).advance(), /子导演回报/)
        assert.equal(story.requests.length, 6)
      }
      const result = await (await open(resume)).advance()
      assert.equal(result.status, 'completed')
      assert.equal(result.completedCount, stopped ? 0 : 1)
      assert.equal(requests, stopped ? 1 : 2)
      assert.equal(plans, stopped ? 1 : 2)
      assert.equal(resume.requests.length, stopped ? 3 : 8)
      const { children } = await readStory(roots, plan.id)
      const scenes = await listStoryScenes(roots, plan.id, children[0]!.id)
      assert.deepEqual(scenes.map(entry => entry.status), [stopped ? 'terminated' : 'completed'])
      const intents = (await readdir(roots.collaborationRoot)).filter(name => name.includes('.story-assistance.'))
      assert.equal(intents.length, 1)
    })
  }
})

test('结算后中断只补未完成的子故事回报、接收或父级评估', async t => {
  const steps = [...leaf('北门交涉'), achieved]
  for (const checkpoint of [3, 4, 5]) {
    await t.test(`已完成 ${checkpoint} 个故事导演请求`, async subtest => {
      const { baseOptions: roots, plan } = await setup(subtest, ['北门交涉'])
      let simulations = 0
      const simulate: Parameters<typeof advanceStory>[0]['simulate'] = async input => {
        simulations++
        const scene = await createStoryScene(roots, input.runId, input.storyId, { order: 1, situation: '北门', preparation: '核对' })
        await input.recordSceneResult(scene.sceneId, { status: 'completed', simulation })
        return simulation
      }
      const open = (responses: string[]) => {
        const director = new ScriptedAdapter(responses)
        const options = { ...roots, adapter: director, simulate }
        return { execution: openStoryTreeExecution(options, openStoryDirectors(options), plan.id), director }
      }
      const first = await open(steps.slice(0, checkpoint)).execution
      const boundary = { 3: /子导演回报/, 4: /上级接收回执/, 5: /父导演评估/ }[checkpoint]
      assert.ok(boundary)
      await assert.rejects(first.advance(), boundary)
      assert.equal((await first.inspect()).status, 'needs-review')
      const retry = open(steps.slice(checkpoint))
      const finished = await (await retry.execution).advance()
      assert.equal(finished.status, 'completed')
      assert.equal(finished.completedCount, 1)
      assert.equal(simulations, 1)
      assert.equal(retry.director.requests.length, steps.length - checkpoint)
      if (checkpoint === 4) assert.match(JSON.stringify(retry.director.requests[0]?.messages), /接收下级故事回报/)
    })
  }
})

const unexpectedRuntime = {
  async decide(): Promise<never> { throw new Error('原运行不能切换演绎决定') },
  async perform(): Promise<never> { throw new Error('原运行不能切换场景执行') },
  async assess(): Promise<never> { throw new Error('原运行不能切换父级评估') },
}

test('中断的同一批保留计数，下一批可以指定新的数量', async t => {
  const tasks = ['甲', '乙', '丙', '丁']
  const { baseOptions: roots, plan } = await setup(t, tasks)
  let interrupted = true
  const visits: string[] = []
  const simulate: Parameters<typeof advanceStory>[0]['simulate'] = async input => {
    visits.push(input.preparation)
    if (input.preparation === '乙' && interrupted) throw new Error('演绎中断')
    return simulation
  }
  const open = (limit: number, responses: string[], runtime?: typeof unexpectedRuntime) => {
    const options = { ...roots, limit, adapter: new ScriptedAdapter(responses), simulate }
    return openStoryTreeExecution(options, openStoryDirectors(options), plan.id, runtime)
  }
  const first = await open(2, [...leaf('甲'), ...leaf('乙').slice(0, 3)])
  await assert.rejects(first.advance(), /演绎中断/)
  interrupted = false
  const resumed = await (await open(1, [report, '收到乙'], unexpectedRuntime)).advance()
  assert.equal(resumed.status, 'paused')
  assert.equal(resumed.completedCount, 2)
  assert.deepEqual(visits, ['甲', '乙', '乙'])
  const next = await (await open(1, leaf('丙'), unexpectedRuntime)).advance()
  assert.equal(next.status, 'paused')
  assert.equal(next.completedCount, 3)
  assert.deepEqual(visits, ['甲', '乙', '乙', '丙'])
})

test('同一规划的两个执行入口只有一个进入故事树演绎', async t => {
  const { baseOptions: roots, plan } = await setup(t, ['北门交涉'])
  let enter!: () => void
  let release!: () => void
  const entered = new Promise<void>(resolve => { enter = resolve })
  const released = new Promise<void>(resolve => { release = resolve })
  let count = 0
  const options = { ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
    async simulate() {
      count++
      enter()
      await released
      return simulation
    },
  }
  const first = await openStoryTreeExecution(options, openStoryDirectors(options), plan.id)
  const second = await openStoryTreeExecution(options, openStoryDirectors(options), plan.id, unexpectedRuntime)
  assert.equal((await first.inspect()).status, 'not-started')
  const active = first.advance()
  try {
    await Promise.race([entered, active])
    await assert.rejects(second.advance(), /故事已有执行者/)
  } finally { release() }
  assert.equal((await active).status, 'completed')
  assert.equal((await second.advance()).status, 'completed')
  assert.equal(count, 1)
})
