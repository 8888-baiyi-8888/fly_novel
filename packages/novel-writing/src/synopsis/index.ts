import { runTextSubmission } from '../text-submission.js'
import type { NovelWorkspaceReader } from '../types.js'
import type { SubmitNovelSynopsis } from './types.js'

export type { SubmitNovelSynopsis } from './types.js'

/** 以指定书名生成简介，返回通过提交校验的正文。 */
export async function generateSynopsis(
  title: string,
  run: (title: string, submitSynopsis: SubmitNovelSynopsis) => Promise<void>,
): Promise<string> {
  const normalized = title.trim()
  if (!normalized) throw new Error('简介生成失败：书名不能为空')
  return runTextSubmission('简介', 'submit_synopsis', async submit => {
    try {
      await run(normalized, submit)
    } catch (error) {
      throw new Error(`简介生成失败：${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  })
}

/** 读取已保存的 synopsis.md，保留正文格式，零字节表示未填写，缺失或仅有空白字符时拒读。 */
export async function readSynopsis(workspace: Pick<NovelWorkspaceReader, 'readNovelFile'>): Promise<string> {
  const synopsis = await workspace.readNovelFile('synopsis.md')
  if (synopsis.length && !synopsis.trim()) throw new Error('简介读取失败：synopsis.md 内容为空')
  return synopsis
}
