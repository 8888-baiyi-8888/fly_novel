import type { ToolDefinition } from '@fly-novel/tools'
import { planInputSchema, type PlanInput, type PlanRecord } from '../records/story-record-formats.js'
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

export interface StoryDecisionTask {
  readonly runId: string
  readonly storyId: string
}

type OpenTaskDirectors = (scope?: {
  readonly workingDirectory: string
  readonly tools: readonly ToolDefinition[]
}) => OpenDirectors

type DirectorTurn = Awaited<ReturnType<typeof runStoryToolTurn>>

function completionDetails(director: DirectorTurn) {
  return director.reason === 'max-steps' ? { director } : {}
}

/** 由导演通过工具提交初步规划，并返回已保存的规划。 */
export async function runStoryPlanning(roots: StoryRoots, input: PlanInput, openDirectors: OpenTaskDirectors, signal?: AbortSignal) {
  const data = planInputSchema.parse(input)
  const submit = bindStoryPlanSubmission({ root: roots.planRoot, protectedRoots: [...roots.protectedRoots, roots.collaborationRoot] }, data)
  let plan: PlanRecord | undefined
  const tool = createStoryPlanTool(async (proposal, toolSignal) => {
    plan = await submit(proposal, toolSignal)
    return plan
  })
  const prompt = '根据当前任务、已知事实和发展方向规划本轮事件。使用 submit_story_plan 提交初步事件，'
    + '没有可推进事件时提交原因。收到保存结果后结束本轮。\n' + JSON.stringify(data)
  signal?.throwIfAborted()
  const director = await withStoryDirector(openDirectors({ workingDirectory: roots.collaborationRoot, tools: [tool] }), signal,
    '故事规划与导演清理失败', agent => runStoryToolTurn(agent, prompt))
  return plan ? { status: 'completed' as const, plan, ...completionDetails(director) }
    : { status: 'needs-verification' as const, reason: 'plan-missing' as const, director }
}

/**
 * 推进一个已分派的子故事的演绎决定。调用方须持有故事树执行权。
 * 已有决定直接重读。正常返回但缺少决定时交回待核查，取消和运行失败通过拒绝传播。
 */
export async function runStoryDecision(roots: StoryRoots, task: StoryDecisionTask,
  openDirectors: OpenTaskDirectors, signal?: AbortSignal) {
  const { runId, storyId } = task
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  signal?.throwIfAborted()
  const { node, parent, decision } = await openStory(storyRoots, runId, storyId)
  signal?.throwIfAborted()
  if (!parent) throw new Error('演绎决定只能提交给已分派的子故事')
  if (decision) return { status: 'completed' as const, decision }

  const tool = createStoryDecisionTool(storyRoots, { runId, storyId })
  const prompt = '判断当前子故事是否需要拆分，或是否具备直接演绎的条件。'
    + '通过 submit_story_decision 提交决定，收到保存结果后结束本轮。\n'
    + JSON.stringify({ storyId, description: node.description, task: node.task })
  const director = await withStoryDirector(openDirectors({ workingDirectory: storyRoots.collaborationRoot, tools: [tool] }), signal,
    '故事任务运行与导演清理失败', agent => runStoryToolTurn(agent, prompt), 'child-director')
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
  simulate: StoryTreeOptions['simulate'], signal?: AbortSignal) {
  const { runId, storyId } = task
  const identity = { runId, storyId }
  const storyRoots = { ...roots, protectedRoots: [...roots.protectedRoots] }
  signal?.throwIfAborted()
  const { store, node, parent, decision } = await openStory(storyRoots, runId, storyId)
  signal?.throwIfAborted()
  if (!parent || decision?.kind !== 'direct') throw new Error('故事任务须归属已获准直接演绎的子故事')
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
  const director = await withStoryDirector(openDirectors({ workingDirectory: storyRoots.collaborationRoot, tools }), signal,
    '故事演绎任务与导演清理失败', agent => runStoryToolTurn(agent, prompt), 'child-director')
  const reported = await readResult()
  const simulation = await readIfPresent(store.readStoryStep(runId, storyId, 'simulation'))
  signal?.throwIfAborted()
  if (reported) return { status: 'completed' as const, result: reported, ...completionDetails(director) }
  return { status: 'needs-verification' as const, ...identity,
    reason: simulation ? 'report-missing' as const : 'simulation-missing' as const, director }
}

/** 根据已保存的子项回报评估父故事，调用方须持有故事树执行权。 */
export async function runStoryAssessment(roots: StoryRoots, task: StoryDecisionTask,
  openDirectors: OpenTaskDirectors, signal?: AbortSignal) {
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
  const prompt = '依据当前父故事目标、已保存的子项回报与已确认变化，通过 submit_story_assessment 提交评估。'
    + (previousSupplement ? '已安排过补充故事，请提交最终评估。' : '目标未达成且补充有意义时，可提交一项补充故事。')
    + '收到保存结果后结束本轮。\n'
    + JSON.stringify({ storyId, task: node.task, children: progress, supplement: previousSupplement?.value })
  signal?.throwIfAborted()
  const director = await withStoryDirector(openDirectors({ workingDirectory: storyRoots.collaborationRoot, tools: [tool] }), signal,
    '父故事评估与导演清理失败', agent => runStoryToolTurn(agent, prompt), 'parent-director')
  const [assessment, supplement] = await steps()
  signal?.throwIfAborted()
  if (assessment?.kind === 'assessment') return { status: 'completed' as const, assessment: assessment.value, ...completionDetails(director) }
  if (!previousSupplement && supplement?.kind === 'supplement') {
    return { status: 'supplemented' as const, supplement: supplement.value, ...completionDetails(director) }
  }
  return { status: 'needs-verification' as const, runId, storyId, reason: 'assessment-missing' as const, director }
}
