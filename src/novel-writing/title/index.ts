import { runTextSubmission } from '../text-submission.js'
import type { SubmitNovelTitle } from './types.js'

export type { SubmitNovelTitle } from './types.js'

/** 运行一次题目任务，返回首个有效提交。空白提交可重试，任务结束后关闭提交入口。 */
export function generateTitle(run: (submitTitle: SubmitNovelTitle) => Promise<void>): Promise<string> {
  return runTextSubmission('书名', 'submit_title', run)
}
