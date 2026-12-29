import { randomUUID } from 'node:crypto'
import type { ChapterDraftView, ChapterDraftReceipt, SyncChapterDraftInput, CreateBlankChapterInput, CreateManualNovelInput, SaveNovelProfileInput } from '@fly-novel/contracts'
import { lstat, mkdir, mkdtemp, readdir, realpath, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { isPathUnder } from '@fly-novel/fs-sandbox'
import { ProfileConflict, profileVersion, openNovelFiles, readNovelSources, chapterDraftVersion, inspectSavedChapterEvaluation, type NovelWorkspaceOptions } from '@fly-novel/novel-writing'
import { publishRunFile, readRunFile } from '@fly-novel/story-workflow'
import { novelFileOperations, openNovelWorkbench } from '../novel-workbench.js'
import { type WebStoryRuns } from '../../story/story-runs/index.js'
import { isMissing, requireDirectory } from '../../world/world-storage.js'
import { managedNovelSchema, manualNovelSchema, profileSchema, novelOwnerSchema, type ChapterAction, type CreateNovelInput, type ExistingNovelBinding, type ManagedNovel, type ReviewJob } from './types.js'
import { WebChapterBatches } from './batches.js'

type Entry = { managed: true; value: ManagedNovel; directory: string } | { managed: false; value: ExistingNovelBinding }
type Job = { status: 'running' | 'completed' | 'failed' | 'cancelled'; controller: AbortController; done?: Promise<void> }
const uuid = z.uuid()

export class NovelBindingError extends Error {}

// 仅在单个记录的读取边界使用。资源耗尽、设备错误等继续交给上层处理。
function recordFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error.cause !== undefined) return recordFailure(error.cause)
  if ('code' in error) return ['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP', 'EACCES', 'EPERM',
    'ERR_ENCODING_INVALID_ENCODED_DATA'].includes(String(error.code))
  return error instanceof SyntaxError || error instanceof z.ZodError ||
    error instanceof NovelBindingError || error instanceof ProfileConflict || error.constructor === Error
}

export class WebNovels {
  private readonly creating = new Map<string, { worldId: string; title: string; done: Promise<string> }>()
  private readonly jobs = new Map<string, Job>()
  private readonly reviews = new Map<string, Map<string, ReviewJob>>()
  readonly batches: WebChapterBatches
  private readonly appends = new Map<string, Promise<void>>()
  private readonly saves = new Set<Promise<unknown>>()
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

  /** 调用方先核验世界归属和当前数据根。同一 UUID 只允许在原世界按同一名称重试。 */
  async createManual(worldId: string, input: CreateManualNovelInput): Promise<string> {
    if (this.closing) throw new NovelBindingError('小说工作台正在关闭。')
    const { id, title } = manualNovelSchema.parse(input)
    const active = this.creating.get(id)
    if (active) {
      if (active.worldId !== worldId || active.title !== title) throw new NovelBindingError('本次创建的世界或名称已变化。')
      return active.done
    }
    const done = this.publishManual(worldId, id, title)
    this.creating.set(id, { worldId, title, done })
    try { return await done }
    finally { this.creating.delete(id) }
  }

