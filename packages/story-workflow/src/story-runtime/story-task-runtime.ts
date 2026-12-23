import type { ToolDefinition } from '@fly-novel/tools'
import { isDeepStrictEqual } from 'node:util'
import type { ToolCallBlock } from '@fly-novel/llm'
import { parseStrictJson, planInputSchema, reportSchema, storyCompletionSchema, type PlanInput, type PlanRecord } from '../records/story-record-formats.js'
import { PlanStore } from '../records/story-store.js'
import { storyReceiptPrompt } from '../story-execution/story-decisions.js'
import { bindStoryPlanSubmission } from '../story-execution/story-planning.js'
import { openStory, readChildProgress, readIfPresent, readOutcome, type StoryRoots } from '../story-execution/story-query.js'
import { saveStorySimulation } from '../story-execution/story-simulation.js'
import { createRunStoryScenesTool } from '../story-execution/tools/run-story-scenes.js'
import { createStoryAssessmentTool, createStoryDecisionTool, createStoryPlanTool, createStoryReportTool } from '../story-execution/tools/story-decision-tools.js'
import type { StoryTreeOptions } from '../story-execution/story-progression.js'
import { z } from 'zod'
import { requestStoryOutput } from './story-model-output.js'
import { runStoryToolTurn, withStoryDirector, type OpenDirectors } from './story-director-runtime.js'
import { bindStoryTaskSession, recoverStoryToolCalls, StoryToolRecoveryBlocked, withStoryTaskSession, type BoundStorySession, type ReadStoryToolEvidence,
  type StoryDirectorSession, type StorySessionStorage } from './story-task-session.js'

export interface StoryDecisionTask {
  readonly runId: string
  readonly storyId: string
}

type TaskToolScope = {
  readonly workingDirectory: string
  readonly tools: readonly ToolDefinition[]
}
type OpenTaskDirectors = (scope?: TaskToolScope, session?: StoryDirectorSession) => OpenDirectors

type ToolTurn = Awaited<ReturnType<typeof runStoryToolTurn>>
type DirectorTurn = Omit<ToolTurn, 'reason'> & { reason: ToolTurn['reason'] | 'recovery-blocked'; reference?: string }

function completionDetails(director: DirectorTurn) {
  return director.reason === 'max-steps' ? { director } : {}
}

async function runTaskTurn(openDirectors: OpenTaskDirectors, scope: TaskToolScope, prompt: string, cleanup: string,
  role: string, signal: AbortSignal | undefined, bound: BoundStorySession | undefined, evidence: ReadStoryToolEvidence): Promise<DirectorTurn> {
  if (!bound) return withStoryDirector(openDirectors(scope), signal, cleanup, agent => runStoryToolTurn(agent, prompt), role)
  return withStoryTaskSession(bound, signal, (session, history, markOpened) =>
    withStoryDirector(openDirectors(scope, session), signal, cleanup, async agent => {
      await markOpened()
      if (history) {
        try {
          const recovered = await recoverStoryToolCalls(agent, bound, history, scope.workingDirectory, evidence, signal ?? new AbortController().signal)
          if (recovered.length) prompt += '\n以下是按原调用核对并恢复的结果，请据此继续未完成的业务步骤。\n' + JSON.stringify(recovered)
        } catch (error) {
          if (error instanceof StoryToolRecoveryBlocked) return { reason: 'recovery-blocked', reference: error.reference }
          throw error
        }
      }
      return runStoryToolTurn(agent, prompt)
    }, role))
}

function callArguments(call: ToolCallBlock) {
  try { return z.record(z.string(), z.unknown()).parse(parseStrictJson(call.arguments)) }
  catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError || (error instanceof Error && error.message === 'JSON 含重复键或无效结构')) return undefined
    throw error
  }
}

function proposalArguments(call: ToolCallBlock) {
  const args = callArguments(call)
  return args && Object.keys(args).length === 1 ? args.proposal : undefined
}

/** 由导演通过工具提交初步规划，并返回已保存的规划。 */
export async function runStoryPlanning(roots: StoryRoots, input: PlanInput, openDirectors: OpenTaskDirectors, signal?: AbortSignal,
  persistence?: { readonly storage: StorySessionStorage; readonly taskId: string }) {
  const data = planInputSchema.parse(input)
  const protectedRoots = [...roots.protectedRoots, roots.collaborationRoot]
  const bound = persistence && await bindStoryTaskSession(roots, persistence.storage, persistence.taskId, 'planning', data, true, signal)
  const planId = bound?.binding.planId
  const store = planId && await PlanStore.open(roots.planRoot, protectedRoots)
  const existing = planId && store ? await readIfPresent(store.read(planId)) : undefined
  signal?.throwIfAborted()
  if (existing) {
    if (!isDeepStrictEqual(existing.input, data)) throw new Error(`已保存规划与当前任务不一致：${existing.id}`)
    return { status: 'completed' as const, plan: existing }
  }
  const submit = bindStoryPlanSubmission({ root: roots.planRoot, protectedRoots }, data, planId)
  let plan: PlanRecord | undefined
  const tool = createStoryPlanTool(async (proposal, toolSignal) => {
    plan = await submit(proposal, toolSignal)
    return plan
  })
  const prompt = '根据当前任务、已知事实和发展方向规划本轮事件。使用 submit_story_plan 提交初步事件，'
    + '没有可推进事件时提交原因。收到保存结果后结束本轮。\n' + JSON.stringify(data)
  signal?.throwIfAborted()
  // 已提交的规划在打开导演会话前由预留 ID 重读。
  const director = await runTaskTurn(openDirectors, { workingDirectory: roots.collaborationRoot, tools: [tool] }, prompt,
    '故事规划与导演清理失败', 'director', signal, bound, async () => undefined)
  return plan ? { status: 'completed' as const, plan, ...completionDetails(director) }
    : { status: 'needs-verification' as const, reason: 'plan-missing' as const, director }
}

