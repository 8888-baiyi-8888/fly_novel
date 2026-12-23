import { createHash, randomUUID } from 'node:crypto'
import { parseCharacterDocument } from '@fly-novel/character'
import { z } from 'zod'
import type { ChapterMaterial, ChapterMaterialSelection, EvaluatedChapterDraft } from './chapter/index.js'
import type { ChapterBatchChoice, ChapterBatchOptions, ChapterBatchResult, ChapterWritingChoices, NovelWorkspace, NovelWorldMaterial, ProtagonistCandidate } from './types.js'

const id = z.uuid()
const label = z.string().trim().min(1)
const timestamp = z.number().int().nonnegative()
const unique = <T>(values: readonly T[]) => new Set(values).size === values.length
const ids = z.array(id).refine(unique, 'ID 不能重复')
const stylesSchema = z.array(label).min(1).refine(unique, '风格候选不能重复')
export function validateChapterStyles(value: unknown): string[] { return stylesSchema.parse(value) }
const optionsSchema = z.object({
  chapterCount: z.number().int().positive().default(1),
  confirmationTimeoutMs: z.number().int().positive().default(5 * 60_000),
}).strict()
const planSchema = z.object({
  formatVersion: z.literal(1), id, chapterCount: z.number().int().positive(),
  openedAt: timestamp, deadline: timestamp, worldDeliveryId: id,
  storyIds: ids, previousChapterIds: ids,
  protagonists: z.array(z.object({ id, name: label }).strict()).min(1),
  styles: stylesSchema,
}).strict().refine(plan => plan.storyIds.length > 0 && plan.deadline > plan.openedAt &&
  unique(plan.protagonists.map(item => item.id)), '批次素材、期限或主角候选无效')
const decisionFields = { formatVersion: z.literal(1), batchId: id, at: timestamp, source: z.enum(['user', 'timeout']) }
const protagonistDecision = z.object({ ...decisionFields, value: ids.refine(values => values.length > 0) }).strict()
const styleDecision = z.object({ ...decisionFields, value: label }).strict()

function planPath(id: string) { return `.chapter-batch-${id}.json` }
function choicePath(id: string, kind: 'protagonists' | 'style') { return `.chapter-batch-${id}.${kind}.json` }
function json(value: unknown) { return `${JSON.stringify(value, null, 2)}\n` }
function errorCode(error: unknown): unknown {
  if (!(error instanceof Error)) return undefined
  return 'code' in error ? error.code : errorCode(error.cause)
}

// 保留确定性的 UUID，即使章节已发布后本批次进程中断，重开也能从目录找回进度。
function batchChapterId(batchId: string, number: number) {
  const hash = createHash('sha256').update(JSON.stringify([batchId, number])).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

function characterCandidates(world: NovelWorldMaterial): ProtagonistCandidate[] {
  const candidates = new Map<string, ProtagonistCandidate>()
  for (const { target, content } of world.artifacts) {
    const characterId = target.kind === 'character' ? target.id
      : target.kind === 'file' && target.ownerAgentId === 'characters'
        ? /^characters\/([a-f0-9-]+)\/profile\.md$/i.exec(target.path.replaceAll('\\', '/'))?.[1]
        : undefined
    if (!characterId) continue
    const { metadata } = parseCharacterDocument(content)
    if (metadata.id !== characterId) throw new Error(`角色档案身份与交付目标不一致：${characterId}`)
    if (!candidates.has(characterId)) candidates.set(characterId, { id: characterId, name: metadata.name })
  }
  return [...candidates.values()]
}

async function readRecord<T>(workspace: NovelWorkspace, path: string, schema: z.ZodType<T>): Promise<T> {
  const text = await workspace.readNovelFile(path)
  try { return schema.parse(JSON.parse(text)) }
  catch (error) { throw new Error(`章节批次记录无效：${path}`, { cause: error }) }
}

async function readChoice<T>(workspace: NovelWorkspace, path: string, schema: z.ZodType<T>): Promise<T | undefined> {
  try { return await readRecord(workspace, path, schema) }
  catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
  }
}

async function readPlan(workspace: NovelWorkspace, batchId: string) {
  const plan = await readRecord(workspace, planPath(id.parse(batchId)), planSchema)
  if (plan.id !== batchId) throw new Error(`章节批次 ID 与记录不匹配：${batchId}`)
  return plan
}

