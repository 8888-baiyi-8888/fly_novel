import type { LlmAdapter } from '@fly-novel/llm'
import { createPlanRecord, parseStrictJson, planInputSchema, type PlanInput, type PlanRecord } from '../records/story-record-formats.js'
import { PlanStore } from '../records/story-store.js'
import { withStoryDirector, type OpenDirectors } from '../story-runtime/story-director-runtime.js'
import { requestStoryOutput } from '../story-runtime/story-model-output.js'

/** 可信应用提供模型和隔离目录，protectedRoots 必须包含全部需要隔离的业务根。 */
export interface StoryPlanningOptions {
  root: string
  protectedRoots: readonly string[]
  provider: string
  model: string
  adapter: LlmAdapter
}

/** 绑定一次规划任务，保存导演通过工具提交的安排。 */
export function bindStoryPlanSubmission(options: Pick<StoryPlanningOptions, 'root' | 'protectedRoots'>, input: PlanInput, planId?: string) {
  const data = planInputSchema.parse(input)
  const { root } = options
  const protectedRoots = [...options.protectedRoots]
  let submission: Promise<PlanRecord> | undefined
  return async (proposal: unknown, signal: AbortSignal) => {
    signal.throwIfAborted()
    if (submission) throw new Error('本次规划已经提交，请核查原结果')
    const record = createPlanRecord(data, proposal, planId)
    const store = await PlanStore.open(root, protectedRoots)
    signal.throwIfAborted()
    if (submission) throw new Error('本次规划已经提交，请核查原结果')
    submission = store.save(record).then(() => store.read(record.id))
    return submission
  }
}

/** 调用导演生成并保存初步计划；失败时不将模型回复当作已保存的业务结果。 */
export async function createStoryPlan(options: StoryPlanningOptions, openDirectors: OpenDirectors, input: PlanInput, signal?: AbortSignal): Promise<PlanRecord> {
  const data = planInputSchema.parse(input)
  if (!options.provider.trim() || !options.model.trim()) throw new Error('模型配置不能为空')
  signal?.throwIfAborted()
  const store = await PlanStore.open(options.root, options.protectedRoots)
  const record = await withStoryDirector(openDirectors, signal, '导演规划和清理失败', agent =>
    requestStoryOutput({
      step: '初步规划', signal,
      prompt: `根据以下任务、已知事实和发展方向，规划本轮事件初步安排。计划不是已经发生的事实。只返回严格 JSON：有安排时为 {"kind":"planned","events":["事件描述"]}；没有可推进事件时为 {"kind":"no_events","reason":"原因"}。输入：${JSON.stringify(data)}`,
      choose: async prompt => (await agent.run({ prompt })).content,
      parse: output => createPlanRecord(data, parseStrictJson(output)),
    }))
  await store.save(record)
  return record
}
