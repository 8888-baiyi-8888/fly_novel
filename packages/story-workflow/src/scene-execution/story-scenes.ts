import type { CollaborationStore } from '../records/story-store.js'
import { openStory } from '../story-execution/story-query.js'
import { sceneSetupInputSchema, type SceneSetupInput, type SceneSetupRecord } from '../records/scene-record-formats.js'

type SceneOptions = Parameters<typeof openStory>[0]

async function openForScene(options: SceneOptions, planId: string, storyId: string) {
  const story = await openStory(options, planId, storyId)
  if (story.decision?.kind !== 'direct') throw new Error(`场景须归属已确定直接演绎的故事：${storyId}`)
  return story.store
}

async function sceneView(store: CollaborationStore, setup: SceneSetupRecord) {
  const result = await store.readSceneResult(setup)
  return result ? { ...setup, status: result.status, result } : { ...setup, status: 'pending' as const }
}

/** 从已校验故事归属的存储读取场景证据。 */
export async function readSceneViews(store: CollaborationStore, runId: string, storyId: string) {
  const records = await store.listSceneSetups(runId, storyId)
  return Promise.all(records.map(record => sceneView(store, record)))
}

/** 保存一个待演绎的场景设置。指定顺序已被占用时抛错，保留原记录。 */
export async function createStoryScene(options: SceneOptions, planId: string, storyId: string, input: SceneSetupInput) {
  const setup = sceneSetupInputSchema.parse(input)
  const store = await openForScene(options, planId, storyId)
  const record = await store.saveSceneSetup({ ...setup, runId: planId, storyId })
  return { ...record, status: 'pending' as const }
}

/** 按场景身份读取设置，场景必须属于所指定的运行和故事。 */
export async function readStoryScene(options: SceneOptions, planId: string, storyId: string, sceneId: string) {
  const store = await openForScene(options, planId, storyId)
  const record = await store.readSceneSetup(planId, storyId, sceneId)
  return sceneView(store, record)
}

/** 列出指定故事的已保存设置，按场景顺序升序返回。 */
export async function listStoryScenes(options: SceneOptions, planId: string, storyId: string) {
  const store = await openForScene(options, planId, storyId)
  return readSceneViews(store, planId, storyId)
}

/** 在已绑定的运行目录中核对故事归属并读取场景，不向调用方交付存储句柄。 */
export async function readStorySceneViews(roots: SceneOptions, planId: string, storyId: string) {
  const { store } = await openStory(roots, planId, storyId)
  return readSceneViews(store, planId, storyId)
}
