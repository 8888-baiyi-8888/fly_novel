const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { once, EventEmitter } = require('node:events')
const { mkdir, mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { CharacterStore } = require('@fly-novel/character')
const { LlmAdapter } = require('@fly-novel/llm')
const { createStoryPlan, openStoryExecution } = require('../../../dist/app/story-workflow.js')

function* answer(text) {
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

function* call(name, args, id = name) {
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: JSON.stringify(args) } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

function userText(messages) {
  return messages.filter(message => message.role === 'user')
    .flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
}

function toolResults(messages) {
  return messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
}

test('正式产物从审阅经两场演绎恢复到下一轮', { timeout: 30000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'fly-story-release-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const [planRoot, collaborationRoot, storySessionRoot, sessionRoot, characterRoot, effectRoot] =
    ['plans', 'stories', 'story-sessions', 'scene-sessions', 'characters', 'effects'].map(name => join(root, name))
  await Promise.all([planRoot, collaborationRoot, storySessionRoot, sessionRoot, characterRoot, effectRoot].map(path => mkdir(path)))
  const characters = await CharacterStore.open(characterRoot, true)
  t.after(() => characters.close())
  const { id: characterId } = await characters.create({ name: '守卫', summary: '负责城门登记', categories: {}, body: '只陈述已核验的登记。' })
  const candidate = { characterId, version: (await characters.readVersioned(characterId)).version, presence: '北门值守' }
  const report = { summary: '守卫核验了通行和登记', changes: [], unresolved: [], evidence: '两场守卫回复' }
  const counts = { planning: 0, assignments: 0, receipts: 0, assessment: 0, scenePlans: 0, sceneTurns: 0, roles: 0, effects: 0 }
  const secondScene = new EventEmitter()
  const interrupted = once(secondScene, 'entered')
  let blockSecond = true
  const story = new class extends LlmAdapter {
    async *stream({ tools, messages }) {
      const name = tools?.[0]?.name
      const input = userText(messages)
      const results = toolResults(messages)
      switch (name) {
        case 'submit_story_plan':
          if (!results.length) {
            counts.planning++
            yield* call(name, { proposal: { kind: 'planned', events: [input.includes('核对仓库') ? '仓库清点' : '北门交接'] } })
            return
          }
          break
        case 'submit_story_decision':
          if (!results.length) {
            yield* call(name, { proposal: { kind: 'direct', preparation: '商队在城门外等候' } })
            return
          }
          break
        case 'run_story_scenes':
          if (!results.length) {
            yield* call(name, {}, 'original-scenes')
            return
          }
          if (!JSON.stringify(messages).includes('submit-final-report')) {
            assert.match(input, /按原调用核对并恢复/)
            assert.match(input, /天亮开放/)
            assert.match(input, /已登记商队/)
            yield* call('submit_story_report', { proposal: report }, 'submit-final-report')
            return
          }
          assert.equal(results.at(-1).isError, false)
          break
        case 'submit_story_assessment':
          if (!results.length) {
            assert.match(input, /守卫核验了通行和登记/)
            if (++counts.assessment === 1) throw new Error('已保存子故事回报，父级评估中断')
            yield* call(name, { proposal: { status: 'achieved', reason: '已完成交接', report } })
            return
          }
          break
        case undefined:
          if (input.startsWith('你是父导演。')) { yield* answer(JSON.stringify({ decision: 'continue', reason: '需要核查' })); return }
          if (input.startsWith('你是父导演，制定')) {
            counts.assignments++
            yield* answer(JSON.stringify({ background: '商队抵达', goal: '完成北门交接', constraints: [] }))
            return
          }
          assert.match(input, /^你是直接上级导演/)
          counts.receipts++
          yield* answer('已确认收到两场回报')
          return
        default:
          assert.fail(`未预期的故事工具 ${name}`)
      }
      assert.equal(results.at(-1)?.isError, false)
      yield* answer('已提交')
    }
  }()
  const scene = new class extends LlmAdapter {
    async *stream({ tools, messages, signal }) {
      const planning = tools?.some(tool => tool.name === 'plan_scene_continuation')
      const results = toolResults(messages)
      if (results.length) {
        assert.equal(results.at(-1).isError, false)
        yield* answer('已核对')
        return
      }
      if (planning) {
        const remaining = ['确认开放时间', '核对通行簿'].slice(counts.scenePlans++)
        yield* call('plan_scene_continuation', remaining.length
          ? { remaining, situation: remaining[0], preparation: '请守卫核对' } : { remaining })
        return
      }
      counts.sceneTurns++
      if (blockSecond && counts.scenePlans === 2) {
        blockSecond = false
        assert.ok(signal)
        secondScene.emit('entered')
        await new Promise((_, reject) => {
          if (signal.aborted) reject(signal.reason)
          else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      }
      yield* call('call_scene_character', { characterId, task: counts.scenePlans === 1 ? '询问开放时间' : '核对通行簿' })
    }
  }()
  const character = new class extends LlmAdapter {
    async *stream({ messages }) {
      counts.roles++
      yield* answer(userText(messages).includes('询问开放时间') ? '天亮开放' : '已登记商队')
    }
  }()
  const routing = adapter => ({ provider: 'test', model: 'test', adapter })
  const effect = result => ({ operationId: result.sceneId, eventId: `record-${result.sceneId}`, stateVersion: '1' })
  const receiptPath = result => join(effectRoot, `${result.sceneId}.json`)
  const checkPermit = async () => undefined
  const settings = {
    ...routing(story), planRoot, collaborationRoot, storySessionRoot, protectedRoots: [characterRoot, effectRoot],
    review: { policy: { mode: 'wait' } },
    diagnostics: {
      scene: { sessionRoot, checkPermit, requirePermitReceipt: true },
      world: {
        required: async result => [effect(result)],
        readReceipt: async result => JSON.parse(await readFile(receiptPath(result), 'utf8')),
      },
    },
  }
  const configure = () => ({
    director: { ...routing(scene), sessionRoot, characters: async () => ({
      store: characters, candidates: [candidate], model: routing(character),
    }) },
    options: { checkPermit, async withScenePermit(task, run, signal) {
      const result = await run(signal, {
        assertCharacter(id, sceneId, runId, storyId) {
          assert.deepEqual([id, sceneId, runId, storyId], [characterId, task.sceneId, task.runId, task.storyId])
        },
        async experiences() { return [] },
      })
      const receipt = { runId: task.runId, storyId: task.storyId, sceneId: task.sceneId, ...effect(result) }
      await writeFile(receiptPath(result), JSON.stringify(receipt), { flag: 'wx' })
      counts.effects++
      return result
    } },
  })
  const plan = await createStoryPlan({ ...settings, planningTaskId: randomUUID() },
    { task: '核查北门', facts: ['商队抵达'], directions: [] }, t.signal)
  const open = () => openStoryExecution(settings, plan.id, configure)
  const first = await open()
  const pending = await first.advance(t.signal)
  assert.equal(pending.status, 'awaiting-review')
  assert.equal(counts.assignments, 0)
  await first.close()

  const second = await open()
  t.after(() => second.close())
  assert.deepEqual(await second.inspect(), pending)
  await second.decideReview(pending.review.storyId, pending.review.reviewId, { kind: 'accept', optionId: 'original' })
  const advancing = second.advance(t.signal)
  const cancelled = assert.rejects(advancing, /取消|关闭/)
  await Promise.race([interrupted, advancing.then(() => assert.fail('第二场未中断'))])
  const interruptedEvidence = await second.inspectEvidence()
  const originalIds = interruptedEvidence.stories[0].scenes.map(item => item.sceneId)
  assert.equal(originalIds.length, 2)
  assert.equal(counts.roles, 1)
  await second.close()
  await cancelled

  const third = await open()
  t.after(() => third.close())
  await assert.rejects(third.advance(t.signal), /父级评估中断/)
  const afterReport = await third.inspectEvidence()
  assert.equal(afterReport.progress.status, 'needs-review')
  assert.deepEqual(afterReport.stories.find(item => item.reportSceneIds.length).reportSceneIds, originalIds)
  assert.equal(counts.receipts, 1)
  await third.close()

  const fourth = await open()
  t.after(() => fourth.close())
  assert.equal((await fourth.advance(t.signal)).status, 'completed')
  const completed = await fourth.inspectEvidence()
  const evidence = completed.stories.find(item => item.reportSceneIds.length)
  assert.deepEqual(evidence.reportSceneIds, originalIds)
  assert.equal(evidence.reading.status, 'verified')
  assert.ok(evidence.scenes.every(item => item.runtime.status === 'settled' && item.world.status === 'verified'))
  assert.deepEqual(counts, { planning: 1, assignments: 1, receipts: 1, assessment: 2, scenePlans: 3, sceneTurns: 3, roles: 2, effects: 2 })
  assert.equal((await readdir(effectRoot)).length, 2)

  const requestId = randomUUID()
  const input = { task: '核对仓库', facts: ['守卫已登记商队'], directions: [] }
  const next = await fourth.startNextRound(requestId, input, t.signal)
  assert.notEqual(next.plan.id, plan.id)
  assert.deepEqual(await fourth.startNextRound(requestId, input, t.signal), next)
  assert.equal(counts.planning, 2)
  assert.deepEqual(await fourth.inspectEvidence(), completed)
})
