import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { jsonlSessionPersistencePlugin } from '@fly-novel/harness'
import { CharacterStore } from '@fly-novel/character'
import type { AgentOutputListener } from '../../app/agents/agent-output.js'
import type { SceneCharacterModel } from '../../app/agents/character.js'
import { loadConfiguredAdapter } from '../../app/call-llm.js'
import { createStoryPlan, openStoryExecution } from '../../app/story-workflow.js'
import { readStory } from '../story-execution/story-query.js'
import { listStoryScenes } from '../scene-execution/story-scenes.js'
import { openSceneExecution } from '../scene-execution/scene-execution.js'
import { sceneCharacterOperation } from '../scene-execution/scene-character-interaction.js'
import { createTestDirectory } from './story-fixtures.js'

async function readRoleInput(sessionRoot: string, sessionId: string, sequence: number) {
  const context = new Context()
  const backend = context.plugin(jsonlSessionPersistencePlugin, { root: sessionRoot })
  try {
    await backend
    const handle = await context.sessionPersistence.open(sessionId, 'read')
    try {
      const { events } = await handle.read()
      const input = events.find(event => event.seq === sequence)
      assert.ok(input?.type === 'user/message', '角色会话的引用应指向交付给角色的消息')
      return input.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    } finally { await handle.close() }
  } finally { await backend.dispose() }
}

/** 演绎一个直接子故事，读取每场的业务结算和角色会话供验收。 */
export async function verifySceneRuntimeScenario(t: TestContext, options: {
  store: CharacterStore; characterIds: readonly string[]; goal: string; background: string
  director: SceneCharacterModel; character: SceneCharacterModel
  story: { planning: SceneCharacterModel; running: SceneCharacterModel }
  onAgentOutput?: AgentOutputListener
}) {
  const { store, director, character, characterIds, goal, background, story, onAgentOutput } = options
  const root = await createTestDirectory(t, 'fly-scene-normal-')
  const planRoot = join(root, 'plans')
  const collaborationRoot = join(root, 'stories')
  const sessionRoot = join(root, 'sessions')
  const storySessionRoot = join(root, 'story-sessions')
  const characterRoot = store.rootDirectory
  await Promise.all([planRoot, collaborationRoot, sessionRoot, storySessionRoot].map(path => mkdir(path)))
  const roots = { planRoot, collaborationRoot, protectedRoots: [characterRoot] }
  const candidates = await Promise.all([...new Set(characterIds)].map(async characterId => ({
    characterId, version: (await store.readVersioned(characterId)).version, presence: '本次演绎授权角色',
  })))

  const planning = { ...roots, ...story.planning, onAgentOutput, storySessionRoot, planningTaskId: randomUUID() }
  const plan = await createStoryPlan(planning,
    { task: goal, facts: [background], directions: [] }, t.signal)
  const execution = await openStoryExecution({ ...roots, ...story.running, onAgentOutput, storySessionRoot, limit: 1 }, plan.id, () => ({
    director: {
      ...director, sessionRoot, onAgentOutput,
      characters: async () => ({ store, candidates, model: character }),
    },
  }))
  const progress = await execution.advance(t.signal).finally(() => execution.close())
  assert.ok(progress.status === 'completed' || progress.status === 'paused', `故事推进状态：${progress.status}`)
  assert.equal(progress.completedCount, 1)
  const played = progress.confirmed.find(entry => entry.counted)?.result
  assert.ok(played && 'sceneIds' in played, '已演绎子故事应留有场景回报')
  assert.ok(played.receipt.trim(), '直接上级应留有接收回执')
  const { runId, storyId } = played
  assert.equal(runId, plan.id)
  assert.deepEqual((await readStory(roots, runId, storyId)).result, played)
  const scenes = await listStoryScenes(roots, runId, storyId)
  assert.ok(scenes.length > 0, '直接演绎的子故事应至少结算一场')
  assert.deepEqual(scenes.map(scene => scene.sceneId), played.sceneIds)
  const evidence = (await execution.inspectEvidence()).stories.find(entry => entry.storyId === storyId)
  assert.deepEqual(evidence?.reportSceneIds, played.sceneIds)
  assert.deepEqual(evidence?.scenes?.map(scene => scene.settlement?.sceneId), played.sceneIds)
  const trace: Array<{ setting: string; role?: { characterId: string; input: string; reply: string } }> = []
  const sessions = new Set<string>()
  for (const scene of scenes) {
    assert.equal(scene.status, 'completed')
    const view = await (await openSceneExecution(roots, { runId, storyId, sceneId: scene.sceneId })).inspect()
    sessions.add(view.sessionId)
    const entry: (typeof trace)[number] = { setting: `${scene.situation}\n${scene.preparation}` }
    for (const { request, outcome } of view.operationResults) {
      if (request.operation !== sceneCharacterOperation || outcome.status !== 'completed') continue
      assert.ok(typeof request.input === 'object' && request.input !== null && 'characterId' in request.input)
      const { characterId } = request.input
      assert.ok(typeof characterId === 'string' && characterIds.includes(characterId), '回复应来自获准角色')
      assert.ok(typeof outcome.result === 'string' && outcome.result.trim(), '角色应实际回复')
      const evidence = /^session:(scene-character-[^:]+):event:(\d+)$/.exec(outcome.evidenceRefs[0] ?? '')
      assert.ok(evidence, '角色工具应保存交给角色的会话消息引用')
      const input = await readRoleInput(sessionRoot, evidence[1]!, Number(evidence[2]))
      entry.role ??= { characterId, input, reply: outcome.result }
    }
    trace.push(entry)
  }
  assert.ok(trace.some(entry => entry.role), '子故事应有已保存的角色回复')
  assert.equal(sessions.size, scenes.length, '每场使用独立导演会话')
  t.diagnostic(`导演安排并结算了 ${scenes.length} 场，已核对角色回复、场景结果和上级接收回执`)
  for (const candidate of candidates) assert.equal((await store.readVersioned(candidate.characterId)).version, candidate.version)
  return trace
}

if (require.main === module) {
  test('故事导演分派任务，场景导演根据真实角色与故事目标自主安排场景', { timeout: 600_000 }, async t => {
    const [directory, name, provider = 'deepseek', ...extra] = process.argv.slice(2).filter(value => value !== '--')
    assert.ok(directory && !extra.length, '用法：pnpm run test:scene-runtime-real -- <角色库目录> [角色名称] [供应商]')
    const store = await CharacterStore.open(await realpath(resolve(directory)))
    try {
      const matches = await store.query(name ? { name } : {})
      assert.equal(matches.length, 1, '请选择角色库中唯一匹配的角色，多个角色时请传入角色名称')
      const role = matches[0]!
      const model = await loadConfiguredAdapter(provider)
      const goal = `让「${role.name}」从档案记载的当前难题中选出一项最需要先核对的事实，作出一项近期决定并说明理由。` +
        '范围限于这个决定，无须演绎后续落实。选择适合直接演绎的任务，让该角色实际参与。'
      t.diagnostic(`使用现有角色档案：${role.name}`)
      await verifySceneRuntimeScenario(t, { store, characterIds: [role.id], goal, background: role.summary,
        story: { planning: model, running: model }, director: model, character: model,
        onAgentOutput: (name, output) => console.log(`[${name}] ${output}`),
      })
    } finally { await store.close() }
  })
}
