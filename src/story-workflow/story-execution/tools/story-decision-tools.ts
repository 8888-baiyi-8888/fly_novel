import { defineTool, type ParameterSchemaSpec, type ValueSchemaSpec } from '@fly-novel/tools'
import { submitStoryAssessment, submitStoryDecision, submitStoryReport } from '../story-decisions.js'
import { bindStoryPlanSubmission } from '../story-planning.js'

const text = { type: 'string', required: true } as const
const texts = { type: 'array', items: { type: 'string' }, required: true } as const
const reportFields = { summary: text, changes: texts, unresolved: texts, evidence: text } as const
const report = { type: 'object', properties: reportFields, additionalProperties: false, required: true } as const

function variant(key: string, value: string, properties: ParameterSchemaSpec): ValueSchemaSpec {
  return {
    type: 'object', additionalProperties: false,
    properties: { ...properties, [key]: { type: 'string', const: value, required: true } as const },
  } as const
}

function submissionTool(name: string, description: string, input: ValueSchemaSpec & { required: true },
  submit: (input: unknown, signal: AbortSignal) => Promise<unknown>) {
  const tool = defineTool({
    name, description,
    parameters: { proposal: input },
    output: { schema: { type: 'string' }, render: (_args, result) => [{ type: 'text', text: result }] },
    async execute(args, { signal }) {
      if (Object.keys(args).length !== 1) throw new Error('工具只接受 proposal 参数')
      return JSON.stringify(await submit(args.proposal, signal))
    },
  })
  return { ...tool, parameters: { ...tool.parameters, additionalProperties: false } }
}

export function createStoryPlanTool(...scope: Parameters<typeof bindStoryPlanSubmission>) {
  return submissionTool('submit_story_plan', '为当前规划任务提交初步事件，或说明没有可推进事件的原因。', {
    required: true,
    oneOf: [variant('kind', 'planned', { events: texts }), variant('kind', 'no_events', { reason: text })],
  }, bindStoryPlanSubmission(...scope))
}

export function createStoryDecisionTool(roots: Parameters<typeof submitStoryDecision>[0], target: Parameters<typeof submitStoryDecision>[1]) {
  const identity = { ...target }
  return submissionTool('submit_story_decision', '决定当前子故事是继续拆分，还是已有足够条件直接演绎。', {
    required: true,
    oneOf: [variant('kind', 'split', { children: texts }), variant('kind', 'direct', { preparation: text })],
  }, (proposal, signal) => submitStoryDecision(roots, identity, proposal, signal))
}

export function createStoryReportTool(roots: Parameters<typeof submitStoryReport>[0], target: Parameters<typeof submitStoryReport>[1],
  receive: Parameters<typeof submitStoryReport>[3]) {
  const identity = { ...target }
  return submissionTool('submit_story_report', '根据当前子故事已结算的场景提交回报，由系统关联场景并取得直属上级回执。',
    report, (proposal, signal) => submitStoryReport(roots, identity, proposal, receive, signal))
}

export function createStoryAssessmentTool(roots: Parameters<typeof submitStoryAssessment>[0], target: Parameters<typeof submitStoryAssessment>[1]) {
  const identity = { ...target }
  return submissionTool('submit_story_assessment', '根据已处理的子故事回报评估当前父故事，或提出一项补充故事。', {
    required: true,
    oneOf: [
      variant('status', 'achieved', { reason: text, report }),
      variant('status', 'unmet', { reason: text, report, adjustment: text }),
      variant('status', 'terminated', { reason: text, report }),
      variant('status', 'supplement', { reason: text, description: text }),
    ],
  }, (proposal, signal) => submitStoryAssessment(roots, identity, proposal, signal))
}