/**
 * 推进一个已分派的子故事的演绎决定。调用方须持有故事树执行权。
 * 已有决定直接重读。正常返回但缺少决定时交回待核查，取消和运行失败通过拒绝传播。
 */
export async function runStoryDecision(roots: StoryRoots, task: StoryDecisionTask,
  openDirectors: OpenTaskDirectors, signal?: AbortSignal, storage?: StorySessionStorage) {
  const { runId, storyId } = task
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  signal?.throwIfAborted()
  const { node, parent, decision } = await openStory(storyRoots, runId, storyId)
  signal?.throwIfAborted()
  if (!parent) throw new Error('演绎决定只能提交给已分派的子故事')
  const bound = await bindStoryTaskSession(storyRoots, storage, runId, `decision.${storyId}`, { node, parent }, false, signal)
  if (decision) return { status: 'completed' as const, decision }

  const tool = createStoryDecisionTool(storyRoots, { runId, storyId })
  const prompt = '判断当前子故事是否需要拆分，或是否具备直接演绎的条件。'
    + '通过 submit_story_decision 提交决定，收到保存结果后结束本轮。\n'
    + JSON.stringify({ storyId, description: node.description, task: node.task })
  const director = await runTaskTurn(openDirectors, { workingDirectory: storyRoots.collaborationRoot, tools: [tool] }, prompt,
    '故事任务运行与导演清理失败', 'child-director', signal, bound, async () => undefined)
  const saved = await openStory(storyRoots, runId, storyId)
  signal?.throwIfAborted()
  if (saved.decision) return { status: 'completed' as const, decision: saved.decision, ...completionDetails(director) }
  return { status: 'needs-verification' as const, runId, storyId, reason: 'decision-missing' as const, director }
}

/**
 * 演绎已获准直接执行的子故事，并在同一导演轮接收回报。
 * 调用方须持有故事树执行权。再次调用时重用已保存的模拟输入或完整回报。
 */
export async function runDirectStory(roots: StoryRoots, task: StoryDecisionTask, openDirectors: OpenTaskDirectors,
  simulate: StoryTreeOptions['simulate'], signal?: AbortSignal, storage?: StorySessionStorage) {
  const { runId, storyId } = task
  const identity = { runId, storyId }
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  signal?.throwIfAborted()
  const { store, node, parent, decision } = await openStory(storyRoots, runId, storyId)
  signal?.throwIfAborted()
  if (!parent || decision?.kind !== 'direct') throw new Error('故事任务须归属已获准直接演绎的子故事')
  const bound = await bindStoryTaskSession(storyRoots, storage, runId, `direct.${storyId}`, { node, parent, decision }, false, signal)
  const readResult = async () => {
    const result = await readOutcome(store, node, decision)
    if (result && result.formatVersion !== 2) throw new Error('现有子故事回报缺少已结算场景引用')
    return result
  }
  const result = await readResult()
  signal?.throwIfAborted()
  if (result) return { status: 'completed' as const, result }
  const saved = await readIfPresent(store.readStoryStep(runId, storyId, 'simulation'))
  const assessment = await readIfPresent(store.readStoryStep(runId, storyId, 'assessment'))
  const isolated = openDirectors()
  const runDirector = (prompt: string, activeSignal: AbortSignal, role: 'parent-director' | 'child-director') =>
    withStoryDirector(isolated, activeSignal, '故事导演运行与清理失败',
      async agent => (await agent.run({ prompt })).content, role)
  const tools = [
    createRunStoryScenesTool(toolSignal => saveStorySimulation(node, parent, decision.preparation, {
      store, options: { simulate }, signal: toolSignal, call: runDirector,
    })),
    createStoryReportTool(storyRoots, identity, (child, upper, report, receiptSignal) => requestStoryOutput({
      step: '上级接收回执', prompt: storyReceiptPrompt(child, upper, report), signal: receiptSignal,
      choose: prompt => runDirector(prompt, receiptSignal, 'parent-director'),
      parse: output => z.string().trim().min(1).parse(output),
    })),
  ]
  const prompt = '演绎当前子故事。使用 run_story_scenes 获取已核对的结算，再依据实际结果提交 submit_story_report。'
    + '若已有保存的演绎输入，可直接依据它提交回报。若已有终止评估，按其中的回报提交。回报成功后结束本轮。\n'
    + JSON.stringify({ storyId, description: node.description, task: node.task, decision,
      simulation: saved?.value, assessment: assessment?.value })
  const director = await runTaskTurn(openDirectors, { workingDirectory: storyRoots.collaborationRoot, tools }, prompt,
    '故事演绎任务与导演清理失败', 'child-director', signal, bound, async call => {
      if (call.name === 'run_story_scenes') {
        const args = callArguments(call)
        if (!args || Object.keys(args).length) return
        const simulation = await readIfPresent(store.readStoryStep(runId, storyId, 'simulation'))
        if (simulation?.kind === 'simulation' && (await store.readSettledScenes(runId, storyId)).length) {
          return JSON.stringify(simulation.value)
        }
        if ((await store.listSceneSetups(runId, storyId)).length) return { resume: true }
      } else if (call.name === 'submit_story_report') {
        const proposal = reportSchema.safeParse(proposalArguments(call))
        const result = await readResult()
        if (proposal.success && result && isDeepStrictEqual(result.value, proposal.data)) return JSON.stringify(result)
      }
    })
  const reported = await readResult()
  const simulation = await readIfPresent(store.readStoryStep(runId, storyId, 'simulation'))
  signal?.throwIfAborted()
  if (reported) return { status: 'completed' as const, result: reported, ...completionDetails(director) }
  return { status: 'needs-verification' as const, ...identity,
    reason: simulation ? 'report-missing' as const : 'simulation-missing' as const, director }
}

