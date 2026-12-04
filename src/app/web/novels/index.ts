import { randomUUID } from 'node:crypto'
import { mkdir, readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { chapterDraftVersion, inspectSavedChapterEvaluation, type NovelWorkspaceOptions } from '../../../novel-writing/index.js'
import { publishRunFile, readRunFile } from '../../../story-workflow/run/run-file.js'
import { readDeliveredWorld } from '../../../world-init/recovery/delivery.js'
import { openNovelWorkbench } from '../../novel-workbench.js'
import { type WebStoryRuns } from '../story-runs/index.js'
import { isMissing, requireDirectory } from '../world-storage.js'
import { managedNovelSchema, type ChapterAction, type CreateNovelInput, type ExistingNovelBinding, type ManagedNovel, type ReviewJob } from './types.js'
import { WebChapterBatches } from './batches.js'

type Entry = { managed: true; value: ManagedNovel; directory: string } | { managed: false; value: ExistingNovelBinding }
type Job = { status: 'running' | 'completed' | 'failed' | 'cancelled'; controller: AbortController; done?: Promise<void> }
const uuid = z.uuid()

export class NovelBindingError extends Error {}

export class WebNovels {
  private readonly jobs = new Map<string, Job>()
  private readonly reviews = new Map<string, Map<string, ReviewJob>>()
  readonly batches: WebChapterBatches
  private closing = false

  constructor(private readonly root: string, private readonly existing: readonly ExistingNovelBinding[],
    private readonly stories: WebStoryRuns, private readonly timeout: number) {
    this.batches = new WebChapterBatches(timeout)
  }

  async sources(worldId: string) {
    const result = []
    for (const run of await this.stories.list(worldId)) {
      if (['planning', 'unplanned', 'no-events', 'not-started'].includes(run.status)) continue
      const source = await this.stories.materialSource(worldId, run.id)
      if (source) result.push({ deliveryId: source.deliveryId, storyRunId: source.storyRunId,
        storyName: source.storyName, materialCount: source.materialCount })
    }
    return result
  }

  async create(worldId: string, input: CreateNovelInput): Promise<string> {
    if (this.closing) throw new NovelBindingError('小说工作台正在关闭。')
    const source = await this.stories.materialSource(worldId, input.storyRunId)
    if (!source || source.deliveryId !== input.deliveryId) throw new NovelBindingError('未找到匹配交付的正式结算素材，请重新选择。')
    const id = randomUUID()
    const directory = join(this.root, id)
    await mkdir(this.root, { recursive: true })
    await requireDirectory(this.root)
    await mkdir(directory)
    const value = managedNovelSchema.parse({ formatVersion: 1, id, worldId, storyRunId: input.storyRunId,
      deliveryId: input.deliveryId, createdAt: new Date().toISOString() })
    if (!await publishRunFile(directory, 'web-novel.json', value)) throw new Error('小说标识已占用')
    this.start({ managed: true, value, directory })
    return id
  }

  async get(worldId: string, id: string): Promise<Entry | undefined> {
    if (!uuid.safeParse(id).success) return undefined
    const external = this.existing.find(novel => novel.id === id)
    if (external) return external.worldId === worldId ? { managed: false, value: external } : undefined
    const directory = join(this.root, id)
    try {
      await requireDirectory(directory)
      const value = await readRunFile(directory, 'web-novel.json', managedNovelSchema)
      if (value.id !== id) throw new Error('小说标识与工作区目录不匹配')
      return value.worldId === worldId ? { managed: true, value, directory } : undefined
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
  }

  private async binding(entry: Entry) {
    if (entry.managed) {
      const source = await this.stories.materialSource(entry.value.worldId, entry.value.storyRunId)
      if (!source || source.deliveryId !== entry.value.deliveryId) throw new NovelBindingError('小说绑定的演绎结算或交付不可读取。')
      const paths: NovelWorkspaceOptions = { novelDirectory: entry.directory,
        worldDeliveryPath: source.worldDeliveryPath, storyRunDirectory: source.storyRunDirectory }
      return { paths, sources: { deliveryId: source.deliveryId, storyRunId: source.storyRunId, storyName: source.storyName, materialCount: source.materialCount } }
    }
    const paths: NovelWorkspaceOptions = entry.value
    const world = await readDeliveredWorld(paths.worldDeliveryPath)
    if (world.worldId !== entry.value.worldId) throw new NovelBindingError('已有小说的世界交付与配置的世界不匹配。')
    return { paths, sources: { deliveryId: world.id } }
  }

  async detail(entry: Entry) {
    const { paths, sources } = await this.binding(entry)
    const status = this.jobs.get(entry.value.id)?.status
    const novel = status === 'running' ? { status: 'uncreated' as const } : await this.readOverview(paths)
    return { id: entry.value.id, worldId: entry.value.worldId, managed: entry.managed,
      writable: entry.managed || entry.value.writable === true, sources, novel, operation: status }
  }

  private async readOverview(paths: NovelWorkspaceOptions) {
    const workbench = await openNovelWorkbench(paths)
    const overview = await workbench.readNovel()
    if (overview.status === 'uncreated') return overview
    return { status: overview.status, title: overview.title, synopsis: overview.synopsis,
      chapters: await Promise.all(overview.chapters.map(async ({ id, title, reportPath }, index) => ({
        id, title, number: index + 1, hasEvaluation: reportPath !== null || await workbench.hasChapterReview(id),
      }))) }
  }

  async batchContext(entry: Entry) {
    const { paths } = await this.binding(entry)
    const workbench = await openNovelWorkbench(paths)
    if ((await workbench.readNovel()).status !== 'existing') throw new NovelBindingError('请先完成小说创建。')
    const directory = await realpath(paths.novelDirectory)
    const key = directoryKey(directory)
    return { directory, key, workbench, writable: entry.managed || entry.value.writable === true }
  }

  async list(worldId: string) {
    let names: string[]
    try {
      await requireDirectory(this.root)
      names = await readdir(this.root)
    } catch (error) {
      if (!isMissing(error)) throw error
      names = []
    }
    const ids = new Set([...this.existing.filter(entry => entry.worldId === worldId).map(entry => entry.id), ...names])
    const novels = []
    for (const id of ids) {
      const entry = await this.get(worldId, id)
      if (!entry) continue
      try {
        const detail = await this.detail(entry)
        novels.push({ id, status: detail.operation === 'running' ? 'running' : detail.novel.status,
          title: detail.novel.status === 'existing' ? detail.novel.title : undefined,
          chapterCount: detail.novel.status === 'existing' ? detail.novel.chapters.length : 0 })
      } catch (error) {
        console.error('小说工作区读取失败', id, error)
        novels.push({ id, status: 'unavailable', chapterCount: 0 })
      }
    }
    return novels
  }

  async taskStates(worldId: string) {
    const items = await this.list(worldId)
    return Promise.all(items.map(async item => {
      const creation = this.jobs.get(item.id)?.status
      if (item.status !== 'existing') return { item, creation }
      try {
        const entry = await this.get(worldId, item.id)
        if (!entry) return { item, creation }
        const context = await this.batchContext(entry)
        const reviews = Array.from(this.reviews.get(context.key) ?? []).map(([id, job]) => ({ id, status: job.status }))
        return { item, creation, history: await this.batches.history(context), reviews }
      } catch (error) {
        console.error('小说任务状态读取失败', item.id, error instanceof Error ? error.name : typeof error)
        return { item, creation, unavailable: true }
      }
    }))
  }

  async chapter(entry: Entry, id: string) {
    if (!uuid.safeParse(id).success) return undefined
    const { paths } = await this.binding(entry)
    const workbench = await openNovelWorkbench(paths)
    const state = await workbench.readNovel()
    if (state.status !== 'existing') return undefined
    const index = state.chapters.findIndex(chapter => chapter.id === id)
    if (index < 0) return undefined
    const chapter = await workbench.readChapter(id)
    const { title } = chapter.entry
    const body = chapter.body.trim()
    const key = directoryKey(await realpath(paths.novelDirectory))
    return { id, title, number: index + 1, body, version: chapterDraftVersion({ title, body }),
      evaluationOperation: this.reviews.get(key)?.get(id)?.status, evaluation: inspectSavedChapterEvaluation(chapter) }
  }

  async chapterAction(entry: Entry, id: string, action: ChapterAction) {
    const context = await this.batchContext(entry)
    if (!context.writable) throw new NovelBindingError('当前小说以只读方式登记。')
    if (this.closing) throw new NovelBindingError('小说工作台正在关闭。')
    const { key, workbench } = context
    const jobs = this.reviews.get(key)
    const active = jobs?.get(id)
    if (action.action === 'cancel-evaluation') {
      if (active?.status !== 'running') throw new NovelBindingError('当前章节没有正在运行的评估。')
      active.controller.abort()
      return
    }
    if (action.action === 'save') {
      await workbench.reviseChapter(id, action.version, action.body)
      return
    }
    if (active?.status === 'running') throw new NovelBindingError('当前章节已有评估正在运行。')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeout)
    const job: ReviewJob = { status: 'running', controller, done: Promise.resolve().then(async () => {
      try {
        await workbench.reviewChapter(id, action.version, controller.signal)
        job.status = 'completed'
      } catch (error) {
        job.status = controller.signal.aborted ? 'cancelled' : 'failed'
        if (!controller.signal.aborted) console.error('章节评估失败', id, error instanceof Error ? error.name : typeof error)
      } finally { clearTimeout(timer) }
    }) }
    const reviewJobs = jobs ?? new Map<string, ReviewJob>()
    reviewJobs.set(id, job)
    this.reviews.set(key, reviewJobs)
  }

  start(entry: Entry): boolean {
    if (!entry.managed || this.closing || this.jobs.get(entry.value.id)?.status === 'running') return false
    const controller = new AbortController()
    const job: Job = { status: 'running', controller }
    this.jobs.set(entry.value.id, job)
    const timer = setTimeout(() => controller.abort(), this.timeout)
    job.done = this.binding(entry).then(async ({ paths }) => {
      controller.signal.throwIfAborted()
      const workbench = await openNovelWorkbench(paths)
      if ((await workbench.readNovel()).status === 'uncreated') await workbench.createNovel(controller.signal)
      job.status = 'completed'
    }).catch(error => {
      job.status = controller.signal.aborted ? 'cancelled' : 'failed'
      if (!controller.signal.aborted) console.error('小说创建失败', entry.value.id, error instanceof Error ? error.name : typeof error)
    }).finally(() => clearTimeout(timer))
    return true
  }

  get busy(): boolean {
    return this.batches.busy || [...this.jobs.values()].some(job => job.status === 'running') ||
      [...this.reviews.values()].some(jobs => [...jobs.values()].some(job => job.status === 'running'))
  }

  async close(): Promise<void> {
    this.closing = true
    for (const job of this.jobs.values()) if (job.status === 'running') job.controller.abort()
    const reviews = [...this.reviews.values()].flatMap(jobs => [...jobs.values()])
    for (const job of reviews) if (job.status === 'running') job.controller.abort()
    await Promise.all([this.batches.close(), ...[...this.jobs.values()].map(job => job.done), ...reviews.map(job => job.done)])
  }
}

function directoryKey(directory: string): string {
  return process.platform === 'win32' ? directory.toLowerCase() : directory
}
