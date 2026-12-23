import { chapterEvaluatorPreset } from '@fly-novel/agents'
import type { Agent } from '@fly-novel/harness'
import { defineTool } from '@fly-novel/tools'
import { assertChapterBodyFormat, normalizeChapterDraft, parseChapterEvaluation } from '../../novel-writing/chapter/index.js'
import type { ChapterEvaluation, ChapterMaterial } from '../../novel-writing/chapter/index.js'

/** 绑定写作 Agent 和本章素材，将模型送审的确切版本交给专用子 Agent。 */
export function createEvaluateChapterTool(writer: Agent, material: ChapterMaterial, record: (report: ChapterEvaluation) => void) {
  const sources = {
    stories: material.stories,
    previousChapters: material.previousChapters.map(({ entry, body }) => ({ title: entry.title, body })),
  }
  return defineTool({
    name: 'evaluate_chapter',
    description: '将当前稿件交给评估 Agent，返回稿件版本和问题行号。修改标题或正文后请重新送评。',
    parameters: {
      title: { type: 'string', required: true, description: '当前稿件标题。' },
      body: { type: 'string', required: true, description: '当前稿件正文。' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute({ title, body }, { agent, signal }) {
      if (agent?.id !== writer.info.identity.id) throw new Error('章节评估需要当前写作 Agent 身份')
      signal.throwIfAborted()
      const draft = normalizeChapterDraft({ title, body })
      if (!draft) throw new Error('送评标题和正文均须有内容')
      assertChapterBodyFormat(draft.body)
      const run = await writer.context.subagents.start('spawn', {
        parent: writer, presetId: chapterEvaluatorPreset.id, signal,
        prompt: JSON.stringify({ draft, sources }),
      })
      let report: ChapterEvaluation
      try {
        const result = await run.result
        signal.throwIfAborted()
        if (result.stopReason === 'aborted') throw new Error('章节评估已取消')
        if (result.stopReason !== 'completed') throw new Error(`章节评估失败${result.errorCode ? `（${result.errorCode}）` : ''}`)
        report = parseChapterEvaluation(draft, result.output)
      } catch (error) {
        try { await run.dispose() }
        catch (disposal) { throw new AggregateError([error, disposal], '章节评估与资源释放均失败') }
        throw error
      }
      await run.dispose()
      signal.throwIfAborted()
      record(report)
      return JSON.stringify(report)
    },
  })
}