async function readChoices(workspace: NovelWorkspace, plan: z.infer<typeof planSchema>) {
  const [protagonists, style] = await Promise.all([
    readChoice(workspace, choicePath(plan.id, 'protagonists'), protagonistDecision),
    readChoice(workspace, choicePath(plan.id, 'style'), styleDecision),
  ])
  for (const decision of [protagonists, style]) {
    if (decision && (decision.batchId !== plan.id || decision.at < plan.openedAt ||
      (decision.source === 'user' ? decision.at >= plan.deadline : decision.at < plan.deadline))) {
      throw new Error(`确认记录与批次或期限不匹配：${plan.id}`)
    }
  }
  const first = plan.protagonists[0]!.id
  if (protagonists && (protagonists.value.some(chosen => !plan.protagonists.some(item => item.id === chosen)) ||
    (protagonists.source === 'timeout' && (protagonists.value.length !== 1 || protagonists.value[0] !== first)))) {
    throw new Error('主角确认与已保存候选不匹配')
  }
  if (style && (!plan.styles.includes(style.value) || (style.source === 'timeout' && plan.styles[0] !== style.value))) {
    throw new Error('风格确认与已保存候选不匹配')
  }
  return { protagonists, style }
}

async function progress(workspace: NovelWorkspace, plan: z.infer<typeof planSchema>): Promise<ChapterBatchResult> {
  const { protagonists, style } = await readChoices(workspace, plan)
  const entries = new Map((await workspace.chapters.list()).map(chapter => [chapter.id, chapter]))
  const completedChapters = []
  for (let number = 1; number <= plan.chapterCount; number++) {
    const entry = entries.get(batchChapterId(plan.id, number))
    if (!entry) break
    if (!entry.reportPath) throw new Error(`批次章节缺少评估报告引用：${entry.id}`)
    completedChapters.push(entry)
  }
  if (completedChapters.length && (!protagonists || !style)) throw new Error(`批次已有章节但确认记录缺失：${plan.id}`)
  return {
    id: plan.id, chapterCount: plan.chapterCount, deadline: plan.deadline,
    openedAt: plan.openedAt,
    protagonists: plan.protagonists, styles: plan.styles,
    choices: { protagonistIds: protagonists?.value, style: style?.value },
    completedChapters,
    status: completedChapters.length === plan.chapterCount ? 'completed' : protagonists && style ? 'ready' : 'awaiting-confirmation',
  }
}

/** 生成风格候选，按交付顺序保存角色候选，并在候选齐备后开始计时。 */
export async function prepareChapterBatch(workspace: NovelWorkspace, options: ChapterBatchOptions,
  generateStyles: (material: ChapterMaterial, world: NovelWorldMaterial, protagonists: readonly ProtagonistCandidate[]) => Promise<unknown>,
  signal?: AbortSignal,
): Promise<ChapterBatchResult> {
  signal?.throwIfAborted()
  const { chapterCount, confirmationTimeoutMs } = optionsSchema.parse(options)
  await workspace.readNovelFile('novel.json')
  const [world, stories, chapters] = await Promise.all([workspace.readWorld(), workspace.readSettledStories(), workspace.chapters.list()])
  if (!stories.length) throw new Error('无法准备章节批次：没有已结算故事素材')
  const protagonists = characterCandidates(world)
  if (!protagonists.length) throw new Error('无法准备章节批次：交付中没有角色候选')
  const last = chapters.at(-1)
  const previousChapters = last ? [await workspace.chapters.read(last.id)] : []
  const styles = stylesSchema.parse(await generateStyles({ stories, previousChapters }, world, protagonists))
  signal?.throwIfAborted()
  const openedAt = Date.now()
  const plan = planSchema.parse({
    formatVersion: 1, id: randomUUID(), chapterCount, openedAt, deadline: openedAt + confirmationTimeoutMs, worldDeliveryId: world.id,
    storyIds: stories.map(story => story.storyId), previousChapterIds: previousChapters.map(chapter => chapter.entry.id), protagonists, styles,
  })
  await workspace.createNovelFile(planPath(plan.id), json(plan))
  return progress(workspace, plan)
}

/** 读取原候选、期限、确认与目录进度。 */
export async function inspectChapterBatch(workspace: NovelWorkspace, batchId: string): Promise<ChapterBatchResult> {
  return progress(workspace, await readPlan(workspace, batchId))
}

/** 只读取小说目录下正式的批次计划，候选记录和临时文件不纳入列表。 */
export async function listChapterBatches(workspace: NovelWorkspace): Promise<ChapterBatchResult[]> {
  const plans = []
  for (const file of await workspace.listNovelFiles()) {
    const batchId = /^\.chapter-batch-([0-9a-f-]+)\.json$/i.exec(file)?.[1]
    if (batchId && id.safeParse(batchId).success) plans.push(await readPlan(workspace, batchId))
  }
  plans.sort((a, b) => b.openedAt - a.openedAt || b.id.localeCompare(a.id))
  return Promise.all(plans.map(plan => progress(workspace, plan)))
}

