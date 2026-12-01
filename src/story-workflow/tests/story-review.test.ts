import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from '@fly-novel/llm'
import { openStoryExecution } from '../../app/story-workflow.js'
import type { StoryReviewOptions } from '../records/story-review.js'
import { CollaborationStore } from '../records/story-store.js'
import { readStory } from '../story-execution/story-query.js'
import { achieved, advance, ScriptedAdapter, setup, task } from './story-fixtures.js'

const noScenes = () => { throw new Error('审阅测试不应分派场景') }

test('根故事按所选顺序推进，嵌套父故事可等待、重开并取消', async t => {
  const { baseOptions: roots, plan } = await setup(t, ['北门', '南门'])
  const plain = new ScriptedAdapter([advance, task, '收到取消结果', '{"decision":"cancel","reason":"已有足够依据"}'])
  const chosen: string[] = []
  const adapter = new class extends LlmAdapter {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const name = options.tools?.[0]?.name
      if (!name) {
        const prompt = options.messages.filter(message => message.role === 'user')
          .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
        if (prompt.startsWith('你是父导演。')) {
          const { child } = JSON.parse(prompt.slice(prompt.indexOf('。{') + 1)) as { child: { description: string } }
          chosen.push(child.description)
        }
        yield* plain.stream(options)
        return
      }
      const results = options.messages.flatMap(message => message.content.filter(block => block.type === 'tool-result'))
      assert.ok(results.every(result => !result.isError))
      if (!results.length) {
        const proposal: unknown = name === 'submit_story_decision' ? { kind: 'split', children: ['南门查证'] } : JSON.parse(achieved)
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'review-stage' as ToolCallId,
          name, arguments: JSON.stringify({ proposal }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: '已提交' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }()
  const review: StoryReviewOptions = {
    policy: { mode: 'wait' },
    alternatives: (node, children) => node.parentStoryId === null
      ? [{ id: 'reverse', label: '先去南门', order: children.map(child => child.id).reverse() }] : [],
  }
  const open = () => openStoryExecution({ ...roots, adapter, review }, plan.id, noScenes)
  const first = await open()
  const initial = await first.advance()
  assert.equal(initial.status, 'awaiting-review')
  assert.deepEqual(initial.review.children.map(child => child.description), ['北门', '南门'])
  assert.equal(plain.requests.length, 0)
  const files = await readdir(roots.collaborationRoot)
  assert.deepEqual(await first.inspect(), initial)
  assert.deepEqual(await readdir(roots.collaborationRoot), files)
  await first.close()

  const next = await open()
  assert.deepEqual(await next.advance(), initial)
  await assert.rejects((await openStoryExecution({ ...roots, adapter }, plan.id, noScenes)).advance(), /原审阅设置/)
  const { storyId, reviewId } = initial.review
  await assert.rejects(next.settleReview(storyId, reviewId), /没有期限/)
  await assert.rejects(next.decideReview(storyId, randomUUID(), { kind: 'cancel' }), /审阅版本/)
  const choice = { kind: 'accept' as const, optionId: 'reverse' }
  const accepted = await next.decideReview(storyId, reviewId, choice)
  assert.deepEqual(await next.decideReview(storyId, reviewId, choice), accepted)
  const nested = await next.advance()
  assert.equal(nested.status, 'awaiting-review')
  const root = await readStory(roots, plan.id)
  assert.deepEqual(root.children.map(child => child.description), ['南门', '北门'])
  assert.equal(nested.review.storyId, root.children[0]?.id)
  assert.equal(root.children[1]?.status, 'planned')
  assert.equal(plain.requests.length, 2)
  await next.close()
  const last = await open()
  assert.deepEqual(await last.inspect(), nested)
  await last.decideReview(nested.review.storyId, nested.review.reviewId, { kind: 'cancel' })
  assert.equal((await last.advance()).status, 'completed')
  assert.deepEqual(chosen, ['南门', '北门'])
  assert.equal((await last.inspectReview(nested.review.storyId))?.decision?.choice.kind, 'cancel')
  const store = await CollaborationStore.open(roots.collaborationRoot, roots.planRoot, [])
  assert.ok(!await store.hasStoryRecords(plan.id, nested.review.children[0]!.id))
  const assessment = await store.readStoryStep(plan.id, nested.review.storyId, 'assessment')
  assert.equal(assessment.kind, 'assessment')
  assert.equal(assessment.value.status, 'terminated')
  await last.close()
})

test('限时审阅在原期限结算，两个管理器不能保存不同决定', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const { baseOptions: roots, plan } = await setup(t, ['北门'])
  const adapter = new ScriptedAdapter([])
  const open = () => openStoryExecution({ ...roots, adapter, review: { policy: { mode: 'timed', timeoutMs: 1000 } } }, plan.id, noScenes)
  const first = await open()
  const state = await first.advance()
  assert.equal(state.status, 'awaiting-review')
  const { storyId, reviewId, deadline } = state.review
  assert.equal(deadline, 2000)
  await assert.rejects(first.settleReview(storyId, reviewId), /尚未到期/)
  const second = await open()
  assert.deepEqual(await second.advance(), state)
  t.mock.timers.tick(1000)
  const attempts = await Promise.allSettled([
    first.settleReview(storyId, reviewId),
    second.decideReview(storyId, reviewId, { kind: 'cancel' }),
  ])
  assert.equal(attempts[1]?.status, 'rejected')
  const saved = await second.settleReview(storyId, reviewId)
  assert.deepEqual(saved.choice, { kind: 'accept', optionId: 'original' })
  assert.equal(saved.source, 'timeout')
  assert.equal(saved.decidedAt, deadline)
  await assert.rejects(first.decideReview(storyId, reviewId, { kind: 'cancel' }), /已有其他决定/)
  assert.deepEqual((await first.inspectReview(storyId))?.decision, saved)
  assert.equal(adapter.requests.length, 0)
})

test('审阅依据变化后拒绝提交原决定', async t => {
  const { baseOptions: roots, plan } = await setup(t, ['北门'])
  const manager = await openStoryExecution({ ...roots, adapter: new ScriptedAdapter([]), review: { policy: { mode: 'wait' } } }, plan.id, noScenes)
  const state = await manager.advance()
  assert.equal(state.status, 'awaiting-review')
  const { node } = await readStory(roots, plan.id)
  const path = join(roots.collaborationRoot, `${plan.id}.${node.storyId}.story.json`)
  await writeFile(path, JSON.stringify({ ...node, task: { ...node.task, constraints: ['任务依据已改变'] } }))
  await assert.rejects(manager.decideReview(node.storyId, state.review.reviewId, { kind: 'cancel' }), /审阅依据已变化/)
})
