import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { LlmError } from '@fly-novel/llm'
import { z } from 'zod'
import { openStoryRunRecords, runDigest } from '../run/run-records.js'
import { CollaborationStore, PlanStore } from '../records/story-store.js'
import { inspectStoryProgress } from '../story-execution/story-progress.js'
import { advanceStoryTree, type StoryTreeOptions, type StoryTreeRuntime } from '../story-execution/story-progression.js'
import type { OpenDirectors } from '../story-runtime/story-director-runtime.js'
import { currentRunOwner, readRunOwner, runOwnerSchema } from '../run/run-owner.js'
import { readStoryAssistance } from '../story-execution/story-assistance.js'
import { bindStoryDecisionOutput } from '../story-execution/story-decision-output.js'
import { openStory } from '../story-execution/story-query.js'
import { reviewChoiceSchema, storyReviewPolicySchema, type StoryReviewChoice, type StoryReviewOptions } from '../records/story-review.js'
import { reviewStoryArrangement, saveReviewChoice } from './story-review-execution.js'
import { inspectStoryEvidence, type StoryEvidenceOptions } from './story-evidence.js'
import { startNextStoryRound, type PlanNextRound } from './story-next-round.js'
import type { PlanInput } from '../records/story-record-formats.js'

const uuid = z.string().uuid()
const rootSchema = z.object({ planId: uuid, rootStoryId: uuid }).strict()
const batchSchema = z.object({ limit: z.number().int().positive(), baseline: z.array(uuid) }).strict()
const releaseSchema = z.literal(true)
const runtimeSchema = z.literal('story-runtime')
const sessionSchema = z.string().min(1)

interface StoryExecutionServices {
  readonly evidence?: StoryEvidenceOptions
  readonly planNext?: PlanNextRound
}

