import { createHash, randomUUID } from 'node:crypto'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@fly-novel/harness'
import { LocalFileSystem } from '@fly-novel/fs-local'
import { z } from 'zod'
import { loadConfiguredAdapter } from '../call-llm.js'
import { openWorldInitializationWorkflow } from '../world-initialization-entry.js'
import { observeWorldInitializationProgress } from '../world-initialization-progress.js'
import { initializationOwners, initializationRoots, initializationWorld } from '../world-initialization-layout.js'
import { inspectInitialWorkspaceResume } from '../world-initialization-resume.js'
import { withFileDiscussionAdapter } from '../../world-init/discussion/file-adapter.js'
import { candidateSchema, discussionSchema, type DiscussionTarget } from '../../world-init/discussion/service.js'
import { confirmationSchema, reviewSchema } from '../../world-init/impact/review.js'
import { mainSessionPersistenceId } from '../../world-init/recovery/main-session-id.js'
import { judgmentSchema } from '../../world-init/recovery/task-store.js'
import { readCatalog } from '../../world-init/workspace/catalog/format.js'
import type { ManagedWorld, OperationState } from './types.js'
import { isMissing, requireDirectory, type ManagedWorldStorage } from './world-storage.js'

const initialSession = 'initial'
const discussionSession = 'overview-discussion'
const now = () => new Date().toISOString()
const empty = async () => { throw new Error('此工作区只装配总览候选和已登记资料的文件读取') }
const uuid = z.uuid()
const version = z.string().min(1).max(200)
export const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('generate') }),
  z.object({ action: z.literal('confirm-draft'), version, confirm: z.literal(true) }),
  z.object({ action: z.literal('discuss'), prompt: z.string().trim().min(1).max(12000) }),
  z.object({ action: z.literal('check') }),
  z.object({ action: z.literal('publish'), id: uuid, version, confirm: z.literal(true),
    acknowledged: z.array(z.object({ reportId: uuid, scope: z.string().min(1) }).strict()) }),
  z.object({ action: z.literal('prepare-delivery') }),
  z.object({ action: z.literal('complete-delivery'), id: uuid, version, confirm: z.literal(true),
    deferred: z.array(uuid), acknowledged: z.array(z.string().min(1)) }),
])
type Action = z.infer<typeof actionSchema>
type Entry = { value: ManagedWorld; directory: string }

async function open(entry: Entry) {
  const world = { ...initializationWorld(entry.directory, entry.value.id), portableTaskBinding: true as const }
  const roots = initializationRoots(entry.directory)
  const sessionRoot = join(entry.directory, 'sessions')
  const context = new Context()
  const backend = await context.plugin(LocalFileSystem, { cwd: entry.directory })
  try {
    if (!(context.fs instanceof LocalFileSystem)) throw new Error('初始化需要本机文件后端')
    const adapter = withFileDiscussionAdapter({ read: empty, validate: empty, validateStored: empty, assertNoLegacyCandidate: empty }, world, context.fs)
    const opened = await openWorldInitializationWorkflow({ worlds: [world], worldId: world.worldId, roots,
      sessionRoots: [sessionRoot], fs: context.fs, adapter, publisher: {}, singleWriterProcess: true })
    return { ...opened, world, roots, sessionRoot, adapter, close: async () => { await opened.close(); await backend.dispose() } }
  } catch (error) {
    await backend.dispose()
    throw error
  }
}

type Workspace = Awaited<ReturnType<typeof open>>

function artifactVersion(artifacts: readonly { target: unknown; version: string }[]): string {
  return createHash('sha256').update(JSON.stringify(artifacts.map(({ target, version }) => [target, version]))).digest('hex')
}

async function withWorkspace<T>(entry: Entry, run: (workspace: Workspace) => Promise<T>): Promise<T> {
  const workspace = await open(entry)
  try { return await run(workspace) } finally { await workspace.close() }
}

