import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { openStoryRunRecords, runDigest, storyRunIdSchema, storyRunManifestSchema, type StoryRunManifest } from '../run/run-records.js'
import { CollaborationStore } from '../storage/store.js'
import { readIfPresent, readStory } from '../story/story-query.js'
import { publishStoryReading } from './substory-document.js'
import { readStoryPlan, readStoryRoundResult } from '../story/workflow.js'

const nextSchema = z.object({ runId: storyRunIdSchema, goal: z.string().trim().min(1).optional() }).strict()
const nextKey = 'real-next-run'

export async function openStoryRunTimeline(root: string, protectedRoots: readonly string[]) {
  const records = await openStoryRunRecords(root, protectedRoots)
  return Object.freeze({
    readNext: (runId: string) => records.read(runId, nextKey, nextSchema),
    saveNext: (runId: string, next: z.infer<typeof nextSchema>) => records.save(runId, nextKey, nextSchema, next),
  })
}

/** 补齐每个子故事的阅读稿，并按轮次和故事顺序导出一份可独立交接的副本。 */
export async function exportStoryHandoff(directory: string, worldId: string, deliveryId: string, protectedRoots: readonly string[]) {
  const root = await realpath(directory)
  const planRoot = join(root, 'plans')
  const collaborationRoot = join(root, 'stories')
  const runRoot = join(root, 'runs')
  const roots = { planRoot, collaborationRoot, protectedRoots: [...protectedRoots, runRoot] }
  const records = await openStoryRunRecords(runRoot, [planRoot, collaborationRoot, ...protectedRoots])
  const store = await CollaborationStore.open(collaborationRoot, planRoot, roots.protectedRoots)
  const planRoots = { root: planRoot, protectedRoots: [collaborationRoot, ...roots.protectedRoots] }
  const documents: NonNullable<Awaited<ReturnType<typeof store.syncSubstoryDocument>>>[] = []

  async function collect(story: Awaited<ReturnType<typeof readStory>>) {
    if (story.decision?.kind === 'direct') {
      const document = await store.syncSubstoryDocument(story.node.runId, story.node.storyId)
      if (document) documents.push(document)
    }
    for (const child of story.children) {
      if (child.status !== 'completed' && child.status !== 'incomplete') continue
      const saved = await readIfPresent(readStory(roots, story.node.runId, child.id))
      if (saved) await collect(saved)
    }
  }

  let runId: string | undefined = storyRunIdSchema.parse(JSON.parse(await readFile(join(root, 'run-id.json'), 'utf8')))
  let previous: StoryRunManifest['previous']
  const visited = new Set<string>()
  while (runId) {
    if (visited.has(runId)) throw new Error('故事轮次关联出现循环')
    visited.add(runId)
    const manifest: StoryRunManifest | undefined = await records.read(runId, 'manifest', storyRunManifestSchema)
    if (!manifest) break
    if (manifest.runId !== runId || manifest.worldId !== worldId || manifest.deliveryId !== deliveryId ||
      !isDeepStrictEqual(manifest.previous, previous)) throw new Error('故事轮次与原世界、交付或前一轮结果不匹配')
    const plan = await readIfPresent(readStoryPlan(planRoots, manifest.planId))
    if (!plan) break
    if (!isDeepStrictEqual(plan.input, manifest.input)) throw new Error('规划与保存的运行意图不匹配')
    const parent = await readIfPresent(readStory(roots, plan.id))
    if (!parent) break
    if (parent.node.storyId !== manifest.rootStoryId) throw new Error('故事根身份与运行意图不匹配')
    await collect(parent)
    if (!parent.result) break
    const completed = await readStoryRoundResult(roots, plan.id)
    previous = { runId, result: runDigest(completed) }
    runId = (await records.read(runId, nextKey, nextSchema))?.runId
  }
  if (!documents.length) throw new Error('当前没有可导出的已结算场景')

  const folder = join(root, `writing-${runDigest(documents.map(document => document.content)).slice(0, 12)}`)
  const lines = ['# 子故事', '', '按下列顺序阅读。', '']
  let scenes = 0
  for (const [index, document] of documents.entries()) {
    const number = String(index + 1).padStart(2, '0')
    const filename = `${number}.md`
    await publishStoryReading(folder, filename, document.content)
    scenes += document.scenes
    lines.push(`- [第 ${number} 篇](${filename}) · ${document.preview}`)
  }
  const path = await publishStoryReading(folder, 'README.md', lines.join('\n') + '\n')
  return { path, scenes, stories: documents.length }
}
