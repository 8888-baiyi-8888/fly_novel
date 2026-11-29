import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { FsVersion } from '@fly-novel/fs'
import { CharacterStore } from '@fly-novel/character'
import { openStoryRunWorkflow, type StoryRunWorkflowOptions } from '../../../app/story-run-workflow.js'
import { inspectStoryProgress, listStoryScenes, openStoryEvents, readStory } from '../../../app/story-workflow.js'
import type { CharacterResponse } from '../scene/character-participation.js'
import { achieved, advance, createTestDirectory, ScriptedAdapter, task, report } from './fixtures.js'

async function fixture(t: TestContext, responses: string[] = ['{"kind":"planned","events":["北门交涉"]}']) {
  const root = await createTestDirectory(t, 'story-run-')
  const planRoot = join(root, 'plans')
  const collaborationRoot = join(root, 'stories')
  const runRoot = join(root, 'runs')
  const readRoot = join(root, 'world')
  await Promise.all([planRoot, collaborationRoot, runRoot, readRoot].map(path => mkdir(path)))
  const deliveryId = randomUUID()
  const worldId = '曲水城'
  const target = { kind: 'file' as const, ownerAgentId: 'main', path: 'main/city.md' }
  const content = '夜间闭门'
  const adapter = new ScriptedAdapter(responses)
  const selection = { task: '安置商队', delivery: [{ target, category: 'setting' as const }] }
  const binding: StoryRunWorkflowOptions['binding'] = {
    deliveryId,
    world: { worldId, readRoot, confirmedRoot: readRoot, catalogRoot: readRoot,
      mainAgent: { agentId: 'main', writableRoot: readRoot }, agents: [] },
    async readDelivery() {
      return { worldId, deliveryId, version: FsVersion('1'), formatVersion: 1, reviewVersion: '1', notes: [], uncovered: [], deferred: [], acknowledgedUncovered: [],
        artifacts: [{ target, content, version: '1', digest: createHash('sha256').update(content).digest('hex') }] }
    },
  }
  return { options: { planRoot, collaborationRoot, runRoot, protectedRoots: [], binding, configurationVersion: 'fixture-1',
    director: { provider: 'fixture', model: 'fixture', adapter } }, selection, adapter, runId: randomUUID() }
}

test('开始请求固定规划身份，重开后重读，版本和请求冲突分别拒绝', async t => {
  const { options, selection, adapter, runId } = await fixture(t)
  const first = await openStoryRunWorkflow(options)
  try {
    await assert.rejects(openStoryRunWorkflow(options), /已有可信写入者/)
    const [plan, same] = await Promise.all([first.start(runId, selection), first.start(runId, selection)])
    assert.deepEqual(same, plan)
    assert.equal(adapter.requests.length, 1)
    assert.equal((await first.read(runId))?.manifest.planId, plan.id)
    const view = await first.diagnose(runId)
    assert.equal(view.status, 'ready')
    assert.deepEqual(await first.diagnose(runId), view)
    await assert.rejects(first.start(runId, { ...selection, task: '另外一轮' }), /不同开始请求/)
  } finally { await first.close() }
  const reopened = await openStoryRunWorkflow(options)
  try { assert.equal((await reopened.start(runId, selection)).outcome.kind, 'planned') }
  finally { await reopened.close() }
  assert.equal(adapter.requests.length, 1)
  const changed = await openStoryRunWorkflow({ ...options, configurationVersion: 'fixture-2' })
  try {
    await assert.rejects(changed.read(runId), /配置已变化/)
    assert.equal((await changed.diagnose(runId)).issue, 'stale')
  }
  finally { await changed.close() }
  const path = join(options.runRoot, `${runId}.manifest.run.json`)
  const saved = JSON.parse(await readFile(path, 'utf8'))
  await writeFile(path, JSON.stringify({ ...saved, formatVersion: 999 }))
  const corrupted = await openStoryRunWorkflow(options)
  try {
    await assert.rejects(corrupted.read(runId))
    assert.equal((await corrupted.diagnose(runId)).issue, 'corrupt')
  }
  finally { await corrupted.close() }
})

