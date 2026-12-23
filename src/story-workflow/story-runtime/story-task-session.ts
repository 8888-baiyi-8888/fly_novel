import { randomUUID } from 'node:crypto'
import type { Agent } from '@fly-novel/harness'
import type { ToolCallBlock } from '@fly-novel/llm'
import { z } from 'zod'
import { PlanStore } from '../records/story-store.js'
import { openStoryRunRecords, runDigest, storyRunDigestSchema } from '../run/run-records.js'
import { currentRunOwner, readRunOwner, runOwnerSchema } from '../run/run-owner.js'
import { incompleteToolCalls, type StorySessionHistory } from '../run/tool-call-history.js'
import type { StoryRoots } from '../story-execution/story-query.js'

export interface StoryDirectorSession {
  readonly root: string
  readonly id: string
  readonly resume: boolean
}

export interface StorySessionStorage {
  readonly root: string
  read(id: string): Promise<StorySessionHistory | undefined>
}

const bindingSchema = z.object({
  id: z.string().regex(/^story-director-[0-9a-f-]{36}$/),
  scope: storyRunDigestSchema,
  planId: z.string().uuid().optional(),
}).strict()
const attemptSchema = z.object({ digest: storyRunDigestSchema }).strict()
const resultSchema = attemptSchema.extend({ text: z.string() }).strict()
const markerSchema = z.literal(true)

/** 在可信记录中保存会话归属。规划绑定另行预留计划记录身份。 */
export async function bindStoryTaskSession(roots: StoryRoots, storage: StorySessionStorage | undefined, runId: string, key: string,
  scope: unknown, planning = false, signal?: AbortSignal) {
  if (storage) await PlanStore.open(storage.root, [roots.planRoot, roots.collaborationRoot, ...roots.protectedRoots])
  const records = await openStoryRunRecords(roots.collaborationRoot, [roots.planRoot, ...roots.protectedRoots, ...(storage ? [storage.root] : [])])
  const name = `story-session.${key}`
  signal?.throwIfAborted()
  const existing = await records.read(runId, name, bindingSchema)
  if (!storage) {
    if (existing) throw new Error('已绑定的故事任务须使用原会话目录继续')
    return undefined
  }
  const digest = runDigest([storage.root, roots.planRoot, roots.collaborationRoot, roots.protectedRoots, scope])
  const binding = existing ??
    await records.publish(runId, name, bindingSchema, { id: `story-director-${randomUUID()}`, scope: digest,
      ...(planning ? { planId: randomUUID() } : {}) })
  if (!binding) throw new Error('故事导演会话已被另一调用方领取')
  if (binding.scope !== digest || planning !== Boolean(binding.planId)) throw new Error(`故事导演会话与当前任务或权限不匹配：${binding.id}`)
  signal?.throwIfAborted()
  return { binding, records, runId, name, storage }
}

export type BoundStorySession = NonNullable<Awaited<ReturnType<typeof bindStoryTaskSession>>>
export type ReadStoryToolEvidence = (call: ToolCallBlock) => Promise<string | { resume: true } | undefined>

export class StoryToolRecoveryBlocked extends Error {
  constructor(readonly reference: string, tool: string) {
    super(`工具 ${tool} 的原调用结果待核查：${reference}`)
  }
}

export class StoryDirectorSessionCleanupError extends AggregateError {}

function cleanupUnknown(error: unknown): boolean {
  return error instanceof StoryDirectorSessionCleanupError ||
    (error instanceof AggregateError && error.errors.some(cleanupUnknown))
}

/** 跨进程独占持有该会话，直到导演和后端全部关闭。 */
export async function withStoryTaskSession<T>(task: BoundStorySession, signal: AbortSignal | undefined,
  run: (session: StoryDirectorSession, history: StorySessionHistory | undefined, markOpened: () => Promise<true>) => Promise<T>): Promise<T> {
  const { runId, records, name, binding, storage } = task
  let key: string
  for (let attempt = 1; ; attempt++) {
    key = `${name}.attempt.${attempt}`
    const owner = await records.read(runId, key, runOwnerSchema)
    if (owner) {
      if (await records.read(runId, `${key}.release`, markerSchema) || readRunOwner(owner) === 'exited') continue
      throw new Error(`故事导演会话已有执行者或退出状态待核查：${binding.id}`)
    }
    signal?.throwIfAborted()
    if (!await records.publish(runId, key, runOwnerSchema, currentRunOwner())) throw new Error('故事导演会话已有执行者')
    break
  }
  let failure: { error: unknown } | undefined
  try {
    const history = await storage.read(binding.id)
    const opened = `${name}.opened`
    if (!history && await records.read(runId, opened, markerSchema)) throw new Error(`已打开的故事导演会话缺失：${binding.id}`)
    const session = { root: storage.root, id: binding.id, resume: history !== undefined }
    return await run(session, history, () => records.save(runId, opened, markerSchema, true))
  } catch (error) {
    failure = { error }
    throw error
  } finally {
    if (!cleanupUnknown(failure?.error)) {
      try { await records.save(runId, `${key}.release`, markerSchema, true) }
      catch (error) {
        if (failure) throw new AggregateError([failure.error, error], '故事会话运行和释放记录均失败')
        throw error
      }
    }
  }
}

/** 对照原调用和业务记录恢复。分派前独占登记，回放只使用当前仍获准的工具。 */
export async function recoverStoryToolCalls(agent: Agent, task: BoundStorySession, history: StorySessionHistory, workingDirectory: string,
  readEvidence: ReadStoryToolEvidence, signal: AbortSignal) {
  const { records, runId, binding } = task
  const recovered = []
  for (const { call, turn, step, started } of incompleteToolCalls(history)) {
    signal.throwIfAborted()
    const reference = `${binding.id}:${turn}:${step}:${call.id}`
    const key = `story-tool-recovery.${runDigest(reference)}`
    const digest = runDigest(call)
    if (!agent.context.tools.get(call.name)) throw new StoryToolRecoveryBlocked(reference, call.name)
    const attempt = await records.read(runId, `${key}.start`, attemptSchema)
    let result = await records.read(runId, `${key}.result`, resultSchema)
    if ((attempt && attempt.digest !== digest) || (result && result.digest !== digest)) {
      throw new StoryToolRecoveryBlocked(reference, call.name)
    }
    if (!result) {
      const evidence = await readEvidence(call)
      let value: string
      if (typeof evidence === 'string') {
        value = evidence
      } else {
        // 已有场景设置时，场景管理器负责取得执行权并接续原任务。
        if (!evidence && (started || attempt)) throw new StoryToolRecoveryBlocked(reference, call.name)
        signal.throwIfAborted()
        if (!attempt && !await records.publish(runId, `${key}.start`, attemptSchema, { digest })) {
          throw new StoryToolRecoveryBlocked(reference, call.name)
        }
        const { results } = await agent.context.tools.execute({ calls: [call], workingDirectory, signal })
        const output = results[0]?.result
        signal.throwIfAborted()
        if (output?.isError !== false) throw new StoryToolRecoveryBlocked(reference, call.name)
        value = z.string().parse(output.value)
      }
      result = await records.save(runId, `${key}.result`, resultSchema, { digest, text: value })
    }
    recovered.push({ turn, step, callId: call.id, tool: call.name, text: result.text })
  }
  return recovered
}
