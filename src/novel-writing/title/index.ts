import type { SubmitNovelTitle } from './types.js'

export type { SubmitNovelTitle } from './types.js'

/** 运行一次题目任务，返回首个有效提交。空白提交可重试，任务结束后关闭提交入口。 */
export async function generateTitle(run: (submitTitle: SubmitNovelTitle) => Promise<void>): Promise<string> {
  let title: string | undefined
  let active = true
  let rejectedEmpty = false
  try {
    await run(value => {
      if (!active) throw new Error('本次书名任务已结束')
      if (title !== undefined) throw new Error('本次书名已提交')
      const normalized = value.trim()
      if (!normalized) {
        rejectedEmpty = true
        throw new Error('书名不能为空')
      }
      title = normalized
      return title
    })
  } finally {
    active = false
  }
  if (title === undefined) {
    throw new Error(rejectedEmpty ? '书名生成失败：提交的书名为空' : '书名生成失败：写作 Agent 未通过 submit_title 提交书名')
  }
  return title
}
