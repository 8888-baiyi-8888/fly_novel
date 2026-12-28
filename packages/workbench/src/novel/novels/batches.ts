import { readdir } from 'node:fs/promises'
import { z } from 'zod'
import type { ChapterBatchChoice, ChapterBatchResult } from '@fly-novel/novel-writing'
import { publishRunFile, readRunFile } from '@fly-novel/story-workflow'
import type { BatchJob, BatchPreparation, WebBatchHistoryContext, WebBatchContext } from './types.js'

const outcomeSchema = z.object({
  formatVersion: z.literal(1), batchId: z.uuid(), attempt: z.number().int().positive().safe(),
  status: z.enum(['failed', 'cancelled']), reason: z.string().min(1),
}).strict()
const filename = (id: string, attempt: number) => `.web-batch-${id}.${attempt}.json`

export class ChapterBatchError extends Error {}

function failureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '章节操作失败'
  return message
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [已隐藏]')
    .replace(/\bsk-[a-z0-9_-]{8,}/gi, '[已隐藏]')
    .slice(0, 1800).trim() || '章节操作失败'
}

async function lastAttempts(directory: string) {
  const attempts = new Map<string, number>()
  for (const name of await readdir(directory, { withFileTypes: true })) {
    const match = name.isFile() && /^\.web-batch-([0-9a-f-]{36})\.(\d+)\.json$/i.exec(name.name)
    if (!match) continue
    const attempt = Number(match[2])
    if (Number.isSafeInteger(attempt) && attempt > (attempts.get(match[1]) ?? 0)) attempts.set(match[1], attempt)
  }
  return attempts
}

export class WebChapterBatches {
  private readonly jobs = new Map<string, BatchJob>()
  private readonly preparations = new Map<string, BatchPreparation>()
  private closing = false

  constructor(private readonly timeout: number) {}

  private requireWritable(context: WebBatchContext) {
    if (!context.writable) throw new ChapterBatchError('当前小说以只读方式登记。')
    if (this.closing) throw new ChapterBatchError('小说工作台正在关闭。')
    if (this.jobs.has(context.key)) throw new ChapterBatchError('当前小说已有章节操作正在运行。')
  }

  private async present(context: WebBatchHistoryContext, batch: ChapterBatchResult, running: boolean, attempt?: number) {
    const latest = !running && batch.status !== 'completed' && attempt !== undefined
      ? await readRunFile(context.directory, filename(batch.id, attempt), outcomeSchema) : undefined
    if (latest && (latest.batchId !== batch.id || latest.attempt !== attempt)) throw new Error('批次运行结果与记录标识不匹配')
    return {
      id: batch.id, chapterCount: batch.chapterCount, openedAt: batch.openedAt, deadline: batch.deadline,
      protagonists: batch.protagonists, styles: batch.styles, choices: batch.choices,
      completedChapters: batch.completedChapters.map(({ id, title }) => ({ id, title })),
      status: running ? 'running' : latest?.status ?? batch.status, reason: latest?.reason,
    }
  }

  async history(context: WebBatchHistoryContext) {
    const job = this.jobs.get(context.key)
    const preparation = this.preparations.get(context.key)
    const [batches, attempts] = await Promise.all([context.workbench.listChapterBatches(), lastAttempts(context.directory)])
    return {
      batches: await Promise.all(batches.map(batch => this.present(context, batch, job?.action === 'advance' && job.batchId === batch.id, attempts.get(batch.id)))),
      preparation, writable: context.writable, serverTime: Date.now(),
    }
  }

  async detail(context: WebBatchContext, id: string) {
    const job = this.jobs.get(context.key)
    const [batches, attempts] = await Promise.all([context.workbench.listChapterBatches(), lastAttempts(context.directory)])
    const batch = batches.find(item => item.id === id)
    if (!batch) return undefined
    return {
      batch: await this.present(context, batch, job?.action === 'advance' && job.batchId === id, attempts.get(id)),
      writable: context.writable, serverTime: Date.now(),
    }
  }

  private launch(context: WebBatchContext, action: 'prepare' | 'advance', batchId: string | undefined,
    run: (signal: AbortSignal) => Promise<void>) {
    this.requireWritable(context)
    const controller = new AbortController()
    const job: BatchJob = { action, batchId, controller }
    this.jobs.set(context.key, job)
    const timer = setTimeout(() => controller.abort(), this.timeout)
    job.done = Promise.resolve().then(() => run(controller.signal)).finally(() => {
      clearTimeout(timer)
      this.jobs.delete(context.key)
    })
    // 任务由应用持有，浏览器断开后也会执行清理。
    void job.done.catch(error => console.error('Web 章节操作记录失败', error instanceof Error ? error.name : typeof error))
  }

  prepare(context: WebBatchContext, chapterCount?: number): void {
    this.launch(context, 'prepare', undefined, async signal => {
      try {
        const batch = await context.workbench.createChapters({ chapterCount }, signal)
        this.preparations.set(context.key, { status: 'completed', batchId: batch.id })
      } catch (error) {
        this.preparations.set(context.key, {
          status: signal.aborted ? 'cancelled' : 'failed',
          reason: signal.aborted ? '已取消准备候选。' : failureReason(error),
        })
      }
    })
    this.preparations.set(context.key, { status: 'running' })
  }

  async confirm(context: WebBatchContext, id: string, choice: ChapterBatchChoice) {
    this.requireWritable(context)
    const job: BatchJob = { action: 'confirm', batchId: id, controller: new AbortController() }
    this.jobs.set(context.key, job)
    const work = context.workbench.confirmChapterBatch(id, choice)
    job.done = work.then(() => {}, () => {})
    try { await work }
    catch (error) { throw new ChapterBatchError(failureReason(error)) }
    finally { this.jobs.delete(context.key) }
  }

  async advance(context: WebBatchContext, id: string): Promise<void> {
    this.requireWritable(context)
    const batch = await context.workbench.inspectChapterBatch(id)
    if (batch.status === 'completed') return
    if (batch.status === 'awaiting-confirmation' && Date.now() < batch.deadline) throw new ChapterBatchError('请先确认主角和风格，或等到确认到期。')
    this.launch(context, 'advance', id, async signal => {
      let failure: string | undefined
      try {
        const result = await context.workbench.createChapters({ batchId: id }, signal)
        if (result.status === 'failed') failure = failureReason(result.error)
      } catch (error) {
        failure = failureReason(error)
      }
      if (failure !== undefined) {
        const attempt = ((await lastAttempts(context.directory)).get(id) ?? 0) + 1
        const outcome = outcomeSchema.parse({
          formatVersion: 1, batchId: id, attempt, status: signal.aborted ? 'cancelled' : 'failed',
          reason: signal.aborted ? '已停止本次创作，保存的章节可继续阅读。' : failure,
        })
        if (!await publishRunFile(context.directory, filename(id, attempt), outcome)) throw new Error('批次运行结果已存在')
      }
    })
  }

  cancel(context: WebBatchContext, id?: string): void {
    if (!context.writable) throw new ChapterBatchError('当前小说以只读方式登记。')
    const job = this.jobs.get(context.key)
    if (!job || job.batchId !== id || job.action === 'confirm') throw new ChapterBatchError('没有可取消的对应操作。')
    job.controller.abort()
  }

  get busy(): boolean { return this.jobs.size > 0 }

  async close(): Promise<void> {
    this.closing = true
    for (const job of this.jobs.values()) if (job.action !== 'confirm') job.controller.abort()
    await Promise.allSettled([...this.jobs.values()].map(job => job.done))
  }
}