async function prepareStoryTreeExecution(options: StoryTreeOptions, directors: OpenDirectors, planId: string,
  runtime?: StoryTreeRuntime, review?: StoryReviewOptions, services?: StoryExecutionServices) {
  uuid.parse(planId)
  z.number().int().positive().parse(options.limit ?? 5)
  // 独立的记录身份，避免只读故事查询把执行权记录当作已建立的故事节点。
  const hash = runDigest(['story-execution', planId])
  const executionId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
  const roots = { planRoot: options.planRoot, collaborationRoot: options.collaborationRoot, protectedRoots: [...options.protectedRoots] }
  if (runtime?.sessionRoot !== undefined) await PlanStore.open(runtime.sessionRoot, [roots.planRoot, roots.collaborationRoot, ...roots.protectedRoots])
  const settings = { ...options, ...roots }
  const records = await openStoryRunRecords(roots.collaborationRoot, [roots.planRoot, ...roots.protectedRoots])
  const store = await CollaborationStore.open(roots.collaborationRoot, roots.planRoot, roots.protectedRoots)
  const reviewOptions = review && { ...review, policy: storyReviewPolicySchema.parse(review.policy) }
  const inspectProgress = () => inspectStoryProgress(roots, planId)
  const readReview = async (storyId: string) => (await openStory(roots, planId, storyId)).review
  async function inspect() {
    const state = await inspectProgress()
    if (state.status === 'needs-review' && state.current && 'next' in state && state.next) {
      // 审阅决定可与只读诊断并发，整个快照仅表示本次观察。
      const pending = await readReview(state.current.storyId)
      if (pending && !pending.decision) {
        return { ...state, status: 'awaiting-review' as const, reason: '等待用户审阅父故事安排', review: pending.review }
      }
    }
    return state
  }
  const inspectEvidence = async () => inspectStoryEvidence(store, planId, await inspect(), services?.evidence)

  async function acquire(signal?: AbortSignal) {
    for (let attempt = 1; ; attempt++) {
      const key = `story-execution.attempt.${attempt}`
      const saved = await records.read(executionId, key, runOwnerSchema)
      if (saved) {
        if (await records.read(executionId, `${key}.release`, releaseSchema)) continue
        const status = readRunOwner(saved)
        if (status === 'exited') continue
        throw new Error(status === 'running' ? '故事已有执行者' : '原故事执行者退出状态待核查')
      }
      signal?.throwIfAborted()
      if (!await records.publish(executionId, key, runOwnerSchema, currentRunOwner())) throw new Error('故事已有执行者')
      return () => records.save(executionId, `${key}.release`, releaseSchema, true)
    }
  }

  async function withOwnership<T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
    signal?.throwIfAborted()
    const release = await acquire(signal)
    let failure: { error: unknown } | undefined
    try {
      signal?.throwIfAborted()
      return await operation()
    } catch (error) {
      failure = { error }
      throw error
    } finally {
      try { await release() }
      catch (error) {
        if (failure) throw new AggregateError([failure.error, error], '故事执行和释放记录均失败')
        throw error
      }
    }
  }

  return Object.freeze({
    inspect,
    inspectEvidence,
    startNextRound(requestId: string, input: PlanInput, signal: AbortSignal) {
      const planNext = services?.planNext
      if (!planNext) return Promise.reject(new Error('下一轮规划须配置故事导演持久会话目录'))
      return withOwnership(signal, () => startNextStoryRound(roots, records, planId, requestId, input, inspectEvidence, planNext, signal))
    },
    readReview,
    decideReview(storyId: string, reviewId: string, choice: StoryReviewChoice | undefined, signal: AbortSignal) {
      return withOwnership(signal, async () => {
        const { node } = await openStory(roots, planId, storyId)
        return saveReviewChoice(store, node, reviewId, choice, signal)
      })
    },
    /** 继续原任务。一个中断批次沿用此前保存的数量。 */
    advance(signal?: AbortSignal) {
      return withOwnership(signal, async () => {
        const state = await inspectProgress()
        if (state.status === 'needs-review' && state.recordInvalid) throw new Error(`故事记录格式待核查：${state.reason}`)
        let root = await records.read(executionId, 'story-execution.root', rootSchema)
        const mode = await records.read(executionId, 'story-execution.runtime', runtimeSchema)
        if (mode && !runtime) throw new Error('该规划已绑定 Story Runtime 运行入口')
        if (!root && state.status !== 'not-started') {
          if (!mode && state.status === 'completed') return state
          throw new Error(state.status === 'needs-review'
            ? `现有故事缺少可核对的运行归属：${state.reason}` : '现有故事缺少可核对的运行归属')
        }
        const activeRuntime = mode || !root ? runtime : undefined
        const reviewKey = 'story-execution.review-policy'
        const savedReview = await records.read(executionId, reviewKey, storyReviewPolicySchema)
        if (state.status === 'completed') return state
        if (savedReview && !isDeepStrictEqual(savedReview, reviewOptions?.policy)) throw new Error('故事运行须使用原审阅设置继续')
        if (reviewOptions && !savedReview) {
          if (root || !activeRuntime) throw new Error('审阅须在新故事运行开始前配置')
          await records.save(executionId, reviewKey, storyReviewPolicySchema, reviewOptions.policy)
        }
        if (activeRuntime && !mode) {
          await records.save(executionId, 'story-execution.runtime', runtimeSchema, 'story-runtime')
        }
        if (activeRuntime) {
          const key = 'story-execution.session-root'
          const savedRoot = await records.read(executionId, key, sessionSchema)
          const expected = activeRuntime.sessionRootBinding ?? activeRuntime.sessionRoot
          if (savedRoot !== undefined && savedRoot !== expected && savedRoot !== activeRuntime.sessionRoot) {
            throw new Error('故事运行须使用原导演会话目录继续')
          }
          if (savedRoot === undefined && expected !== undefined) {
            await records.save(executionId, key, sessionSchema, expected)
          }
        }
        if (!root) {
          root = await records.save(executionId, 'story-execution.root', rootSchema, { planId, rootStoryId: randomUUID() })
        }
        if (root.planId !== planId) throw new Error('故事执行与原规划不匹配')
        if (state.status !== 'not-started' && state.rootStoryId && state.rootStoryId !== root.rootStoryId) throw new Error('已有故事根与执行记录不匹配')
        const latest = state.status === 'not-started' ? undefined : state.batch
        const resumeBatch = state.status === 'paused' ? state.batch : undefined
        const confirmed = state.status === 'not-started' ? [] : state.confirmed.filter(item => item.counted).map(item => item.result.storyId)
        const batchKey = `story-execution.batch.${(latest ?? 0) + 1}`
        const recover = state.status === 'needs-review'
        let batch = await records.read(executionId, batchKey, batchSchema)
        if (!batch) {
          if (recover) throw new Error('中断批次缺少故事执行记录')
          batch = await records.save(executionId, batchKey, batchSchema, { limit: settings.limit ?? 5, baseline: confirmed })
        }
        const baseline = new Set(batch.baseline)
        if (baseline.size !== batch.baseline.length || batch.baseline.some(id => !confirmed.includes(id))) throw new Error('已保存的批次起点无法核对')
        const completedSinceBatch = new Set(confirmed.filter(id => !baseline.has(id)))
        if (completedSinceBatch.size > batch.limit) throw new Error('中断批次已经超出保存的数量')
        const output = bindStoryDecisionOutput(records, executionId, planId, signal)
        const runtimeIssue = await advanceStoryTree({ ...settings, limit: batch.limit }, directors, planId, signal, resumeBatch, {
          rootStoryId: root.rootStoryId, recover, completedSinceBatch, runtime: activeRuntime,
          review: reviewOptions && ((node, activeSignal) => reviewStoryArrangement(store, node, reviewOptions, activeSignal)),
          output: (key, input, schema, generate) => output(`story-execution.model.${key}`, input, schema, generate),
          async readDecisions(node) {
            if (!node.parentStoryId) throw new Error('场景协助缺少直接上级')
            return (await readStoryAssistance(records, store, { ...node, parentStoryId: node.parentStoryId })).map(entry => entry.decision)
          },
        })
        const progress = await inspect()
        return runtimeIssue ? { ...progress, runtimeIssue } : progress
      })
    },
  })
}

