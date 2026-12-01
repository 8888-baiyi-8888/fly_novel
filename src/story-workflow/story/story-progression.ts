import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { runDigest } from '../run/run-records.js'
import { z } from 'zod'
import type { StoryNoticeDecision, StoryProgress } from '../records/story-record-formats.js'
import { inspectStoryBranch, restoreStoryProgress } from './story-progress.js'
import { simulateStory, type StorySimulationInput } from './story-simulation.js'
import type { Agent } from '@fly-novel/agents'
import { parseStrictJson, reportSchema, storyAdvanceSchema, storyCompletionSchema, storyDecisionSchema, storyProgressVersion, taskSchema, type Simulation, type StoryNode, type StoryStep } from '../records/story-record-formats.js'
import { CollaborationStore } from '../records/story-store.js'
import { readArrangement, readChildChoice, readIfPresent, readOutcome, type StoryRoots } from './story-query.js'
import { parseStoryModelJson, requestStoryOutput } from './story-model-output.js'
import type { LlmAdapter } from '@fly-novel/llm'
import { createPlanRecord, planInputSchema, type PlanInput, type PlanRecord } from '../records/story-record-formats.js'
import { PlanStore } from '../records/story-store.js'

export interface DirectorScope { create(role: string): Promise<Agent>; dispose(): Promise<void> }

export type OpenDirectors = () => Promise<DirectorScope>

/** 可信应用提供模型和隔离目录，protectedRoots 必须包含全部需要隔离的业务根。 */
export interface StoryPlanningOptions {
  root: string
  protectedRoots: readonly string[]
  provider: string
  model: string
  adapter: LlmAdapter
}

/** 调用导演生成并保存初步计划；失败时不将模型回复当作已保存的业务结果。 */
export async function createStoryPlan(options: StoryPlanningOptions, openDirectors: OpenDirectors, input: PlanInput, signal?: AbortSignal): Promise<PlanRecord> {
  const data = planInputSchema.parse(input)
  if (!options.provider.trim() || !options.model.trim()) throw new Error('模型配置不能为空')
  signal?.throwIfAborted()
  const store = await PlanStore.open(options.root, options.protectedRoots)
  const framework = await openDirectors()
  let record: PlanRecord | undefined
  let failure: unknown
  try {
    signal?.throwIfAborted()
    const agent = await framework.create('director')
    const cancel = () => agent.cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      signal?.throwIfAborted()
      record = await requestStoryOutput({
        step: '初步规划', signal,
        prompt: `根据以下任务、已知事实和发展方向，规划本轮事件初步安排。计划不是已经发生的事实。只返回严格 JSON：有安排时为 {"kind":"planned","events":["事件描述"]}；没有可推进事件时为 {"kind":"no_events","reason":"原因"}。输入：${JSON.stringify(data)}`,
        choose: async prompt => (await agent.run({ prompt })).content,
        parse: output => createPlanRecord(data, parseStrictJson(output)),
      })
    } finally { signal?.removeEventListener('abort', cancel) }
  } catch (error) { failure = error }
  try { await framework.dispose() } catch (error) {
    if (failure !== undefined) throw new AggregateError([failure, error], '导演规划和清理失败')
    throw error
  }
  if (failure !== undefined) throw failure
  signal?.throwIfAborted()
  if (!record) throw new Error('导演没有返回规划')
  signal?.throwIfAborted()
  await store.save(record)
  return record
}

export interface StoryTreeOptions extends StoryRoots {
  provider: string
  model: string
  adapter: LlmAdapter
  /** 本次最多完成多少个直接演绎的子故事，默认 5。 */
  limit?: number
  /** 模拟器须等待提前汇报的决定。终止时结束演绎并返回已发生的模拟经过。 */
  simulate(input: StorySimulationInput, signal: AbortSignal): Promise<Simulation>
}

export interface ManagedStoryTree {
  rootStoryId: string
  recover: boolean
  output<T>(key: string, input: unknown, schema: z.ZodType<T>, generate: () => Promise<T>): Promise<T>
  /** 恢复已保存回报输入时供模型重读的上级裁决。 */
  readDecisions(node: StoryNode): Promise<StoryNoticeDecision[]>
  /** 当前中断批次中已保存的完成项。 */
  readonly completedSinceBatch: ReadonlySet<string>
}

