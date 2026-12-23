import { openNovelWorkspace } from '@fly-novel/novel-writing'
import assert from 'node:assert/strict'
import { CollaborationStore, PlanStore } from '@fly-novel/story-workflow/testing/stores'
import { createPlanRecord } from '@fly-novel/story-workflow/testing/formats'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { formatCharacterDocument } from '@fly-novel/character'

export async function fixture(t: TestContext, characters: readonly { id: string; name: string }[] = []) {
  const tmp = join(await realpath('.'), 'tmp')
  await mkdir(tmp, { recursive: true })
  const root = await mkdtemp(join(tmp, 'novel-workspace-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const first = join(root, 'first')
  const second = join(root, 'second')
  const storyRunDirectory = join(root, 'story')
  const worldDeliveryPath = join(root, 'world.json')
  await Promise.all([first, second, join(storyRunDirectory, 'plans'), join(storyRunDirectory, 'stories')].map(path => mkdir(path, { recursive: true })))
  const id = randomUUID()
  const reviewId = randomUUID()
  const taskId = randomUUID()
  const createdAt = new Date().toISOString()
  const content = '城墙向北延伸。'
  const digest = createHash('sha256').update(content).digest('hex')
  const worldId = 'test-world'
  const profiles = characters.map(({ id, name }) => {
    const profile = formatCharacterDocument({
      metadata: { formatVersion: 1, id, name, summary: '', contentStatus: 'confirmed', categories: {} },
      body: '测试角色正文。',
    })
    return { target: { kind: 'file', ownerAgentId: 'characters', path: `characters/${id}/profile.md` },
      version: '1', content: profile, digest: createHash('sha256').update(profile).digest('hex') }
  })
  await writeFile(worldDeliveryPath, JSON.stringify({
    formatVersion: 1, id, worldId, taskId, reviewId, reviewVersion: '1', createdAt, deferredCandidateIds: [], acknowledgedUncovered: [],
    review: { formatVersion: 1, id: reviewId, worldId, taskId, judgmentId: randomUUID(), createdAt,
      requestDigest: digest, discoveryDigest: digest, discovery: {}, judgmentVersion: '1',
      artifacts: [{ target: { kind: 'situation-start' }, version: '1', content, digest }, ...profiles], deferred: [], reportIds: [], uncovered: [], notes: [] },
  }))
  return { first, second, storyRunDirectory, worldDeliveryPath, content }
}

export async function settleStory(storyRunDirectory: string) {
  const planRoot = join(storyRunDirectory, 'plans')
  const collaborationRoot = join(storyRunDirectory, 'stories')
  const input = { task: '处理入城请求', facts: ['夜间关闭城门'], directions: [] }
  const plan = createPlanRecord(input, { kind: 'planned', events: ['商队抵达城门'] })
  assert.equal(plan.outcome.kind, 'planned')
  const planStore = await PlanStore.open(planRoot, [collaborationRoot])
  await planStore.save(plan)
  const store = await CollaborationStore.open(collaborationRoot, planRoot, [])
  const runId = plan.id
  const root = randomUUID()
  const event = plan.outcome.events[0]!
  const storyId = event.id
  const task = { goal: input.task, background: JSON.stringify({ facts: input.facts, directions: input.directions }), constraints: [] }
  await store.startSiblings(runId, root)
  await store.saveStoryNode({ formatVersion: 1, runId, storyId: root, parentStoryId: null, description: input.task, task })
  await store.saveStoryStep({ formatVersion: 1, runId, storyId: root, kind: 'decision', value: { kind: 'split', children: plan.outcome.events } })
  await store.saveStoryChoice({ formatVersion: 1, runId, parentStoryId: root, childStoryId: storyId,
    description: event.description, decision: 'continue', reason: '推进任务' })
  await store.saveStoryNode({ formatVersion: 1, runId, storyId, parentStoryId: root, description: event.description, task })
  await store.saveStoryStep({ formatVersion: 1, runId, storyId, kind: 'decision', value: { kind: 'direct', preparation: '与守卫交涉' } })
  const report = { summary: '守卫点亮了城门上的灯。', changes: [], unresolved: [], evidence: '守卫举起灯。' }
  const simulation = { kind: 'simulation' as const, ...report }
  const scene = await store.saveSceneSetup({ runId, storyId, order: 1, situation: '商队到达城门外', preparation: '守卫交涉' })
  await store.saveSceneResult(runId, storyId, scene.sceneId, { status: 'completed', simulation })
  await store.saveStoryStep({ formatVersion: 1, runId, storyId, kind: 'simulation', value: simulation })
  await store.saveStoryStep({ formatVersion: 2, runId, storyId, kind: 'result', value: report, receipt: '已接收', sceneIds: [scene.sceneId] })
  return storyId
}

export async function chapterFixture(t: TestContext) {
  const { first, worldDeliveryPath, storyRunDirectory } = await fixture(t)
  const options = { novelDirectory: first, worldDeliveryPath, storyRunDirectory }
  const workspace = await openNovelWorkspace(options)
  await workspace.initializeNovel(async () => ({ title: '城门以北', synopsis: '入夜前最后一辆马车赶来。' }))
  return { options, workspace }
}