async function characterOptions(t: TestContext, data: Awaited<ReturnType<typeof fixture>>, response: CharacterResponse = {
  kind: 'respond', speech: [{ text: '城门已经关闭', channel: 'normal', intendedCharacterIds: [] }], actions: [],
}) {
  const world = data.options.binding.world
  const path = join(world.readRoot, 'characters')
  await mkdir(path)
  const store = await CharacterStore.open(path, true)
  t.after(() => store.close())
  const { id: characterId } = await store.create({ name: '守卫', summary: '值守城门', categories: {}, body: '夜间守卫' })
  const candidate = { characterId, version: (await store.readVersioned(characterId)).version, presence: '城门值守' }
  const role = new ScriptedAdapter([JSON.stringify(response)])
  const config: NonNullable<StoryRunWorkflowOptions['execution']> = {
    review: { policy: { kind: 'indefinite' } },
    scene: { maxEvents: 5, characters: { store, ownerAgentId: 'characters',
      configure: () => ({ provider: 'fixture', model: 'fixture', adapter: role, version: '1', timeoutMs: 5000 }) },
      async prepare() {
        return { candidates: [candidate], initialCandidates: [characterId],
          async grants(_, scene) {
            return [{ characterId, sceneId: scene.sceneId, category: 'profile', content: '夜间守卫', basis: '档案', source: { kind: 'profile' } },
              { characterId, sceneId: scene.sceneId, category: 'observation', content: scene.situation, basis: '当前场景', source: { kind: 'scene', field: 'situation' } }]
          },
          async conditions() { return { version: '1', participants: [{ characterId, position: '北门', hearing: 'clear', sight: 'clear', basis: '在场' }] } },
          allowObservation: () => true,
        }
      },
    },
  }
  return { role, characterId, options: { ...data.options, execution: config, binding: { ...data.options.binding,
    world: { ...world, agents: [{ agentId: 'characters', writableRoot: store.rootDirectory }] } } } }
}

test('正式入口从交付经用户审阅和真实角色编排到根回报', async t => {
  const responses = ['{"kind":"planned","events":["北门交涉"]}']
  const data = await fixture(t, responses)
  const { options, characterId, role } = await characterOptions(t, data)
  responses.push(advance, task, '{"kind":"direct","preparation":"核对闭门"}',
    JSON.stringify({ participants: [{ characterId, invitation: '回答商队' }] }),
    JSON.stringify({ perceptions: [{ characterId, status: 'not-received', reason: '本人发言', observations: [] }], next: { kind: 'end', reason: '交涉结束' } }),
    report, '已接收', achieved)
  const first = await openStoryRunWorkflow(options)
  const { runId, selection } = data
  try {
    await first.start(runId, selection)
    const paused = await first.advance(runId, (await first.diagnose(runId)).version)
    assert.equal(paused.status, 'awaiting-review')
    assert.equal(role.requests.length, 0)
  } finally { await first.close() }
  const next = await openStoryRunWorkflow(options)
  try {
    const paused = await next.diagnose(runId)
    assert.equal(paused.status, 'awaiting-review')
    await next.submitReview(runId, paused.batch!, paused.review, { kind: 'select', optionId: 'original' })
    const confirmed = await next.diagnose(runId)
    assert.equal(confirmed.status, 'review-ready')
    const result = await next.advance(runId, confirmed.version)
    assert.equal(result.status, 'completed')
    assert.equal(role.requests.length, 1)
    await assert.rejects(next.advance(runId, confirmed.version), /诊断版本已变化/)
  } finally { await next.close() }
})

