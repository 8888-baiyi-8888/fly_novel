import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { AgentManager } from '@fly-novel/harness'
import { CharacterStore } from '@fly-novel/character'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import { Session } from '@fly-novel/session'
import { ToolsService } from '@fly-novel/tools'
import { createCharacterCreator } from '../../app/agents/character-creator.js'
import { openSceneRuntime } from '../../app/story-workflow.js'
import { createSceneCharacterTool } from '../../tools/index.js'
import { bindSceneCharacters, sceneCharacterOperation as name, type SceneCharacterCandidate } from '../scene-execution/scene-character-interaction.js'
import { createStoryScene } from '../scene-execution/story-scenes.js'
import { openSceneExecution } from '../scene-execution/scene-execution.js'
import { advanceStory, achieved, leaf, ScriptedAdapter, setup, simulation } from './story-fixtures.js'

const task = '请告诉商队北门何时开放'
const answer = '守卫压低声音说：“天亮后再来。”\n他把灯往门里挪了一些。'
const profile = '守卫值夜，只接受交班后的通行登记'
const guardContext = '领队刚告诉你商队有三辆车。'
const clerkContext = '你刚收到一份新货物清单。'
const callId = 'role-call' as ToolCallId

class DirectorAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  constructor(private readonly calls: readonly object[], private readonly beforeCall?: (step: number) => void | Promise<void>,
    private readonly toolName: string = name) { super() }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const call = this.calls[this.requests.length]
    if (call) await this.beforeCall?.(this.requests.length)
    this.requests.push(options)
    if (call) {
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name: this.toolName, arguments: JSON.stringify(call) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '继续安排城外等候。' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

async function fixture(t: TestContext, includeClerk = false) {
  const { baseOptions, plan } = await setup(t, ['北门交涉'])
  const roleRoot = join(baseOptions.planRoot, '..', 'characters')
  const sessionRoot = join(baseOptions.planRoot, '..', 'sessions')
  await Promise.all([mkdir(roleRoot), mkdir(sessionRoot)])
  const store = await CharacterStore.open(roleRoot, true)
  t.after(() => store.close())
  const { id: characterId } = await store.create({ name: '守卫', summary: '值守北门', categories: {}, body: profile })
  const { id: deniedId } = await store.create({ name: '书记员', summary: '负责登记', categories: {}, body: '在城内' })
  const candidates: SceneCharacterCandidate[] = [{ characterId, version: (await store.readVersioned(characterId)).version, presence: '北门值守' }]
  if (includeClerk) candidates.push({ characterId: deniedId, version: (await store.readVersioned(deniedId)).version,
    presence: '城内登记' })
  const roots = { ...baseOptions, protectedRoots: [roleRoot] }
  const story = async (verify: (scene: Awaited<ReturnType<typeof createStoryScene>>) => Promise<void>) => {
    await assert.rejects(advanceStory({ ...roots, adapter: new ScriptedAdapter([...leaf('北门交涉'), achieved]),
      async simulate({ runId, storyId }) {
        const scene = await createStoryScene(roots, runId, storyId, { order: 1, situation: '商队在北门外', preparation: '导演专用准备信息' })
        await verify(scene)
        return simulation
      } }, plan.id), /场景尚未结算/)
  }
  const runtime = (director: LlmAdapter, role?: LlmAdapter) => openSceneRuntime(roots, {
    provider: 'test', model: 'director', sessionRoot, adapter: director,
    ...(role ? { characters: async () => ({ store, candidates, model: { provider: 'test', model: 'role', adapter: role } }) } : {}),
  })
  return { roots, runtime, story, sessionRoot, characterId, deniedId, scope: { store, candidates } }
}

function toolResult(request: GenerateOptions | undefined) {
  const message = request?.messages.filter(item => item.source.kind === 'tool').at(-1)
  const result = message?.content[0]
  assert.equal(result?.type, 'tool-result')
  return result
}

test('场景导演用已有委派工具请求角色创建，并收到独立子会话的结果', async t => {
  const { roots, story, sessionRoot } = await fixture(t)
  const readRoot = join(roots.planRoot, '..', 'world')
  const characterRoot = join(readRoot, 'characters')
  await mkdir(characterRoot, { recursive: true })
  const delegation = 'delegate_character_creator'
  const assignment = '创建一位能在北门清晨登记货物的抄写员。'
  const suggestion = '已创建抄写员的待确认设定。'
  const outputs: Array<[string, string]> = []
  const director = new DirectorAdapter([{ task: assignment }], undefined, delegation)
  const child = new class extends LlmAdapter {
    readonly requests: GenerateOptions[] = []
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.requests.push(options)
      if (this.requests.length === 1) {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'create' as ToolCallId, name: 'character_create',
          arguments: JSON.stringify({ character: { name: '阿砚', summary: '北门抄写员', categories: {}, body: '清晨负责登记货物。' } }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      assert.equal(toolResult(options).isError, false)
      yield { type: 'block-end', index: 0, block: { type: 'text', text: suggestion } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const run = await openSceneRuntime(roots, {
    provider: 'test', model: 'director', adapter: director, sessionRoot,
    onAgentOutput: (agentName, output) => outputs.push([agentName, output]),
    worldSubagents: {
      'character-creator': { sessionMode: 'create', async create({ sessionMode, initial }) {
        const agent = await createCharacterCreator({
          worldId: 'test-world', agentId: 'scene-creator', sessionId: 'creator', sessionRoot, sessionMode,
          readRoot, characterRoot, initializeCharacters: initial, provider: 'test', model: 'creator', adapter: child, defaultCharacterCount: 1,
        })
        return { agent, dispose: () => agent.dispose() }
      } },
    },
  })
  await story(async scene => {
    assert.equal((await run.run(scene)).status, 'returned')
    assert.deepEqual(director.requests[0]?.tools?.map(tool => tool.name), [delegation])
    assert.equal(toolResult(director.requests[1]).isError, false)
    assert.deepEqual(toolResult(director.requests[1]).content, [{ type: 'text', text: suggestion }])
    assert.deepEqual(outputs[0], ['角色创建 Agent', suggestion])
    assert.equal(outputs[1]?.[0], '场景导演（演绎）')
    const childMessages = JSON.stringify(child.requests[0]?.messages.filter(message => message.role === 'user'))
    assert.ok(childMessages.includes(assignment))
    assert.doesNotMatch(childMessages, /导演专用准备信息/)
    const characters = await CharacterStore.open(characterRoot)
    try {
      const [created] = await characters.query({ name: '阿砚' })
      assert.equal(created?.contentStatus, 'suggested')
    } finally { await characters.close() }
  })
})

test('场景导演通过角色工具收到自然语言原文，非法和越权请求不会运行角色', async t => {
  const { roots, story, runtime, sessionRoot, characterId, deniedId, scope } = await fixture(t)
  const role = new ScriptedAdapter([answer, '我现在不便回答。'])
  const director = new DirectorAdapter([{ characterId, task: ' ' }, { characterId: deniedId, task }, { characterId, task, context: guardContext }, { characterId, task }])
  const run = await runtime(director, role)
  await story(async scene => {
    assert.equal((await run.run(scene)).status, 'returned')
    assert.deepEqual(director.requests[0]?.tools?.map(tool => tool.name), [name])
    const opening = JSON.stringify(director.requests[0]?.messages)
    assert.ok(opening.includes(characterId))
    assert.ok(!opening.includes(deniedId) && !opening.includes(profile))
    assert.equal(toolResult(director.requests[1]).isError, true)
    assert.equal(toolResult(director.requests[2]).isError, true)
    assert.deepEqual(toolResult(director.requests[3]).content, [{ type: 'text', text: answer }])
    assert.deepEqual(toolResult(director.requests[4]).content, [{ type: 'text', text: '我现在不便回答。' }])
    assert.equal(role.requests.length, 2)
    const roleMessages = role.requests[0]?.messages ?? []
    const systemPrompt = JSON.stringify(roleMessages.filter(message => message.role === 'system'))
    const rolePrompt = JSON.stringify(roleMessages.filter(message => message.role === 'user'))
    assert.ok(systemPrompt.includes(profile) && !systemPrompt.includes(guardContext))
    assert.ok(rolePrompt.includes(task) && rolePrompt.includes(guardContext) && !rolePrompt.includes(profile))
    assert.deepEqual(role.requests[0]?.tools ?? [], [])
    assert.ok(!rolePrompt.includes('导演专用准备信息') && !rolePrompt.includes('只返回 JSON'))
    const view = await (await openSceneExecution(roots, scene)).inspect()
    assert.equal(view.status, 'pending')
    const [first, second] = view.operationResults
    assert.equal(first?.outcome.status, 'completed')
    assert.equal(second?.outcome.status, 'completed')
    assert.equal(first.outcome.result, answer)
    assert.equal(second.outcome.result, '我现在不便回答。')
    assert.deepEqual(first.outcome.changes, [])
    assert.deepEqual(second.outcome.changes, [])
    const [evidence] = first.outcome.evidenceRefs
    const match = /^session:(scene-character-[^:]+):event:(\d+)$/.exec(evidence ?? '')
    assert.ok(match)
    const roleSessionId = match[1]!
    const file = join(sessionRoot, `s-${Buffer.from(roleSessionId).toString('base64url')}`, 'session.v2.jsonl')
    const journal = (await readFile(file, 'utf8')).trimEnd().split('\n')
    assert.equal(JSON.parse(journal[0]!).id, roleSessionId)
    const delivered = JSON.parse(journal[Number(match[2]) + 1]!)
    assert.equal(delivered.type, 'user/message')
    assert.match(JSON.stringify(delivered.data), new RegExp(guardContext))
    assert.match(second.outcome.evidenceRefs[0] ?? '', new RegExp(`^session:${roleSessionId}:event:`))
    assert.notEqual(second.outcome.evidenceRefs[0], evidence)
    assert.notEqual(view.operationResults[0]?.request.requestId, view.operationResults[1]?.request.requestId)
    assert.deepEqual(first.request.input, { characterId, profileVersion: scope.candidates[0]?.version,
      contextDigest: createHash('sha256').update(guardContext).digest('hex') })
    assert.doesNotMatch(JSON.stringify(view.operationResults), new RegExp(guardContext))
  })
})

test('撤回角色或本场信息授权后，导演继续调用时角色使用干净的会话', async t => {
  const { roots, story, runtime, characterId, deniedId, scope } = await fixture(t, true)
  const freshContext = '门边的登记改到清晨。'
  const freshProfile = '守卫已换班，负责清晨交接。'
  let guard = scope.candidates[0]!
  const role = new ScriptedAdapter(['守卫记下旧消息。', '书记员继续登记。', '守卫记下新消息。', '守卫等待后续安排。', '书记员继续核对原清单。'])
  const director = new DirectorAdapter([
    { characterId, task, context: guardContext },
    { characterId: deniedId, task: '核对清单', context: clerkContext },
    { characterId, task: '尝试再次调用守卫' },
    { characterId, task: '确认新安排', context: freshContext },
    { characterId, task: '报告值守情况' },
    { characterId: deniedId, task: '继续核对清单' },
  ], async step => {
    if (step === 2) scope.candidates.shift()
    if (step === 3) {
      const { version } = await scope.store.updateInitialization(characterId, guard.version, {
        name: '守卫', summary: '值守北门', categories: {}, body: freshProfile,
      }, 'initialization')
      guard = { ...guard, version }
      scope.candidates.unshift(guard)
    }
    if (step === 4) scope.candidates[0] = { ...guard, knowledgeRevision: '撤回清晨登记信息' }
  })
  const run = await runtime(director, role)
  await story(async scene => {
    assert.equal((await run.run(scene)).status, 'returned')
    assert.equal(toolResult(director.requests[3]).isError, true)
    assert.match(JSON.stringify(toolResult(director.requests[3]).content), /角色不在本场授权候选内/)
    assert.equal(role.requests.length, 5)
    const roleMessages = role.requests.map(request => JSON.stringify(request.messages))
    assert.match(roleMessages[0]!, new RegExp(guardContext))
    assert.match(roleMessages[1]!, new RegExp(clerkContext))
    assert.doesNotMatch(roleMessages[1]!, new RegExp(guardContext))
    assert.match(roleMessages[2]!, new RegExp(freshContext))
    assert.doesNotMatch(roleMessages[2]!, new RegExp(`${guardContext}|守卫记下旧消息|${clerkContext}`))
    assert.match(roleMessages[2]!, new RegExp(freshProfile))
    assert.doesNotMatch(roleMessages[2]!, new RegExp(profile))
    assert.doesNotMatch(roleMessages[3]!, new RegExp(`${freshContext}|守卫记下新消息`))
    assert.match(roleMessages[4]!, new RegExp(clerkContext))
    assert.doesNotMatch(roleMessages[4]!, new RegExp(`${guardContext}|${freshContext}|${freshProfile}`))
    const records = (await (await openSceneExecution(roots, scene)).inspect()).operationResults
    assert.equal(records.length, 5)
    const sessions = records.map(({ outcome }) => {
      assert.equal(outcome.status, 'completed')
      const id = outcome.evidenceRefs[0]?.split(':')[1]
      assert.ok(id)
      return id
    })
    assert.equal(new Set(sessions).size, 4)
    assert.equal(sessions[1], sessions[4])
  })
})

test('角色描述和实际行动使用独立记录，处理器确认后才出现业务变化', async t => {
  const { roots, story, runtime, characterId } = await fixture(t)
  const run = await runtime(new DirectorAdapter([{ characterId, task }]), new ScriptedAdapter([answer]))
  await story(async scene => {
    await run.run(scene)
    const execution = await openSceneExecution(roots, scene, { operations: new Map([['move-lamp', async (_, request) => {
      assert.deepEqual(request.input, { characterId })
      return { status: 'completed', result: '已确认灯移到桌边', changes: ['灯现在在桌边'], evidenceRefs: ['灯位置核对'] }
    }]]) })
    const [reply] = (await execution.inspect()).operationResults
    assert.equal(reply?.outcome.status, 'completed')
    assert.match(String(reply.outcome.result), /把灯往门里挪/)
    assert.deepEqual(reply.outcome.changes, [])
    const actionId = randomUUID()
    await execution.submitChange({ requestId: actionId, operation: 'move-lamp', decision: '把灯移到桌边', input: { characterId } })
    const [unchangedReply, action] = (await execution.inspect()).operationResults
    assert.deepEqual(unchangedReply, reply)
    assert.deepEqual(action?.request, { requestId: actionId, operation: 'move-lamp', decision: '把灯移到桌边', input: { characterId } })
    assert.deepEqual(action?.outcome, { status: 'completed', result: '已确认灯移到桌边', changes: ['灯现在在桌边'], evidenceRefs: ['灯位置核对'] })
  })
})

test('同场角色延续自己的对话，两名角色互相隔离并随场景退出释放', async t => {
  const { story, runtime, characterId, deniedId } = await fixture(t, true)
  const firstReply = '守卫记下商队的第一条消息。'
  const clerkReply = '书记员已准备好登记册。'
  const followup = '你记得我上一轮说过什么吗？'
  const role = new ScriptedAdapter([firstReply, clerkReply, '我记得刚才那条消息。'])
  const director = new DirectorAdapter([
    { characterId, task, context: guardContext },
    { characterId: deniedId, task: '检查登记册', context: clerkContext },
    { characterId, task: followup },
  ])
  const created = t.mock.method(AgentManager.prototype, 'create')
  const disposed = t.mock.method(AgentManager.prototype, 'dispose')
  const run = await runtime(director, role)
  await story(async scene => {
    assert.equal((await run.run(scene)).status, 'returned')
    assert.equal(role.requests.length, 3)
    const requests = role.requests.map(request => JSON.stringify(request.messages))
    assert.ok(requests[1]?.includes('检查登记册') && requests[1]?.includes(clerkContext))
    assert.ok(!requests[1]?.includes(firstReply) && !requests[1]?.includes(profile))
    assert.ok(!requests[1]?.includes(guardContext))
    assert.ok(requests[2]?.includes(task) && requests[2]?.includes(firstReply) && requests[2]?.includes(followup))
    assert.ok(requests[2]?.includes(guardContext) && !requests[2]?.includes(clerkContext))
    assert.ok(!requests[2]?.includes(clerkReply) && !requests[2]?.includes('检查登记册'))
    const latestTask = role.requests[2]?.messages.filter(message => message.role === 'user').at(-1)
    assert.doesNotMatch(JSON.stringify(latestTask), new RegExp(guardContext))
    const roleIds = created.mock.calls.map(call => call.arguments[0].id).filter(id => id.startsWith('scene-character-'))
    assert.equal(new Set(roleIds).size, 2)
    assert.deepEqual(disposed.mock.calls.map(call => call.arguments[0]).filter(id => id.startsWith('scene-character-')).sort(),
      roleIds.sort())
  })
})

test('同一个工具调用重提时返回原文而不重复运行角色', async t => {
  const { roots, story, runtime, characterId, scope } = await fixture(t)
  const run = await runtime(new ScriptedAdapter(['导演回复']))
  await story(async scene => {
    const { sessionId } = await run.run(scene)
    let calls = 0
    const interaction = await bindSceneCharacters(roots, scene, sessionId, scope, {
      async respond() {
        calls++
        return { text: answer, sessionId: 'test-role-session', inputSequence: 0 }
      },
      async revoke() {},
    })
    const tools = new ToolsService({ id: sessionId, name: '场景导演', role: 'director' })
    const session = new Session({ id: sessionId })
    tools.register(createSceneCharacterTool(interaction))
    try {
      const input = { calls: [{ type: 'tool-call' as const, id: callId, name, arguments: JSON.stringify({ characterId, task, context: guardContext }) }],
        session, signal: new AbortController().signal, workingDirectory: roots.collaborationRoot, log: { session, turn: 1, step: 1 } }
      const first = await tools.execute(input)
      assert.equal(first.results[0]?.result.isError, false)
      assert.deepEqual(await tools.execute(input), first)
      const conflict = await tools.execute({ ...input, calls: [{ ...input.calls[0]!,
        arguments: JSON.stringify({ characterId, task, context: clerkContext }) }] })
      assert.equal(conflict.results[0]?.result.isError, true)
      assert.match(JSON.stringify(conflict.results), /请求 ID 已绑定不同内容/)
      assert.equal(calls, 1)
    } finally {
      tools.dispose()
      session.close()
    }
  })
})

test('取消传给角色并留下明确的调用结果', { timeout: 8000 }, async t => {
  let enter!: () => void
  const entered = new Promise<void>(resolve => { enter = resolve })
  class WaitingRole extends LlmAdapter {
    override async *stream({ signal }: GenerateOptions): AsyncIterable<StreamChunk> {
      assert.ok(signal)
      enter()
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      yield { type: 'finish', reason: { kind: 'aborted', failure: { message: '取消', code: 'ABORTED' } } }
    }
  }
  const { roots, story, runtime, characterId } = await fixture(t)
  const disposed = t.mock.method(AgentManager.prototype, 'dispose')
  const run = await runtime(new DirectorAdapter([{ characterId, task }]), new WaitingRole())
  await story(async scene => {
    const stop = new AbortController()
    const stopped = assert.rejects(run.run(scene, stop.signal))
    await entered
    stop.abort(new Error('停止本场'))
    await stopped
    assert.equal((await run.inspect(scene)).status, 'cancelled')
    assert.equal(disposed.mock.calls.filter(call => call.arguments[0].startsWith('scene-character-')).length, 1)
    const view = await (await openSceneExecution(roots, scene)).inspect()
    assert.deepEqual(view.operationResults[0]?.outcome, { status: 'rejected', reason: '角色调用已取消' })
  })
})