  private async publishManual(worldId: string, id: string, title: string) {
    const record = managedNovelSchema.parse({ formatVersion: 2, id, worldId, createdAt: new Date().toISOString(), source: null })
    if (this.existing.some(item => item.id === id)) throw new NovelBindingError('不能覆盖已登记的小说。')
    await mkdir(this.root, { recursive: true })
    await requireDirectory(this.root)
    const directory = join(this.root, id)
    const present = await lstat(directory).catch(error => {
      if (isMissing(error)) return undefined
      throw error
    })
    if (present) {
      const entry = await this.get(worldId, id)
      if (!entry?.managed || entry.value.source) throw new NovelBindingError('作品标识已占用，请重新创建。')
      const { workbench } = await this.fileContext(entry)
      const novel = await workbench.readNovel()
      await requireDirectory(join(directory, 'chapters'))
      if (novel.status !== 'existing' || novel.title !== title) throw new NovelBindingError('已有作品与本次创建请求不符。')
      return id
    }

    // 临时目录不具备作品 UUID。只有文件全部就绪才在同一根下发布。
    const staging = await mkdtemp(join(this.root, '.manual-'))
    try {
      const files = await openNovelFiles(staging, true)
      await files.initializeManualNovel(title)
      if (!await publishRunFile(staging, 'web-novel.json', record)) throw new NovelBindingError('作品身份记录已存在。')
      await rename(staging, directory)
      return id
    } catch (error) {
      await rm(staging, { recursive: true, force: true })
      throw error
    }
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
    const value = managedNovelSchema.parse({ formatVersion: 2, id, worldId, createdAt: new Date().toISOString(),
      source: { storyRunId: input.storyRunId, deliveryId: input.deliveryId } })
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
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
    try {
      const record = await readRunFile(directory, 'web-novel.json', novelOwnerSchema)
      if (record.worldId !== worldId) return undefined
      if (record.id !== id) throw new NovelBindingError('小说标识与工作区目录不匹配。')
      const parsed = managedNovelSchema.safeParse(record)
      if (!parsed.success) throw new NovelBindingError('作品记录格式损坏或版本不受支持。')
      return { managed: true, value: parsed.data, directory }
    } catch (error) {
      if (isMissing(error)) throw new Error('作品目录缺少身份记录。', { cause: error })
      throw error
    }
  }

  private async requireCurrent(entry: Entry) {
    const current = await this.get(entry.value.worldId, entry.value.id)
    if (!isDeepStrictEqual(current, entry)) throw new NovelBindingError('小说归属、记录或数据目录已变化。')
  }

  private async binding(entry: Entry) {
    if (entry.managed) {
      const link = entry.value.source
      if (!link) throw new NovelBindingError('小说尚未关联交付与演绎素材。')
      const source = await this.stories.materialSource(entry.value.worldId, link.storyRunId)
      if (!source || source.deliveryId !== link.deliveryId) throw new NovelBindingError('小说绑定的演绎结算或交付不可读取。')
      const paths: NovelWorkspaceOptions = { novelDirectory: entry.directory,
        worldDeliveryPath: source.worldDeliveryPath, storyRunDirectory: source.storyRunDirectory }
      return { paths, sources: { deliveryId: source.deliveryId, storyRunId: source.storyRunId, storyName: source.storyName, materialCount: source.materialCount } }
    }
    const paths: NovelWorkspaceOptions = entry.value
    const { world, stories } = await readNovelSources(paths)
    if (world.worldId !== entry.value.worldId) throw new NovelBindingError('已有小说的世界交付与配置的世界不匹配。')
    if (!stories.length) throw new NovelBindingError('已有小说没有可读取的结算素材。')
    return { paths, sources: { deliveryId: world.id, materialCount: stories.length } }
  }

  private async sourceStatus(entry: Entry) {
    if (entry.managed && !entry.value.source) return { status: 'unlinked' as const }
    try {
      const { sources } = await this.binding(entry)
      return { status: 'linked' as const, ...sources }
    } catch (error) {
      console.error('小说关联素材不可用', entry.value.id, error instanceof Error ? error.name : typeof error)
      return { status: 'unavailable' as const }
    }
  }

  private async fileContext(entry: Entry, write = false) {
    const writable = entry.managed || entry.value.writable === true
    if (write && !writable) throw new NovelBindingError('当前小说以只读方式登记。')
    const directory = entry.managed ? entry.directory : entry.value.novelDirectory
    if (entry.managed ? directory !== join(this.root, entry.value.id) : !this.existing.includes(entry.value)) {
      throw new NovelBindingError('作品不归属当前工作区。')
    }
    if (write) {
      await this.requireCurrent(entry)
      if (!entry.managed && (await isPathUnder(entry.value.worldDeliveryPath, directory) ||
          await isPathUnder(entry.value.storyRunDirectory, directory) || await isPathUnder(directory, entry.value.storyRunDirectory))) {
        throw new NovelBindingError('小说目录与素材位置重叠。')
      }
    }
    const files = await openNovelFiles(directory, write)
    return { directory, key: directoryKey(await realpath(directory)), writable, workbench: novelFileOperations(files) }
  }