test('从已有角色响应和已保存导演回报继续，只补做缺失步骤并建立下一轮', async t => {
  const responses = ['{"kind":"planned","events":["北门交涉"]}']
  const data = await fixture(t, responses)
  const { options, characterId, role } = await characterOptions(t, data)
  const scene = options.execution.scene
  let interrupt = true
  const settings = { ...options, execution: { ...options.execution, review: undefined, scene: {
    ...scene,
    async prepare(input: Parameters<typeof scene.prepare>[0]) {
      const prepared = await scene.prepare(input)
      return { ...prepared, async conditions(...args: Parameters<typeof prepared.conditions>) {
        if (interrupt) { interrupt = false; throw new Error('角色响应保存后中断') }
        return prepared.conditions(...args)
      } }
    },
  } } }
  responses.push(advance, task, '{"kind":"direct","preparation":"核对闭门"}',
    JSON.stringify({ participants: [{ characterId, invitation: '回答商队' }] }))
  const { runId, selection } = data
  const first = await openStoryRunWorkflow(settings)
  try {
    await first.start(runId, selection)
    await assert.rejects(first.startNext(runId, randomUUID(), selection), /尚未形成/)
    await assert.rejects(first.advance(runId, (await first.diagnose(runId)).version), /响应保存后中断/)
    const view = await first.diagnose(runId)
    assert.equal(view.status, 'needs-review')
    assert.equal(view.scenes[0]?.participation[0]?.status, 'responded')
    assert.equal(view.scenes[0]?.sequence, 0)
  } finally { await first.close() }
  const second = await openStoryRunWorkflow(settings)
  responses.push(JSON.stringify({ perceptions: [{ characterId, status: 'not-received', reason: '本人发言', observations: [] }], next: { kind: 'end', reason: '结束' } }), report)
  try {
    await assert.rejects(second.advance(runId, (await second.diagnose(runId)).version), (error: unknown) => {
      assert.ok(error instanceof Error && error.cause instanceof Error)
      assert.equal(error.message, '[模型调用失败] 上级接收回执（错误码 UNKNOWN）')
      assert.equal(error.cause.message, '缺少测试响应')
      return true
    })
    assert.equal(role.requests.length, 1)
    const view = await second.diagnose(runId)
    assert.equal(view.status, 'needs-review')
    assert.equal(view.scenes[0]?.status, 'completed')
  } finally { await second.close() }
  const third = await openStoryRunWorkflow(settings)
  try {
    const calls = data.adapter.requests.length
    responses.push('原回报已接收', achieved, '{"kind":"planned","events":["天亮后再议"]}')
    const finished = await third.advance(runId, (await third.diagnose(runId)).version)
    assert.equal(finished.status, 'completed')
    assert.equal(data.adapter.requests.length - calls, 2)
    assert.equal(role.requests.length, 1)
    const successor = randomUUID()
    const nextInput = { ...selection, task: '天亮后核对入城条件' }
    const next = await third.startNext(runId, successor, nextInput)
    assert.equal((await third.read(successor))?.manifest.previous?.runId, runId)
    assert.notEqual(next.id, finished.planId)
    assert.deepEqual(await third.startNext(runId, successor, nextInput), next)
  } finally { await third.close() }
})

test('真实试跑的单人单回合在调度格式出错后复用已保存的回应和行动判断', async t => {
  const responses = ['{"kind":"planned","events":["北门交涉"]}']
  const data = await fixture(t, responses)
  const { options, characterId, role } = await characterOptions(t, data, {
    kind: 'respond', speech: [], actions: ['查看水位'],
  })
  const { runId, selection } = data
  const execution = { ...options.execution, review: undefined }
  const invalid = JSON.stringify({ perceptions: [], next: { kind: 'respond', characterId, trigger: { kind: 'self' } } })
  responses.push(advance, task, '{"kind":"direct","preparation":"查看水位"}',
    JSON.stringify({ participants: [{ characterId, invitation: '查看水位' }] }),
    JSON.stringify([{ index: 0, status: 'succeeded', reason: '确实看过', observable: '已查看水位' }]),
    invalid, invalid)
  const first = await openStoryRunWorkflow({ ...options, execution })
  try {
    await first.start(runId, selection)
    await assert.rejects(first.advance(runId, (await first.diagnose(runId)).version), /observation.*initiative/)
    const pending = await first.diagnose(runId)
    assert.equal(pending.status, 'needs-review')
    assert.equal(pending.scenes[0]?.sequence, 1)
    assert.equal(pending.scenes[0]?.participation[0]?.status, 'responded')
  } finally { await first.close() }
  const settings = { ...options, execution: { ...execution, scene: { ...execution.scene, maxEvents: 1, finishAfterInitialResponse: true } } }
  const reopened = await openStoryRunWorkflow(settings)
  try {
    const calls = data.adapter.requests.length
    responses.push(report, '已接收', achieved)
    assert.equal((await reopened.advance(runId, (await reopened.diagnose(runId)).version)).status, 'completed')
    assert.equal(role.requests.length, 1)
    assert.equal(data.adapter.requests.length - calls, 3)
  } finally { await reopened.close() }
})