type StoryTreeExecution = Awaited<ReturnType<typeof prepareStoryTreeExecution>>

/** 管理一个规划的本地运行生命周期，跨进程推进沿用持久执行权。 */
export class StoryWorkflowManager {
  readonly #lifetime = new AbortController()
  #active?: Promise<unknown>
  #closing?: Promise<void>

  private constructor(readonly planId: string, private readonly execution: StoryTreeExecution) {}

  static async open(options: StoryTreeOptions, directors: OpenDirectors, planId: string, runtime?: StoryTreeRuntime, review?: StoryReviewOptions,
    services?: StoryExecutionServices) {
    return new StoryWorkflowManager(planId, await prepareStoryTreeExecution(options, directors, planId, runtime, review, services))
  }

  /** 只读诊断，关闭后仍可检查已保存的结果。 */
  inspect() { return this.execution.inspect() }

  /** 从故事进度定位场景并只读核查结算、排期、阅读稿和配置的世界回执。 */
  inspectEvidence() { return this.execution.inspectEvidence() }

  /** 可信调用方以稳定请求 ID 从已完成故事创建一份新规划。 */
  startNextRound(requestId: string, input: PlanInput, signal?: AbortSignal) {
    return this.#run(activeSignal => this.execution.startNextRound(requestId, input, activeSignal), signal)
  }

  /** 只读重读给定父故事的审阅与决定。 */
  inspectReview(storyId: string) { return this.execution.readReview(storyId) }

  /** 由可信应用提交用户看到的审阅版本和选择。 */
  decideReview(storyId: string, reviewId: string, choice: StoryReviewChoice) {
    return this.#run(signal => this.execution.decideReview(storyId, reviewId, reviewChoiceSchema.parse(choice), signal))
  }

  /** 显式结算到期的限时审阅。 */
  settleReview(storyId: string, reviewId: string) {
    return this.#run(signal => this.execution.decideReview(storyId, reviewId, undefined, signal))
  }

  /** 从原保存点推进，调用方取消或管理器关闭都会取消本次操作。 */
  advance(signal?: AbortSignal): ReturnType<StoryTreeExecution['advance']> {
    return this.#run(activeSignal => this.execution.advance(activeSignal), signal)
  }

  #run<T>(run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.#lifetime.signal.aborted) return Promise.reject(new Error('故事运行管理器已关闭'))
    if (this.#active) return Promise.reject(new Error('故事已有执行者'))
    const activeSignal = signal ? AbortSignal.any([signal, this.#lifetime.signal]) : this.#lifetime.signal
    const operation = Promise.resolve().then(() => run(activeSignal)).finally(() => { this.#active = undefined })
    this.#active = operation
    return operation
  }

  /** 停止推进并等待已受理的任务释放执行权与导演资源。 */
  close(): Promise<void> {
    if (this.#closing) return this.#closing
    const cancellation = new DOMException('故事运行管理器已关闭', 'AbortError')
    this.#closing = this.#active?.then(() => undefined, error => {
      if (error === cancellation || (error instanceof DOMException && error.name === 'AbortError') ||
        (error instanceof LlmError && error.code === 'ABORTED')) return
      throw error
    }) ?? Promise.resolve()
    this.#lifetime.abort(cancellation)
    return this.#closing
  }
}

/** 在同一执行权下按已保存的归属接续故事。 */
export const openStoryTreeExecution = StoryWorkflowManager.open