/** 根据已保存的子项回报评估父故事，调用方须持有故事树执行权。 */
export async function runStoryAssessment(roots: StoryRoots, task: StoryDecisionTask,
  openDirectors: OpenTaskDirectors, signal?: AbortSignal, storage?: StorySessionStorage) {
  const { runId, storyId } = task
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  signal?.throwIfAborted()
  const { store, node, decision, children } = await openStory(storyRoots, runId, storyId)
  if (decision?.kind !== 'split') throw new Error('故事评估须归属已有拆分安排的父故事')
  const steps = () => Promise.all([
    readIfPresent(store.readStoryStep(runId, storyId, 'assessment')),
    readIfPresent(store.readStoryStep(runId, storyId, 'supplement')),
  ])
  const [saved, previousSupplement] = await steps()
  await readOutcome(store, node, decision)
  signal?.throwIfAborted()
  if (saved?.kind === 'assessment') return { status: 'completed' as const, assessment: saved.value }
  const progress = await Promise.all(children.map(child => readChildProgress(store, node, child)))
  if (progress.some(child => child.status !== 'completed' && child.status !== 'cancelled')) {
    throw new Error('评估要求父故事的子项均已完成或取消')
  }
  const tool = createStoryAssessmentTool(storyRoots, { runId, storyId })
  const bound = await bindStoryTaskSession(storyRoots, storage, runId,
    `assessment.${storyId}.${previousSupplement?.kind === 'supplement' ? previousSupplement.value.id : 'initial'}`,
    { node, decision, progress, supplement: previousSupplement?.value }, false, signal)
  const prompt = '依据当前父故事目标、已保存的子项回报与已确认变化，通过 submit_story_assessment 提交评估。'
    + (previousSupplement ? '已安排过补充故事，请提交最终评估。' : '目标未达成且补充有意义时，可提交一项补充故事。')
    + '收到保存结果后结束本轮。\n'
    + JSON.stringify({ storyId, task: node.task, children: progress, supplement: previousSupplement?.value })
  signal?.throwIfAborted()
  const director = await runTaskTurn(openDirectors, { workingDirectory: storyRoots.collaborationRoot, tools: [tool] }, prompt,
    '父故事评估与导演清理失败', 'parent-director', signal, bound, async call => {
      const parsed = storyCompletionSchema.safeParse(proposalArguments(call))
      if (!parsed.success) return
      const [assessment, supplement] = await steps()
      const value = parsed.data
      if (value.status === 'supplement' && supplement?.kind === 'supplement' &&
          supplement.value.description === value.description && supplement.value.reason === value.reason) return JSON.stringify(supplement)
      if (assessment?.kind === 'assessment' && isDeepStrictEqual(assessment.value, value)) return JSON.stringify(assessment)
    })
  const [assessment, supplement] = await steps()
  signal?.throwIfAborted()
  if (assessment?.kind === 'assessment') return { status: 'completed' as const, assessment: assessment.value, ...completionDetails(director) }
  if (!previousSupplement && supplement?.kind === 'supplement') {
    return { status: 'supplemented' as const, supplement: supplement.value, ...completionDetails(director) }
  }
  return { status: 'needs-verification' as const, runId, storyId, reason: 'assessment-missing' as const, director }
}