test('正式入口从规划到评估均能修正模型输出，只保存一次有效参与和行动', async t => {
  const fence = (json: string) => '\x60\x60\x60json\n' + json + '\n\x60\x60\x60'
  const responses = ['{"kind":"unknown"}', fence('{"kind":"planned","events":["查看水位"]}')]
  const data = await fixture(t, responses)
  const { options, characterId } = await characterOptions(t, data)
  const role = new ScriptedAdapter(['我先看看水尺。', fence('{"kind":"respond","speech":[],"actions":["观察水尺"]}')])
  const original = options.execution.scene
  const scene = { ...original, maxEvents: 1, finishAfterInitialResponse: true,
    characters: { ...original.characters, configure: (id: string) => ({ ...original.characters.configure(id), adapter: role, repairFirstResponse: true }) } }
  responses.push(
    '{"decision":"advance","reason":"继续"}', advance,
    '{"goal":"少了背景"}', fence(task),
    '{"kind":"direct","preparation":"码头","mapNeed":null}', '{"kind":"direct","preparation":"码头"}',
    '{"participants":[]}', JSON.stringify({ participants: [{ characterId, invitation: '观察水尺' }] }),
    '[{"index":1,"status":"succeeded","reason":"顺序号错误"}]',
    '[{"index":0,"status":"succeeded","reason":"已看清","observable":"角色读取了水尺"}]',
    '{"summary":"缺字段"}', fence(report), '已接收', '{"status":"done"}', achieved,
  )
  const service = await openStoryRunWorkflow({ ...options, execution: { ...options.execution, review: undefined, scene } })
  try {
    const plan = await service.start(data.runId, data.selection)
    const result = await service.advance(data.runId, (await service.diagnose(data.runId)).version)
    assert.equal(result.status, 'completed')
    assert.equal(role.requests.length, 2)
    assert.doesNotMatch(JSON.stringify(role.requests[1]), /我先看看水尺/)
    const names = await readdir(options.collaborationRoot)
    assert.equal(names.filter(name => name.startsWith(plan.id) && name.endsWith('.character-result.json')).length, 1)
    assert.equal(names.filter(name => name.startsWith(plan.id) && name.endsWith('.actions.json')).length, 1)
    assert.equal(names.filter(name => name.startsWith(plan.id) && name.endsWith('.adopted-event.json')).length, 1)
  } finally { await service.close() }
})

test('未装配地图的运行恢复时只重试导演决定，之后正常演绎', async t => {
  const invalid = '{"kind":"direct","preparation":"查看码头","mapNeed":null}'
  const responses = ['{"kind":"planned","events":["核对码头水位"]}', advance, task, invalid, invalid]
  const data = await fixture(t, responses)
  const { options, characterId, role } = await characterOptions(t, data)
  const settings = { ...options, execution: { ...options.execution, review: undefined,
    scene: { ...options.execution.scene, finishAfterInitialResponse: true } } }
  const { runId, selection } = data
  const first = await openStoryRunWorkflow(settings)
  try {
    await first.start(runId, selection)
    await assert.rejects(first.advance(runId, (await first.diagnose(runId)).version), /Unrecognized key.*mapNeed/)
    const pending = await first.diagnose(runId)
    assert.equal(pending.status, 'needs-review')
    assert.equal(pending.scenes.length, 0)
    assert.equal(role.requests.length, 0)
  } finally { await first.close() }
  const reopened = await openStoryRunWorkflow(settings)
  try {
    const calls = data.adapter.requests.length
    responses.push(invalid, '{"kind":"direct","preparation":"在现有码头查看水位"}',
      JSON.stringify({ participants: [{ characterId, invitation: '查看水位' }] }), report, '已接收', achieved)
    assert.equal((await reopened.advance(runId, (await reopened.diagnose(runId)).version)).status, 'completed')
    assert.equal(role.requests.length, 1)
    const newCalls = data.adapter.requests.slice(calls)
    assert.match(JSON.stringify(newCalls[0]), /不装配地图补充/)
    assert.match(JSON.stringify(newCalls[1]), /不得含 mapNeed/)
    assert.equal(newCalls.length, 6)
  } finally { await reopened.close() }
})

