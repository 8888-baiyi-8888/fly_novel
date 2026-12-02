import { runSubmission } from '../text-submission.js'
import { assertChapterBodyFormat, chapterDraftVersion, normalizeChapterDraft } from './chapter-evaluation.js'
import type { ChapterDraft, ChapterEvaluation, EvaluatedChapterDraft, SubmitChapter } from './types.js'

/** 捕获一次合法的章节草稿提交，标题和正文均须有内容。 */
export function generateChapterDraft(run: (submitChapter: SubmitChapter) => Promise<void>): Promise<ChapterDraft> {
  return runSubmission('章节草稿', 'submit_chapter', run, draft => {
    assertChapterBodyFormat(draft.body)
    return normalizeChapterDraft(draft)
  })
}

/** 要求提交的最终版本已送评。同一任务内可以分别评估多个版本。 */
export async function generateEvaluatedChapterDraft(
  run: (submitChapter: SubmitChapter, recordEvaluation: (evaluation: ChapterEvaluation) => void) => Promise<void>,
): Promise<EvaluatedChapterDraft> {
  const evaluations = new Map<string, ChapterEvaluation>()
  let accepted: ChapterEvaluation | undefined
  const draft = await generateChapterDraft(submit => run(candidate => {
    const normalized = normalizeChapterDraft(candidate)
    if (!normalized) return submit(candidate)
    assertChapterBodyFormat(normalized.body)
    const evaluation = evaluations.get(chapterDraftVersion(normalized))
    if (!evaluation) throw new Error('当前稿件版本尚未评估，请先调用 evaluate_chapter')
    if (evaluation.issues.some(issue => issue.blocking)) throw new Error('稿件仍有阻碍阅读的连贯性问题，请修改后重新送评')
    const result = submit(normalized)
    accepted = evaluation
    return result
  }, evaluation => evaluations.set(evaluation.draftVersion, evaluation)))
  if (!accepted) throw new Error('章节草稿缺少对应版本的评估')
  return { ...draft, evaluation: accepted }
}