/** 逐层推进故事，达到本次数量时保存暂停位置；传入批次继续已有暂停。 */
export async function advanceStoryTree(options: StoryTreeOptions, openDirectors: OpenDirectors, planId: string, signal: AbortSignal | undefined, resumeBatch: number | undefined, managed: ManagedStoryTree): Promise<void> {
  if (!options.provider.trim() || !options.model.trim()) throw new Error('模型配置不能为空')
  const limit = options.limit === undefined ? 5 : options.limit
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('本次演绎数量必须是正整数')
  signal?.throwIfAborted()
  const plans = await PlanStore.open(options.planRoot, [...options.protectedRoots, options.collaborationRoot])
  const store = await CollaborationStore.open(options.collaborationRoot, options.planRoot, options.protectedRoots)
  const plan = await plans.read(planId)
  if (plan.outcome.kind !== 'planned') throw new Error('规划没有事件')
  const planHash = runDigest(plan)
  type Result = Extract<StoryStep, { kind: 'result' }>
  type Assessment = Extract<StoryStep, { kind: 'assessment' }>['value']
  type Frame = StoryProgress['frames'][number]
  let frames: Frame[]
  const recovering = managed.recover === true
  const latest = recovering ? await store.latestStoryBatch(planId) : undefined
  if (recovering && latest !== undefined) {
    const pause = await store.readStoryProgress(planId, latest)
    if (pause.planHash !== planHash) throw new Error('中断批次与原规划不匹配')
    if (!await store.hasContinuedStoryProgress(planId, latest)) {
      throw new Error('最近的正常批次仍可按原入口继续')
    }
  }
  const batch = (resumeBatch ?? latest ?? 0) + 1
  async function openFrame(node: StoryNode): Promise<Frame> {
    const arrangement = await readArrangement(store, node)
    if (arrangement.decision?.kind !== 'split') throw new Error('父故事缺少已保存拆分')
    return { node, children: arrangement.children, index: 0, results: [], decisions: [],
      ...(arrangement.supplement ? { supplement: arrangement.supplement } : {}) }
  }
  if (resumeBatch === undefined) {
    const rootId = managed.rootStoryId
    const existing = recovering ? await readIfPresent(store.readRootStoryId(planId)) : undefined
    if (existing && existing !== rootId) throw new Error('恢复的根故事身份不匹配')
    if (!existing) await store.startSiblings(planId, rootId)
    const root: StoryNode = { formatVersion: 1, runId: planId, storyId: rootId, parentStoryId: null, description: plan.input.task, task: { background: JSON.stringify({ facts: plan.input.facts, directions: plan.input.directions }), goal: plan.input.task, constraints: [] } }
    const savedRoot = recovering ? await readIfPresent(store.readStoryNode(planId, rootId)) : undefined
    if (savedRoot && !isDeepStrictEqual(root, savedRoot)) throw new Error('恢复的根故事任务不匹配')
    if (!savedRoot) await store.saveStoryNode(root)
    const children = plan.outcome.events
    const split = recovering ? await readIfPresent(store.readStoryStep(planId, rootId, 'decision')) : undefined
    if (split && (split.kind !== 'decision' || split.value.kind !== 'split' || !isDeepStrictEqual(split.value.children, children))) throw new Error('根拆分与原规划不匹配')
    if (!split) await store.saveStoryStep({ formatVersion: 1, runId: planId, storyId: rootId, kind: 'decision', value: { kind: 'split', children } })
    if (recovering && await readIfPresent(store.readStoryStep(planId, rootId, 'result'))) throw new Error('根回报已存在，须先核查整轮证据')
    frames = [recovering ? await openFrame(root) : { node: root, children, index: 0, results: [], decisions: [] }]
  } else {
    if (await store.readRootStoryId(planId) !== managed.rootStoryId) throw new Error('恢复批次的根故事身份不匹配')
    frames = await restoreStoryProgress(store, plan, resumeBatch, signal)
  }
  let completedCount = 0
  const call = async (prompt: string, callSignal = signal): Promise<string> => {
    callSignal?.throwIfAborted()
    const scope = await openDirectors()
    let output: string | undefined
    let failure: unknown
    try {
      callSignal?.throwIfAborted()
      const agent = await scope.create('director')
      const cancel = () => agent.cancel()
      callSignal?.addEventListener('abort', cancel, { once: true })
      try { callSignal?.throwIfAborted(); output = (await agent.run({ prompt })).content }
      finally { callSignal?.removeEventListener('abort', cancel) }
    } catch (error) { failure = error }
    try { await scope.dispose() } catch (error) {
      if (failure !== undefined) throw new AggregateError([failure, error], '导演运行与清理失败')
      throw error
    }
    if (failure !== undefined) throw failure
    callSignal?.throwIfAborted()
    if (output === undefined || !output.trim()) throw new Error('导演没有返回结果')
    return output
  }
  function ask<T>(key: string, schema: z.ZodType<T>, prompt: string, json = true, correction?: string): Promise<T> {
    const stage = { advance: '父导演推进决定', assessment: '父导演评估', task: '子故事任务', split: '子导演演绎决定', report: '子导演回报', receipt: '上级接收回执' } as const
    const name = key.split('.')[0] as keyof typeof stage
    const generate = () => requestStoryOutput({
      step: stage[name], prompt, signal, choose: call,
      parse: output => schema.parse(json ? (parseStoryModelJson(output)) : output.trim()),
      correction: correction ?? (json ? '上一份输出未通过格式核查。按示例重新返回一个严格 JSON 值，使用指定的字段和值，不添加解释或额外字段。' : undefined),
    })
    return managed.output(key, prompt, schema, generate)
  }
  const finish = async (node: StoryNode, report: Result['value'], assessment?: Assessment, sceneIds?: string[]): Promise<Result> => {
    const parent = node.parentStoryId === null ? null : await store.readStoryNode(planId, node.parentStoryId)
    const receipt = parent === null ? '根故事回报已记录' : await ask(`receipt.${node.storyId}`, z.string().min(1), `你是直接上级导演，请接收下级故事回报并简述进展，不编造已发生的事实：${JSON.stringify({ parent, node, report, assessment })}`, false)
    const fields = { runId: planId, storyId: node.storyId, kind: 'result' as const, value: report, receipt }
    const value: Result = sceneIds?.length ? { ...fields, formatVersion: 2, sceneIds } : { ...fields, formatVersion: 1 }
    await store.saveStoryStep(value)
    const saved = await store.readStoryStep(planId, node.storyId, 'result')
    if (saved.kind !== 'result') throw new Error('故事结果类型不匹配')
    return saved
  }
  const closeFrame = async (frame: Frame, assessment: Assessment, saved = false) => {
    if (!saved) await store.saveStoryStep({ formatVersion: 1, runId: planId, storyId: frame.node.storyId, kind: 'assessment', value: assessment })
    const result = await finish(frame.node, assessment.report, assessment)
    frames.pop()
    frames.at(-1)?.results.push({ ...result, assessment })
  }
  const reportFormat = '{"summary":"结果","changes":["变化"],"unresolved":["未解决"],"evidence":"依据"}'
  while (frames.length) {
    signal?.throwIfAborted()
    if (JSON.stringify(await plans.read(planId)) !== JSON.stringify(plan)) throw new Error(`规划已变化，请核查运行 ${planId}`)
    const frame = frames[frames.length - 1]!
    const nextChild = frame.children[frame.index]
    const savedChoice = recovering && nextChild ? await readChildChoice(store, frame.node, nextChild) : undefined
    const savedAssessment = recovering ? await readIfPresent(store.readStoryStep(planId, frame.node.storyId, 'assessment')) : undefined
    if (!nextChild || (savedAssessment?.kind === 'assessment' && savedAssessment.value.status === 'terminated' && !savedChoice)) {
      if (savedAssessment?.kind === 'assessment') {
        for (const child of frame.children.slice(frame.index)) if (await store.hasStoryRecords(planId, child.id)) throw new Error('已终止父故事仍有未核对的子项记录')
        await closeFrame(frame, savedAssessment.value, true)
        if (!frames.length) return
        continue
      }
      const supplementRule = frame.supplement
        ? '已经安排过补充故事，禁止再补充。'
        : '仅在目标未达成且补充有意义时，可以返回 {"status":"supplement","reason":"尚未达成的原因","description":"一个补充故事"}。'
      const assessmentFormat = storyCompletionSchema.superRefine((value, ctx) => {
        if (frame.supplement && value.status === 'supplement') ctx.addIssue({ code: 'custom', message: '父故事最多补充一个子故事' })
      })
      const assessment = await ask(`assessment.${frame.node.storyId}.${frame.index}`, assessmentFormat, `你是本层父导演。依据下级已保存的回报、事件与已核对状态评估当前目标，保留实际经过。只返回严格 JSON，结束时返回 status（achieved、unmet 或 terminated）、reason 和 report（${reportFormat}）。unmet 时须另给 adjustment，说明根据实际结果怎样调整父故事。条件变化无法继续时用 terminated，并记录未解决事项。${supplementRule} 资料：${JSON.stringify({ story: frame.node, results: frame.results, decisions: frame.decisions, supplement: frame.supplement })}`,
        true, `上一份评估未通过核查。根据已确认的事实、目标证据和补充机会重新判断，仅返回规定格式。${supplementRule}`)
      if (assessment.status === 'supplement') {
        if (frame.supplement) throw new Error(`父故事最多补充一个子故事，请核查故事 ${frame.node.storyId}`)
        const supplement = { id: randomUUID(), description: assessment.description, reason: assessment.reason }
        await store.saveStoryStep({ formatVersion: 1, runId: planId, storyId: frame.node.storyId, kind: 'supplement', value: supplement })
        frame.supplement = supplement
        frame.children = [...frame.children, { id: supplement.id, description: supplement.description }]
        continue
      }
      await closeFrame(frame, assessment)
      if (!frames.length) return
      continue
    }
    const child = nextChild
    const savedNode = recovering ? await readIfPresent(store.readStoryNode(planId, child.id)) : undefined
    const savedSplit = savedNode ? await readIfPresent(store.readStoryStep(planId, child.id, 'decision')) : undefined
    if (recovering && (!savedChoice || savedChoice.decision === 'cancel') && savedNode) throw new Error('恢复的子故事缺少有效父决定')
    if (savedNode && (savedNode.parentStoryId !== frame.node.storyId || savedNode.description !== child.description)) throw new Error('恢复的子故事不匹配父安排')
    if (savedSplit?.kind === 'decision' && savedNode) {
      const completed = await readOutcome(store, savedNode, savedSplit.value)
      if (completed && savedChoice) {
        const inspection = await inspectStoryBranch(store, savedNode)
        if (inspection.point) throw new Error('已保存子回报的结算证据不完整')
        const evaluation = await readIfPresent(store.readStoryStep(planId, child.id, 'assessment'))
        frame.decisions.push({ description: child.description, decision: savedChoice.decision, reason: savedChoice.reason })
        frame.results.push(evaluation?.kind === 'assessment' ? { ...completed, assessment: evaluation.value } : completed)
        completedCount += inspection.confirmed.filter(item => item.counted && managed.completedSinceBatch.has(item.result.storyId)).length
        frame.index++
        continue
      }
      if (await readIfPresent(store.readStoryStep(planId, child.id, 'result'))) throw new Error('发现已有回报但无法核对结束位置')
    }
    if (completedCount === limit) {
      signal?.throwIfAborted()
      const formatVersion = storyProgressVersion(frames)
      await store.saveStoryProgress({ formatVersion, runId: planId, batch, planHash, frames })
      return
    }
    frame.index++
    if (recovering && savedChoice?.decision !== 'cancel') {
      if (!savedChoice && await store.hasStoryRecords(planId, child.id)) throw new Error('尚无父决定的子故事已出现业务写入')
      for (const later of frame.children.slice(frame.index)) if (await store.hasStoryRecords(planId, later.id)) throw new Error('待恢复子项之后已有推进记录')
      if (savedAssessment && !savedChoice) throw new Error('父评估与未推进子项冲突')
    }
    const context = { parent: frame.node, child, prior: frame.results, decisions: frame.decisions }
    const choice = savedChoice ? { decision: savedChoice.decision, reason: savedChoice.reason } :
      await ask(`advance.${child.id}`, storyAdvanceSchema, `你是父导演。根据上级故事与此前模拟结果判断当前子故事继续、调整或取消。只返回 JSON：{"decision":"continue 或 adjust 或 cancel","reason":"原因及调整方向"}。若条件变化导致整个父故事需要提前结束，返回 {"status":"terminated","reason":"终止原因","report":${reportFormat}}。${JSON.stringify(context)}`)
    if ('status' in choice) {
      await closeFrame(frame, choice)
      if (!frames.length) return
      continue
    }
    if (!savedChoice) await store.saveStoryChoice({ formatVersion: 1, runId: planId, parentStoryId: frame.node.storyId, childStoryId: child.id, description: child.description, ...choice })
    frame.decisions.push({ description: child.description, ...choice })
    if (choice.decision === 'cancel') continue
    const task = savedNode?.task ?? await ask(`task.${child.id}`, taskSchema, `你是父导演，制定当前子故事任务，不指定角色行动。只返回 JSON：{"background":"背景","goal":"目标","constraints":["约束"]}。${JSON.stringify({ ...context, choice })}`)
    const node: StoryNode = { formatVersion: 1, runId: planId, storyId: child.id, parentStoryId: frame.node.storyId, description: child.description, task }
    if (!savedNode) await store.saveStoryNode(node)
    if (savedSplit?.kind === 'decision' && savedSplit.value.kind === 'split') {
      frames.push(await openFrame(node))
      continue
    }
    const existingDirect = savedSplit?.kind === 'decision' && savedSplit.value.kind === 'direct' ? savedSplit.value : undefined
    const decision = existingDirect ??
      await ask(`split.${child.id}`, storyDecisionSchema, `你是子导演，判断当前故事能否直接进行模拟演绎。需要拆分时返回 JSON：{"kind":"split","children":["子故事描述"]}；适合直接演绎时返回 JSON：{"kind":"direct","preparation":"模拟处境"}。任务：${JSON.stringify(node)}`)
    if (decision.kind === 'split') {
      const children = decision.children.map(description => ({ id: randomUUID(), description }))
      await store.saveStoryStep({ formatVersion: 1, runId: planId, storyId: node.storyId, kind: 'decision', value: { kind: 'split', children } })
      frames.push({ node, children, index: 0, results: [], decisions: [] })
      continue
    }
    if (!existingDirect) await store.saveStoryStep({ formatVersion: 1, runId: planId, storyId: node.storyId, kind: 'decision', value: decision })
    const savedSimulation = recovering ? await readIfPresent(store.readStoryStep(planId, node.storyId, 'simulation')) : undefined
    const savedTermination = recovering ? await readIfPresent(store.readStoryStep(planId, node.storyId, 'assessment')) : undefined
    const recordedDecisions = savedSimulation?.kind === 'simulation' ? await managed.readDecisions(node) : []
    const { simulation, decisions, termination } = savedSimulation?.kind === 'simulation'
      ? { simulation: savedSimulation.value, decisions: recordedDecisions, termination: savedTermination?.kind === 'assessment'
        ? savedTermination.value : recordedDecisions.find(decision => decision.action === 'terminate') }
      : await simulateStory(node, frame.node, decision.preparation, { store, options, call, signal })
    signal?.throwIfAborted()
    const scenes = await store.readSettledScenes(planId, node.storyId)
    const sceneIds = scenes.map(scene => scene.sceneId)
    signal?.throwIfAborted()
    if (!savedSimulation) await store.saveStoryStep({ formatVersion: 1, runId: planId, storyId: node.storyId, kind: 'simulation', value: simulation })
    const report = savedTermination?.kind === 'assessment' ? savedTermination.value.report :
      await ask(`report.${node.storyId}`, reportSchema, `你是子导演，根据任务和已发生的经过形成最终回报，并考虑提前汇报后的决定。只有已核对状态代表实际写入。只返回 JSON：${reportFormat}。${JSON.stringify({ node, simulation, decisions, ...(scenes.length ? { scenes } : {}) })}`)
    if (termination) {
      const assessment: Assessment = { status: 'terminated', reason: termination.reason, report }
      if (!savedTermination) await store.saveStoryStep({ formatVersion: 1, runId: planId, storyId: node.storyId, kind: 'assessment', value: assessment })
      frame.results.push({ ...await finish(node, report, assessment, sceneIds), assessment })
    } else {
      frame.results.push(await finish(node, report, undefined, sceneIds))
      completedCount++
    }
  }
  throw new Error('故事运行未产生结果')
}