async function draft(workspace: Workspace) {
  const { world, adapter } = workspace
  const plans = (await readdir(world.mainAgent.writableRoot)).filter(name => /^world-plan-[\da-f-]+\.md$/.test(name))
  if (!plans.length) return undefined
  if (plans.length !== 1) throw new Error('找到多份世界总览，请在工作区核查后再确认')
  const overview: DiscussionTarget = { kind: 'file', ownerAgentId: 'main', path: `main/${plans[0]}` }
  const { records } = await readCatalog(world)
  const targets: DiscussionTarget[] = [overview, ...records.filter(record => record.path !== overview.path)
    .map(record => ({ kind: 'file' as const, ownerAgentId: record.ownerAgentId, path: record.path }))]
  const artifacts = await Promise.all(targets.map(async target => ({ target, ...await adapter.read(target) })))
  const version = artifactVersion(artifacts)
  return { overview, artifacts, version }
}

async function records(workspace: Workspace, taskId: string) {
  const snapshot = await workspace.workflow.discover()
  if (snapshot.issues.length || snapshot.scopes.some(scope => scope.status !== 'complete')) throw new InitializationConflict('初始化记录发现不完整，请核查工作区。')
  const entries = (kind: string) => snapshot.entries.filter(entry => entry.kind === kind).map(entry => entry.record)
  const latest = entries('judgment').map(entry => judgmentSchema.parse(entry))
    .filter(item => item.taskId === taskId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  const first = await draft(workspace)
  const current = latest && first && artifactVersion(latest.artifacts) === first.version &&
    (await workspace.workflow.readFirstVersion(taskId, latest.id)).artifacts.every(item => item.status === 'current') ? latest : undefined
  const discussions = entries('discussion').map(entry => discussionSchema.parse(entry)).filter(item => item.sessionId === discussionSession)
  if (discussions.length > 1) throw new Error('初始化讨论记录不唯一')
  const discussion = discussions[0]
  const candidates = entries('candidate').map(entry => candidateSchema.parse(entry)).filter(item => item.discussionId === discussion?.id)
  if (candidates.some(item => item.status === 'publishing')) throw new InitializationConflict('发布结果待核查，已暂停继续写入。')
  const active = candidates.filter(item => item.status === 'active')
  if (active.length > 1) throw new Error('存在多项活动候选，请先核查')
  const candidate = active[0]
  const reviewed = candidate && entries('review').map(entry => reviewSchema.parse(entry))
    .filter(item => item.discussionId === discussion?.id && item.reports.some(({ report }) => report.candidateId === candidate.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  const confirmationEntry = reviewed && snapshot.entries.find(entry => entry.kind === 'confirmation' && entry.name === `${reviewed.id}.json`)
  const confirmation = confirmationEntry?.version && { value: confirmationSchema.parse(confirmationEntry.record), version: confirmationEntry.version }
  return { taskExists: entries('task').length > 0, current, first, discussion, candidate, reviewed, confirmation }
}

async function pendingDelivery(workspace: Workspace, entry: Entry, storage: ManagedWorldStorage, judgmentId?: string) {
  if (!judgmentId) return undefined
  const deliveries = await storage.deliveries(entry.value.id, entry.directory)
  const folder = join(workspace.roots.delivery, 'reviews')
  await requireDirectory(folder)
  const reviews = []
  for (const name of await readdir(folder)) {
    if (!name.endsWith('.json') || !uuid.safeParse(name.slice(0, -5)).success) throw new Error('交付审阅目录存在未知记录')
    const id = name.slice(0, -5)
    if (deliveries.some(delivery => delivery.reviewId === id)) continue
    const review = await workspace.workflow.readDeliveryReview(id)
    if (review.value.taskId === entry.value.id && review.value.judgmentId === judgmentId) reviews.push(review)
  }
  return reviews.sort((a, b) => b.value.createdAt.localeCompare(a.value.createdAt))[0]
}

function publicDraft(value: Awaited<ReturnType<typeof draft>>) {
  return value && { version: value.version, artifacts: value.artifacts.map(({ target, content }) => ({
    title: target.kind === 'file' ? target.path : target.kind, content,
  })) }
}

async function sessionExists(workspace: Workspace, sessionId: string, mode: 'initialization' | 'discussion') {
  const id = mainSessionPersistenceId(workspace.world.worldId, 'main', sessionId, mode)
  try {
    const info = await lstat(join(workspace.sessionRoot, `s-${Buffer.from(id).toString('base64url')}`))
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Session 目录无效')
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

async function runAgent(agent: Agent, prompt: string, signal: AbortSignal, progress: (text: string) => void) {
  let stop: (() => void) | undefined
  const cancel = () => agent.cancel()
  try {
    stop = observeWorldInitializationProgress(agent, progress)
    signal.addEventListener('abort', cancel, { once: true })
    signal.throwIfAborted()
    const result = await agent.run({ prompt })
    signal.throwIfAborted()
    progress(result.content)
  } finally {
    signal.removeEventListener('abort', cancel)
    stop?.()
    await agent.dispose()
  }
}

export class WebWorldInitialization {
  private readonly operations = new Map<string, { state: OperationState; controller: AbortController; settled: Promise<void> }>()
  private readonly reads = new Map<string, Promise<Awaited<ReturnType<WebWorldInitialization['snapshot']>>>>()
  private closing = false

  constructor(readonly storage: ManagedWorldStorage, private readonly timeouts: { generate: number; discuss: number }) {}

  async state(entry: Entry) {
    const { id } = entry.value
    const operation = this.operations.get(id)?.state
    if (operation?.status === 'running') return { world: entry.value, operation: { ...operation, messages: [...operation.messages] } }
    const pending = this.reads.get(id)
    if (pending) return pending
    if (this.closing) throw new Error('初始化工作台正在关闭')
    const reading = this.snapshot(entry, operation).finally(() => this.reads.delete(id))
    this.reads.set(id, reading)
    return reading
  }

  private snapshot(entry: Entry, operation?: OperationState) {
    return withWorkspace(entry, async workspace => {
      const state = await records(workspace, entry.value.id)
      const review = state.reviewed && state.discussion && await workspace.workflow.readReview(entry.value.id, state.discussion.id, state.reviewed.id)
      const delivery = await pendingDelivery(workspace, entry, this.storage, state.current?.id)
      return {
        world: entry.value, operation, draft: publicDraft(state.first), confirmed: Boolean(state.current),
        candidate: state.candidate && { id: state.candidate.id, summary: state.candidate.summary, content: state.candidate.content },
        review: review && { id: review.id, version: review.version, changes: review.changes,
          scopes: review.reports.flatMap(({ report }) => report.scopes.map(({ name, status, reason }) => ({ reportId: report.id, name, status, reason }))) },
        delivery: delivery && { id: delivery.value.id, version: delivery.version, artifacts: delivery.value.artifacts.map(({ target, content }) => {
          if (typeof target !== 'object' || target === null) throw new Error('交付目标无效')
          const title = 'path' in target && typeof target.path === 'string' ? target.path : '交付资料'
          return { title, content }
        }),
          deferred: delivery.value.deferred.map(({ id, summary }) => ({ id, summary })), uncovered: delivery.value.uncovered },
      }
    })
  }

  start(entry: Entry, action: Action): boolean {
    if (this.closing || this.operations.get(entry.value.id)?.state.status === 'running') return false
    const controller = new AbortController()
    const state: OperationState = { status: 'running', action: action.action, messages: [] }
    const progress = (message: string) => {
      if (message.trim()) state.messages.push(message.slice(0, 6000))
      if (state.messages.length > 30) state.messages.shift()
    }
    const timeout = action.action === 'generate' || action.action === 'discuss' ? this.timeouts[action.action] : undefined
    const timer = timeout === undefined ? undefined : setTimeout(() => {
      progress('达到运行时限，正在取消。已保存资料会保留。')
      controller.abort()
    }, timeout)
    const outstanding = this.reads.get(entry.value.id)
    const settled = Promise.allSettled(outstanding ? [outstanding] : [])
      .then(() => withWorkspace(entry, workspace => this.perform(workspace, entry, action, controller.signal, progress)))
      .then(() => { state.status = 'completed' }, error => {
        state.status = controller.signal.aborted ? 'cancelled' : 'failed'
        console.error('Web 世界初始化操作结束', action.action,
          timeout === undefined ? error : error instanceof Error ? error.name : 'UnknownError')
        progress(state.status === 'cancelled' ? '已取消。已保存成果可在刷新后核查。' :
          error instanceof ActionError || error instanceof InitializationConflict ? error.message : '操作失败，请在服务终端核查原因及已保存记录。')
      }).finally(() => clearTimeout(timer))
    this.operations.set(entry.value.id, { state, controller, settled })
    return true
  }

  cancel(id: string): boolean {
    const operation = this.operations.get(id)
    if (operation?.state.status !== 'running' || !['generate', 'discuss', 'check'].includes(operation.state.action)) return false
    operation.controller.abort()
    return true
  }

  running(id: string): boolean {
    return this.operations.get(id)?.state.status === 'running'
  }

  get busy(): boolean { return [...this.operations.values()].some(operation => operation.state.status === 'running') }

  async close(): Promise<void> {
    this.closing = true
    for (const id of this.operations.keys()) this.cancel(id)
    await Promise.allSettled([...this.operations.values()].map(operation => operation.settled))
    await Promise.allSettled([...this.reads.values()])
  }

  private async perform(workspace: Workspace, entry: Entry, action: Action, signal: AbortSignal, progress: (text: string) => void) {
    const { workflow, sessionRoot } = workspace
    const { id: taskId, name, idea, createdAt } = entry.value
    const state = await records(workspace, taskId)
    signal.throwIfAborted()
    if (action.action === 'generate') {
      if (state.first) throw new ActionError('已有待确认的总览，请先审阅。')
      if (!state.taskExists) await workflow.createTask({ id: taskId, sessionIds: [initialSession, discussionSession], createdAt })
      progress('正在装配主 Agent 和专用 Agent。')
      const resuming = await sessionExists(workspace, initialSession, 'initialization')
      const prior = resuming ? await inspectInitialWorkspaceResume(entry.directory) : undefined
      const model = await loadConfiguredAdapter('deepseek').catch(() => {
        throw new ActionError('DeepSeek 模型配置或凭据无法读取，请检查本机模型配置。')
      })
      const enabled = (owner: typeof initializationOwners[number]) => !prior || prior.enabled.has(owner)
      const child = (agentId: typeof initializationOwners[number]) => ({ ...model, agentId, sessionRoot, sessionId: agentId, sessionMode: 'create' as const, maxSteps: 30 })
      signal.throwIfAborted()
      const agent = await workflow.startAgentForTask({
        taskId, session: { sessionRoot, sessionId: initialSession, sessionMode: resuming ? 'resume' : 'create' },
        ...(enabled('characters') ? { characterCreator: { ...child('characters'), initializeCharacters: prior?.initializeCharacters ?? true, defaultCharacterCount: 1 } } : {}),
        options: { mainMaxSteps: 80, catalog: {},
          ...(enabled('basics') ? { worldBasics: child('basics') } : {}), ...(enabled('map') ? { mapAgent: child('map') } : {}),
          ...(enabled('organization') ? { organizationAgent: child('organization') } : {}), ...(enabled('history') ? { historyAgent: child('history') } : {}),
          ...(enabled('situation') ? { initialSituationAgent: child('situation') } : {}), ...(enabled('development') ? { worldDevelopmentAgent: child('development') } : {}),
          ...(enabled('specific') ? { worldSpecificAgent: child('specific') } : {}) },
      })
      await runAgent(agent, `世界名称：${name}\n用户构想：${idea}\n\n${resuming ? '继续原任务，先核查已保存资料，保留成果并避免重复创建。' : '按上述构想生成第一版。'}请按需委派可用的专用 Agent，阅读实际成果，调用 save_first_world_plan 保存待审总览。报告未完成和未覆盖内容。`, signal, progress)
      if (!await draft(workspace)) throw new ActionError('本轮未保存第一版总览，可以继续生成。')
      return
    }
    if (action.action === 'confirm-draft') {
      const first = state.first
      if (!first || first.version !== action.version) throw new ActionError('第一版资料已变化，请重新阅读后确认。')
      if (!state.current) await workflow.confirmFirstVersion({ id: randomUUID(), taskId, createdAt: now(), actor: 'user',
        scope: '用户已核对总览及已登记成果；目录之外的资料未扫描', artifacts: first.artifacts.map(({ target, version }) => ({ target, version })) })
      return
    }
    if (!state.current) throw new ActionError('请先人工确认当前第一版资料。')
    const { discussion, candidate, reviewed } = state
    if (action.action === 'discuss') {
      if (candidate) throw new ActionError('请先处理当前候选。')
      const first = state.first
      if (!first) throw new ActionError('找不到当前总览。')
      const active = discussion ?? await workflow.createDiscussion({ taskId, judgmentId: state.current.id, sessionId: discussionSession, target: first.overview })
      const resuming = await sessionExists(workspace, discussionSession, 'discussion')
      signal.throwIfAborted()
      const agent = await workflow.startAgentForTask({ taskId, judgmentId: state.current.id, discussionId: active.id,
        session: { sessionRoot, sessionId: discussionSession, sessionMode: resuming ? 'resume' : 'create' }, options: { mainMaxSteps: 40 } })
      await runAgent(agent, `用户的局部修改请求：${action.prompt}\n请先读取当前总览，通过 discussion_prepare 保存修改后的完整候选，保留无关内容，不直接改写已发布资料。`, signal, progress)
      if (!(await records(workspace, taskId)).candidate) throw new ActionError('本轮未保存待审候选，可修改请求后继续讨论。')
      return
    }
    if (action.action === 'check' || action.action === 'publish') {
      if (!discussion || !candidate) throw new ActionError('没有可审阅的活动候选。')
      if (action.action === 'check') {
        const { report } = await workflow.checkImpact(taskId, discussion.id, candidate.id, signal)
        signal.throwIfAborted()
        if (report.status !== 'completed') throw new ActionError('影响检查未完整结束，请重新核查。')
        await workflow.createReview(taskId, discussion.id, [report.id], { findings: [], dependencies: [] })
      } else {
        if (reviewed?.id !== action.id) throw new ActionError('候选审阅已变化，请重新阅读。')
        const previous = state.confirmation
        if (previous && (previous.value.reviewVersion !== action.version || previous.value.discussionId !== discussion.id ||
          previous.value.selectedCandidateIds.length !== 1 || previous.value.selectedCandidateIds[0] !== candidate.id ||
          JSON.stringify(previous.value.acknowledgedUncovered.map(item => JSON.stringify([item.reportId, item.scope])).sort()) !==
            JSON.stringify(action.acknowledged.map(item => JSON.stringify([item.reportId, item.scope])).sort()))) {
          throw new ActionError('请求与已保存的发布确认不一致，请重新检查影响。')
        }
        const confirmed = previous || await workflow.confirmReview(taskId, discussion.id, action.id, { reviewVersion: action.version, confirmContinue: true,
          selectedCandidateIds: [candidate.id], selections: [], acknowledgedUncovered: action.acknowledged })
        const batch = await workflow.submit(taskId, discussion.id, action.id, confirmed.version)
        if (batch.state !== 'completed') throw new ActionError('受控发布未完成，请核查保存的发布记录。')
      }
      return
    }
    if (action.action === 'prepare-delivery') {
      const first = state.first
      if (!first) throw new ActionError('找不到当前交付资料。')
      await workflow.prepareDelivery({ id: randomUUID(), taskId, judgmentId: state.current.id, createdAt: now(),
        targets: first.artifacts.map(item => item.target), reportIds: [], notes: ['当前资料来自用户审阅的总览及已登记成果'] })
      return
    }
    const pending = await pendingDelivery(workspace, entry, this.storage, state.current.id)
    if (pending?.value.id !== action.id) throw new ActionError('找不到当前交付审阅，或该审阅已经完成。')
    await workflow.completeDelivery({ id: randomUUID(), taskId, reviewId: action.id, reviewVersion: action.version,
      createdAt: now(), confirm: true, deferredCandidateIds: action.deferred, acknowledgedUncovered: action.acknowledged })
  }
}

class ActionError extends Error {}
export class InitializationConflict extends Error {}