/** 独立确认一项或两项。已经确认的选择保持固定。 */
export async function confirmChapterBatch(workspace: NovelWorkspace, batchId: string, choice: ChapterBatchChoice): Promise<ChapterBatchResult> {
  const plan = await readPlan(workspace, batchId)
  const current = await readChoices(workspace, plan)
  const at = Date.now()
  if (at < plan.openedAt) throw new Error('当前时间早于章节批次的确认起点')
  if (at >= plan.deadline) throw new Error('章节批次确认已到期')
  const { protagonistIds, style } = choice
  if (protagonistIds === undefined && style === undefined) throw new Error('请选择主角或风格')
  if (protagonistIds !== undefined && (!protagonistIds.length || !unique(protagonistIds) ||
    protagonistIds.some(chosen => !plan.protagonists.some(item => item.id === chosen)))) throw new Error('请选择候选中的一位或多位不同主角')
  if (style !== undefined && !plan.styles.includes(style)) throw new Error('请选择一个已保存的风格候选')
  if ((protagonistIds !== undefined && current.protagonists) || (style !== undefined && current.style)) throw new Error('该选择已经确认')
  const meta = { formatVersion: 1, batchId, at, source: 'user' }
  if (protagonistIds !== undefined) await workspace.createNovelFile(choicePath(batchId, 'protagonists'), json({ ...meta, value: protagonistIds }))
  if (style !== undefined) await workspace.createNovelFile(choicePath(batchId, 'style'), json({ ...meta, value: style }))
  return progress(workspace, plan)
}

/** 从持久进度续写。每次评估及保存完成后才推进下一章。 */
export async function advanceChapterBatch(workspace: NovelWorkspace, batchId: string,
  generate: (selection: ChapterMaterialSelection, choices: ChapterWritingChoices) => Promise<EvaluatedChapterDraft>,
  signal?: AbortSignal,
): Promise<ChapterBatchResult> {
  signal?.throwIfAborted()
  const plan = await readPlan(workspace, batchId)
  let state = await progress(workspace, plan)
  signal?.throwIfAborted()
  if (state.status === 'completed') return state
  const at = Date.now()
  if (state.status === 'awaiting-confirmation' && at >= plan.deadline) {
    const defaults = [
      { kind: 'protagonists', confirmed: state.choices.protagonistIds, value: [plan.protagonists[0]!.id] },
      { kind: 'style', confirmed: state.choices.style, value: plan.styles[0]! },
    ] as const
    for (const { kind, confirmed, value } of defaults) {
      if (confirmed !== undefined) continue
      signal?.throwIfAborted()
      try {
        await workspace.createNovelFile(choicePath(batchId, kind), json({ formatVersion: 1, batchId, at, source: 'timeout', value }))
      } catch (error) {
        if (errorCode(error) !== 'EEXIST') throw error
      }
    }
    state = await progress(workspace, plan)
  }
  const { protagonistIds, style } = state.choices
  if (!protagonistIds || style === undefined) return state
  const selected = new Set(protagonistIds)
  const choices = { protagonists: plan.protagonists.filter(item => selected.has(item.id)), style }
  const completed = [...state.completedChapters]
  try {
    const world = await workspace.readWorld()
    if (world.id !== plan.worldDeliveryId) throw new Error('当前世界交付与批次准备时不一致')
    for (let number = completed.length + 1; number <= plan.chapterCount; number++) {
      signal?.throwIfAborted()
      const previous = completed.at(-1)
      const draft = await generate({ storyIds: plan.storyIds, previousChapterIds: previous ? [previous.id] : plan.previousChapterIds }, choices)
      signal?.throwIfAborted()
      completed.push(await workspace.chapters.save(draft, draft.evaluation, batchChapterId(batchId, number)))
    }
    return { ...state, completedChapters: completed, status: 'completed' }
  } catch (error) {
    signal?.throwIfAborted()
    let message = error instanceof Error ? error.message : String(error)
    try { state = await progress(workspace, plan) }
    catch (inspection) {
      message += `；重读进度失败：${inspection instanceof Error ? inspection.message : String(inspection)}`
      state = { ...state, completedChapters: completed }
    }
    return { ...state, status: 'failed', error: message }
  }
}