test('行动判断恢复时复用角色回应，待定行动不会产生可观察效果', async t => {
  const malformed = '[{"index":0,"status":"pending","reason":"不在协议中"}]'
  const responses = ['{"kind":"planned","events":["核对码头水位"]}']
  const data = await fixture(t, responses)
  const { options, characterId, role } = await characterOptions(t, data, {
    kind: 'respond', speech: [], actions: ['核对水位', '辨认浸水界桩'],
  })
  const settings = { ...options, execution: { ...options.execution, review: undefined,
    scene: { ...options.execution.scene, finishAfterInitialResponse: true } } }
  responses.push(advance, task, '{"kind":"direct","preparation":"查看码头"}',
    JSON.stringify({ participants: [{ characterId, invitation: '查看水位' }] }), malformed, malformed)
  const { runId, selection } = data
  const first = await openStoryRunWorkflow(settings)
  const plan = await first.start(runId, selection)
  try {
    await assert.rejects(first.advance(runId, (await first.diagnose(runId)).version), /Invalid discriminator/)
    const view = await first.diagnose(runId)
    assert.equal(view.status, 'needs-review')
    assert.equal(view.scenes[0]?.participation[0]?.status, 'responded')
    assert.equal(view.scenes[0]?.sequence, 1)
  } finally { await first.close() }
  responses.push(JSON.stringify([
    { index: 0, status: 'succeeded', reason: '看清了水尺', observable: '记录了水位' },
    { index: 1, status: 'unresolved', reason: '界桩浸水，身份仍待核查', observable: '未经确认的标记' },
  ]), report, '已接收', achieved)
  const reopened = await openStoryRunWorkflow(settings)
  try {
    assert.equal((await reopened.advance(runId, (await reopened.diagnose(runId)).version)).status, 'completed')
    assert.equal(role.requests.length, 1)
    const child = (await readStory(options, plan.id)).children[0]!
    assert.equal(child.status, 'completed')
    assert.equal(child.result.formatVersion, 2)
    const event = await openStoryEvents(options, { worldId: options.binding.world.worldId, runId: plan.id })
      .read({ runId: plan.id, storyId: child.id, sceneId: child.result.sceneIds[0]! })
    assert.equal(event.sequence[0]?.actions[0]?.observable, '记录了水位')
    assert.equal(event.sequence[0]?.actions[1]?.status, 'unresolved')
    assert.equal(event.sequence[0]?.actions[1]?.observable, undefined)
  } finally { await reopened.close() }
})

