import { runSubmission } from '../text-submission.js'
import type { ChapterDraft, SubmitChapter } from './types.js'

/** 捕获一次合法的章节草稿提交，标题和正文均须有内容。 */
export function generateChapterDraft(run: (submitChapter: SubmitChapter) => Promise<void>): Promise<ChapterDraft> {
  return runSubmission('章节草稿', 'submit_chapter', run, draft => {
    const title = draft.title.trim()
    const body = draft.body.trim()
    return title && body ? { title, body } : undefined
  })
}
