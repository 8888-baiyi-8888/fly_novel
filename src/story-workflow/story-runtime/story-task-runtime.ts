import type { ToolDefinition } from '@fly-novel/tools'
import { openStory, type StoryRoots } from '../story-execution/story-query.js'
import { createStoryDecisionTool } from '../story-execution/tools/story-decision-tools.js'
import { withStoryDirector, type OpenDirectors } from './story-director-runtime.js'

export interface StoryDecisionTask {
  readonly runId: string
  readonly storyId: string
}

type OpenTaskDirectors = (scope: {
  readonly workingDirectory: string
  readonly tools: readonly ToolDefinition[]
}) => OpenDirectors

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
  await withStoryDirector(openDirectors({ workingDirectory: storyRoots.collaborationRoot, tools: [tool] }), signal,
    '故事任务运行与导演清理失败', agent => agent.run({ prompt }))
  const saved = await openStory(storyRoots, runId, storyId)
  signal?.throwIfAborted()
  if (saved.decision) return { status: 'completed' as const, decision: saved.decision }
  return { status: 'needs-verification' as const, runId, storyId, reason: 'decision-missing' as const }
}