test('子导演拒绝未结算行动收尾，恢复后为同一个子故事自动续场', async t => {
  const responses = ['{"kind":"planned","events":["查看涨水并安置商队"]}']
  const data = await fixture(t, responses)
  const { options, characterId } = await characterOptions(t, data)
  const baseScene = options.execution.scene
  const role = new ScriptedAdapter(['寻找水尺', '查看沟壁湿痕', '对照旧踏痕', '查看脚边积水', '引领商队至高处'].map(action =>
    JSON.stringify({ kind: 'respond', speech: [], actions: [action] })))
  const progressLog: string[] = []
  const settings = { ...options, execution: { ...options.execution, review: undefined, scene: {
    ...baseScene, directScenes: true, maxEvents: 1, continueUntilStoryEnds: true, log: (message: string) => progressLog.push(message),
    characters: { ...baseScene.characters, configure: (id: string) => ({ ...baseScene.characters.configure(id), adapter: role }) },
    async prepare(input: Parameters<typeof baseScene.prepare>[0]) {
      const prepared = await baseScene.prepare(input)
      return { ...prepared, async conditions(...args: Parameters<typeof prepared.conditions>) {
        const conditions = await prepared.conditions(...args)
        return { ...conditions, participants: conditions.participants.map(person => ({
          ...person, initiative: { id: 'check', description: '沿现有线索核查水情' },
        })) }
      } }
    },
  } } }
  const selected = JSON.stringify({ participants: [{ characterId, invitation: '查看现场' }] })
  const decision = (next: object) => JSON.stringify({
    perceptions: [{ characterId, status: 'not-received', reason: '本人行动', observations: [] }], next,
  })
  const end = decision({ kind: 'end', reason: '核查结束' })
  const { runId, selection } = data
  responses.push(advance, task, '{"kind":"direct","preparation":"确认水情"}', selected,
    '[{"index":0,"status":"unresolved","reason":"水尺位置未知"}]', end,
    decision({ kind: 'review', reason: '需要已有线索' }))
  const first = await openStoryRunWorkflow(settings)
  let planId: string
  let childId: string
  try {
    planId = (await first.start(runId, selection)).id
    await assert.rejects(first.advance(runId, (await first.diagnose(runId)).version), /需要已有线索/)
    assert.deepEqual(progressLog, [
      '[场景 1] 准备新场景',
      '[场景 1] 等待子导演选择首位角色',
      '[场景 1] 等待角色第 1 次回应',
      '[场景 1] 第 1 次互动 · 判断 1 个行动',
      '[场景 1] 第 1 次互动 · 判断下一步',
    ])
    assert.equal((await first.diagnose(runId)).status, 'needs-review')
    childId = (await readStory(options, planId)).children[0]!.id
    assert.deepEqual((await listStoryScenes(options, planId, childId)).map(scene => scene.status), ['pending'])
  } finally { await first.close() }
  const draft = join(options.collaborationRoot, 'substories', `substory-${childId}.md`)
  await assert.rejects(readFile(draft), { code: 'ENOENT' })

  const initiative = decision({ kind: 'respond', characterId, trigger: { kind: 'initiative', id: 'check' } })
  responses.push(initiative, '[{"index":0,"status":"succeeded","reason":"看清沟壁","observable":"积水还在上涨"}]', initiative, initiative)
  progressLog.length = 0
  const interrupted = await openStoryRunWorkflow(settings)
  try {
    await assert.rejects(interrupted.advance(runId, (await interrupted.diagnose(runId)).version), /修正后仍未通过核查.*独立触发依据已用/)
    assert.equal(role.requests.length, 2)
    assert.deepEqual(progressLog.slice(0, 3), [
      '[场景 1] 读取已有进度',
      '[场景 1] 第 1 次互动 · 判断下一步',
      '[场景 1] 等待角色第 2 次回应',
    ])
    assert.ok(progressLog.includes('[场景 1] 第 1 次互动已处理，继续推进本场'))
    const prompt = JSON.stringify(data.adapter.requests.at(-1)?.messages)
    assert.match(prompt, /积水还在上涨/)
    assert.doesNotMatch(prompt, /沿现有线索核查水情/)
  } finally { await interrupted.close() }

  responses.push(JSON.stringify({
    perceptions: [{ characterId, status: 'received', reason: '看清积水', observations: [{ kind: 'effect', index: 0 }] }],
    next: { kind: 'respond', characterId, trigger: { kind: 'observation', index: 0 } },
  }), '[{"index":0,"status":"unresolved","reason":"原踏痕位置缺少依据"}]',
    decision({ kind: 'respond', characterId, trigger: { kind: 'recovery', index: 0 } }),
    '[{"index":0,"status":"succeeded","reason":"看清积水","observable":"水漫过了脚边低处"}]', end,
    '{"kind":"next","reason":"水情已确认，仍需安置商队","scene":{"goal":"安置商队","situation":"商队在城门低处等候","preparation":"带商队避开低处"}}',
    selected, '[{"index":0,"status":"succeeded","reason":"高处可用","observable":"商队已到高处"}]', end,
    '{"kind":"review","reason":"需要复核安置目标"}')
  const reopened = await openStoryRunWorkflow(settings)
  try {
    await assert.rejects(reopened.advance(runId, (await reopened.diagnose(runId)).version), /需要复核安置目标/)
    assert.deepEqual((await listStoryScenes(options, planId, childId)).map(scene => scene.status), ['completed', 'pending'])
    const document = await readFile(draft, 'utf8')
    assert.match(document, /积水还在上涨/)
    assert.doesNotMatch(document, /场景 2|商队已到高处/)
    const nextSceneLog = progressLog.indexOf('[场景 2] 准备新场景')
    assert.ok(nextSceneLog > 0)
    assert.equal(progressLog[nextSceneLog - 1], '[场景 1] 已结算，将续演下一场')
    assert.equal(progressLog.at(-1), '[场景 2] 等待子导演核查场景能否收尾、是否需要续场')
  } finally { await reopened.close() }

  responses.push(end, '{"kind":"finish","reason":"商队已到高处"}', report, '已接收', achieved)
  const finished = await openStoryRunWorkflow(settings)
  try {
    assert.equal((await finished.advance(runId, (await finished.diagnose(runId)).version)).status, 'completed')
    assert.equal(progressLog.at(-1), '[场景 2] 已结算，进入子故事回报')
    assert.equal(role.requests.length, 5)
    assert.match(JSON.stringify(role.requests[2]?.messages), /看见结果：积水还在上涨/)
    const recoveredPrompt = JSON.stringify(role.requests[3]?.messages)
    assert.match(recoveredPrompt, /刚才的尝试结果仍未确认.*对照旧踏痕/)
    assert.doesNotMatch(recoveredPrompt, /原踏痕位置缺少依据/)
    const child = (await readStory(options, planId)).children[0]!
    assert.equal(child.id, childId)
    assert.equal(child.status, 'completed')
    assert.equal(child.result.formatVersion, 2)
    assert.equal(child.result.sceneIds.length, 2)
    assert.equal((await inspectStoryProgress(options, planId)).completedCount, 1)
    const document = await readFile(draft, 'utf8')
    assert.deepEqual(document.match(/^## 场景 \d+$/gm), ['## 场景 1', '## 场景 2'])
    assert.match(document, /积水还在上涨[\s\S]*商队已到高处/)
    assert.doesNotMatch(document, /水尺位置未知|待确认/)
  } finally { await finished.close() }
})

test('曲水城正式样例跨进程保留审阅、角色响应和已应用状态', { timeout: 30000 }, async t => {
  const entry = join(__dirname, '../../../app/story-run-example.js')
  function subprocess(args: string[], code = 0) {
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 10000 })
    if (result.error) throw result.error
    assert.equal(result.status, code, result.stderr || result.stdout)
    return result.stdout
  }
  const opened = JSON.parse(subprocess([entry]))
  const root = String(opened.root)
  t.after(async () => {
    assert.equal(dirname(root), await realpath(resolve('tmp')))
    assert.equal(await realpath(root), root)
    await rm(root, { recursive: true, force: true })
  })
  assert.equal(opened.status, 'awaiting-review')
  assert.equal(JSON.parse(subprocess([entry, root, 'inspect'])).review.reviewId, opened.review.reviewId)
  assert.equal(JSON.parse(subprocess([entry, root, 'approve'])).status, 'review-ready')
  const exitOn = async (method: 'writeFile' | 'link', argument: number, suffix: string, code: number) => {
    const hook = join(root, `fixture-${code}.cjs`)
    await writeFile(hook, `const fs = require('node:fs/promises')
const original = fs.${method}
fs.${method} = async (...args) => {
  const result = await original(...args)
  if (String(args[${argument}]).endsWith(${JSON.stringify(suffix)})) process.exit(${code})
  return result
}
`, { flag: 'wx' })
    subprocess(['--require', hook, entry, root, 'advance'], code)
  }
  await exitOn('writeFile', 0, '.character-result.json', 71)
  const interrupted = JSON.parse(subprocess([entry, root, 'inspect']))
  assert.equal(interrupted.status, 'needs-review')
  assert.equal(interrupted.scenes[0]?.participation[0]?.status, 'responded')
  const stories = join(root, 'stories')
  const participation = (await readdir(stories)).filter(name => name.endsWith('.character-result.json'))
  assert.equal(participation.length, 1)
  await exitOn('link', 1, 'convoy-1.json', 72)
  const stateRoot = join(root, 'state')
  const recordedState = await readFile(join(stateRoot, 'convoy-1.json'), 'utf8')
  const recovered = JSON.parse(subprocess([entry, root, 'advance']))
  assert.equal(recovered.status, 'completed')
  assert.equal(recovered.completed.result.worldEvidence.current.revision, 1)
  assert.deepEqual((await readdir(stories)).filter(name => name.endsWith('.character-result.json')), participation)
  assert.equal((await readdir(stories)).filter(name => name.endsWith('.adopted-event.json')).length, 1)
  assert.equal((await readdir(stateRoot)).filter(name => name.startsWith('operation-')).length, 1)
  assert.equal(await readFile(join(stateRoot, 'convoy-1.json'), 'utf8'), recordedState)
  const successor = JSON.parse(subprocess([entry, root, 'next']))
  assert.equal(successor.status, 'ready')
  assert.notEqual(successor.planId, opened.planId)
})