  async saveProfile(entry: Entry, input: SaveNovelProfileInput) {
    if (this.closing || this.jobs.get(entry.value.id)?.status === 'running') throw new NovelBindingError('当前暂不可修改作品资料。')
    const { version, ...draft } = profileSchema.parse(input)
    const done = this.fileContext(entry, true).then(async ({ workbench }) => {
      if ((await workbench.readNovel()).status !== 'existing') throw new NovelBindingError('作品尚未创建。')
      await this.requireCurrent(entry)
      await workbench.saveProfile(version, draft)
    })
    this.saves.add(done)
    try { await done } finally { this.saves.delete(done) }
  }

  async detail(entry: Entry) {
    const operation = this.jobs.get(entry.value.id)?.status
    const novel = operation === 'running' ? { status: 'uncreated' as const } : await this.readOverview(entry)
    const sources = await this.sourceStatus(entry)
    return { id: entry.value.id, worldId: entry.value.worldId, managed: entry.managed,
      version: novel.status === 'existing' ? profileVersion(novel) : undefined,
      createdAt: entry.managed ? entry.value.createdAt : undefined,
      writable: entry.managed || entry.value.writable === true, sources, novel, operation }
  }

  private async readOverview(entry: Entry) {
    const { workbench } = await this.fileContext(entry)
    const overview = await workbench.readNovel()
    if (overview.status === 'uncreated' && entry.managed && !entry.value.source) {
      throw new NovelBindingError('无来源作品缺少小说元数据。')
    }
    if (overview.status === 'uncreated') return overview
    return { status: overview.status, title: overview.title, synopsis: overview.synopsis,
      chapters: await Promise.all(overview.chapters.map(async ({ id, title, reportPath }, index) => ({
        id, title, number: index + 1, hasEvaluation: reportPath !== null || await workbench.hasChapterReview(id),
      }))) }
  }

  async batchContext(entry: Entry) {
    await this.requireCurrent(entry)
    const { paths } = await this.binding(entry)
    const workbench = await openNovelWorkbench(paths)
    if ((await workbench.readNovel()).status !== 'existing') throw new NovelBindingError('请先完成小说创建。')
    const directory = await realpath(paths.novelDirectory)
    const key = directoryKey(directory)
    return { directory, key, workbench, writable: entry.managed || entry.value.writable === true }
  }

  private async summaryLink(entry: Entry, cache: Map<string, boolean>) {
    try {
      if (!entry.managed) {
        const [delivery, runs] = await Promise.all([lstat(entry.value.worldDeliveryPath), lstat(entry.value.storyRunDirectory)])
        return delivery.isFile() && runs.isDirectory() ? 'linked' : 'unavailable'
      }
      const { source, worldId } = entry.value
      if (!source) return 'unlinked'
      const key = source.storyRunId + '/' + source.deliveryId
      if (!cache.has(key)) cache.set(key, await this.stories.hasSource(worldId, source.storyRunId, source.deliveryId))
      return cache.get(key) ? 'linked' : 'unavailable'
    } catch (error) {
      if (!recordFailure(error)) throw error
      return 'unavailable'
    }
  }

  async list(worldId: string) {
    let exists = true
    try { await requireDirectory(this.root) }
    catch (error) {
      if (!isMissing(error)) throw error
      exists = false
    }
    const names = exists ? await readdir(this.root) : []
    const ids = new Set([...this.existing.filter(entry => entry.worldId === worldId).map(entry => entry.id), ...names])
    const novels = []
    const links = new Map<string, boolean>()
    for (const id of ids) {
      let entry: Entry | undefined
      try {
        entry = await this.get(worldId, id)
        if (!entry) continue
        const writable = entry.managed || entry.value.writable === true
        const running = this.jobs.get(id)?.status === 'running'
        const directory = entry.managed ? entry.directory : entry.value.novelDirectory
        const novel = running ? { status: 'running' as const }
          : await novelFileOperations(await openNovelFiles(directory, false)).readNovel()
        if (novel.status === 'uncreated' && entry.managed && !entry.value.source) {
          throw new NovelBindingError('无来源作品缺少小说元数据。')
        }
        novels.push({ id, worldId, writable, createdAt: entry.managed ? entry.value.createdAt : undefined,
          source: await this.summaryLink(entry, links),
          status: novel.status, title: novel.status === 'existing' ? novel.title : undefined,
          chapterCount: novel.status === 'existing' ? novel.chapters.length : 0 })
      } catch (error) {
        if (!recordFailure(error)) throw error
        const known = entry !== undefined || error instanceof NovelBindingError
        console.error(known ? '小说工作区读取失败' : '无法核实作品归属，已隔离', id,
          error instanceof Error && 'code' in error ? error.code : error instanceof Error ? error.name : typeof error)
        if (known) novels.push({ id, worldId, status: 'unavailable' as const, title: undefined, chapterCount: 0 })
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
        const context = await this.fileContext(entry)
        const reviews = Array.from(this.reviews.get(context.key) ?? []).map(([id, job]) => ({ id, status: job.status }))
        return { item, creation, history: await this.batches.history(context), reviews }
      } catch (error) {
        console.error('小说任务状态读取失败', item.id, error instanceof Error ? error.name : typeof error)
        return { item, creation, unavailable: true }
      }
    }))
  }

  /** 仅投影目录，不逐章探测评估，也不装配素材。 */
  async directory(entry: Entry) {
    const { workbench, writable } = await this.fileContext(entry)
    const { id, worldId } = entry.value
    const state = await workbench.readNovel()
    if (state.status !== 'existing') {
      if (entry.managed && !entry.value.source) throw new NovelBindingError('无来源作品缺少小说元数据。')
      return { id, worldId, writable: false, pending: false, chapters: null }
    }
    const pending = await workbench.hasPending()
    return { id, worldId, writable, pending,
      chapters: state.chapters.map(({ id, title }, index) => ({ id, title, number: index + 1 })) }
  }

  async appendBlank(entry: Entry, input: CreateBlankChapterInput) {
    const { id, worldId } = entry.value
    if (id !== input.novelId || this.closing || this.jobs.get(id)?.status === 'running') {
      throw new NovelBindingError('请重新打开当前作品后再创建章节。')
    }
    // 多窗口提交按作品排队。磁盘待提交记录仍与 AI、修订和评估共用。
    const previous = this.appends.get(id)
    let release!: () => void
    const done = new Promise<void>(resolve => { release = resolve })
    this.appends.set(id, done)
    try {
      await previous
      const { workbench } = await this.fileContext(entry, true)
      if ((await workbench.readNovel()).status !== 'existing') throw new NovelBindingError('作品尚未创建。')
      await this.requireCurrent(entry)
      const number = await workbench.appendBlank(input.id, input.title)
      return { id: input.id.toLowerCase(), novelId: id, worldId, number }
    } finally {
      release()
      if (this.appends.get(id) === done) this.appends.delete(id)
    }
  }

  async readDraft(entry: Entry, id: string): Promise<ChapterDraftView> {
    const { workbench, writable } = await this.fileContext(entry)
    await this.requireCurrent(entry)
    if ((await workbench.readNovel()).status !== 'existing') throw new NovelBindingError('作品尚未创建。')
    return { id, worldId: entry.value.worldId, novelId: entry.value.id, writable, ...await workbench.readDraft(id) }
  }

  async syncDraft(entry: Entry, input: SyncChapterDraftInput): Promise<ChapterDraftReceipt> {
    const { worldId, novelId, id, requestId } = input
    if (this.closing || this.jobs.get(novelId)?.status === 'running' ||
        worldId !== entry.value.worldId || novelId !== entry.value.id) {
      throw new NovelBindingError('请重新打开当前作品后再同步。')
    }
    const done = this.fileContext(entry, true).then(async ({ workbench }) => {
      if ((await workbench.readNovel()).status !== 'existing') throw new NovelBindingError('作品尚未创建。')
      await this.requireCurrent(entry)
      const revision = await workbench.syncDraft(id, input)
      return { worldId, novelId, id, requestId, revision }
    })
    this.saves.add(done)
    try { return await done } finally { this.saves.delete(done) }
  }

  async chapter(entry: Entry, id: string) {
    if (!uuid.safeParse(id).success) return undefined
    const { workbench, key } = await this.fileContext(entry)
    const state = await workbench.readNovel()
    if (state.status !== 'existing') return undefined
    const index = state.chapters.findIndex(chapter => chapter.id === id)
    if (index < 0) return undefined
    // 先取任务状态，避免读到旧报告后把刚完成的任务标成已完成。
    const evaluationOperation = this.reviews.get(key)?.get(id)?.status
    const chapter = await workbench.readChapter(id)
    const { title } = chapter.entry
    const body = chapter.body
    return { id, title, number: index + 1, body, version: chapterDraftVersion({ title, body }),
      evaluationOperation, evaluation: inspectSavedChapterEvaluation(chapter) }
  }

  async chapterAction(entry: Entry, id: string, action: ChapterAction) {
    if (this.closing) throw new NovelBindingError('小说工作台正在关闭。')
    const { key, workbench } = await this.fileContext(entry, true)
    if (action.action === 'cancel-evaluation') {
      const active = this.reviews.get(key)?.get(id)
      if (active?.status !== 'running') throw new NovelBindingError('当前章节没有正在运行的评估。')
      active.controller.abort()
      return
    }
    if (action.action === 'save') {
      if ((await workbench.readNovel()).status !== 'existing') throw new NovelBindingError('请先完成小说创建。')
      if (this.closing) throw new NovelBindingError('小说工作台正在关闭。')
      await workbench.reviseChapter(id, action.version, action.body)
      return
    }
    const draft = await workbench.readChapter(id)
    if (!draft.body.trim()) throw new NovelBindingError('空白章节不能送评。')
    const context = await this.batchContext(entry)
    if (this.closing) throw new NovelBindingError('小说工作台正在关闭。')
    if (this.reviews.get(key)?.get(id)?.status === 'running') throw new NovelBindingError('当前章节已有评估正在运行。')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeout)
    const job: ReviewJob = { status: 'running', controller, done: Promise.resolve().then(async () => {
      try {
        await context.workbench.reviewChapter(id, action.version, controller.signal)
        job.status = 'completed'
      } catch (error) {
        job.status = controller.signal.aborted ? 'cancelled' : 'failed'
        if (!controller.signal.aborted) console.error('章节评估失败', id, error instanceof Error ? error.name : typeof error)
      } finally { clearTimeout(timer) }
    }) }
    const reviewJobs = this.reviews.get(key) ?? new Map<string, ReviewJob>()
    reviewJobs.set(id, job)
    this.reviews.set(key, reviewJobs)
  }

  start(entry: Entry): boolean {
    if (!entry.managed || !entry.value.source || this.closing || this.jobs.get(entry.value.id)?.status === 'running') return false
    const controller = new AbortController()
    const job: Job = { status: 'running', controller }
    this.jobs.set(entry.value.id, job)
    const timer = setTimeout(() => controller.abort(), this.timeout)
    job.done = this.requireCurrent(entry).then(() => this.binding(entry)).then(async ({ paths }) => {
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
    return this.appends.size > 0 || this.saves.size > 0 || this.creating.size > 0 || this.batches.busy || [...this.jobs.values()].some(job => job.status === 'running') ||
      [...this.reviews.values()].some(jobs => [...jobs.values()].some(job => job.status === 'running'))
  }

  async close(): Promise<void> {
    this.closing = true
    for (const job of this.jobs.values()) if (job.status === 'running') job.controller.abort()
    const reviews = [...this.reviews.values()].flatMap(jobs => [...jobs.values()])
    for (const job of reviews) if (job.status === 'running') job.controller.abort()
    await Promise.all([this.batches.close(), Promise.allSettled(this.appends.values()), Promise.allSettled(this.saves), Promise.allSettled([...this.creating.values()].map(item => item.done)), ...[...this.jobs.values()].map(job => job.done), ...reviews.map(job => job.done)])
  }
}

function directoryKey(directory: string): string {
  return process.platform === 'win32' ? directory.toLowerCase() : directory
}
