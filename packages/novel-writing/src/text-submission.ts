/** 返回一次任务的首个非空提交。无效提交可重试，任务退出后关闭提交入口。 */
export function runTextSubmission(
  label: string,
  toolName: string,
  run: (submit: (value: string) => string) => Promise<void>,
): Promise<string> {
  return runSubmission(label, toolName, run, value => value.trim() || undefined)
}

export async function runSubmission<T>(
  label: string,
  toolName: string,
  run: (submit: (value: T) => T) => Promise<void>,
  normalize: (value: T) => T | undefined,
): Promise<T> {
  let submitted: T | undefined
  let active = true
  let rejectedEmpty = false
  try {
    await run(value => {
      if (!active) throw new Error(`本次${label}任务已结束`)
      if (submitted !== undefined) throw new Error(`本次${label}已提交`)
      const normalized = normalize(value)
      if (normalized === undefined) {
        rejectedEmpty = true
        throw new Error(`${label}不能为空`)
      }
      submitted = normalized
      return submitted
    })
  } finally {
    active = false
  }
  if (submitted === undefined) {
    throw new Error(rejectedEmpty
      ? `${label}生成失败：提交的${label}为空`
      : `${label}生成失败：写作 Agent 未通过 ${toolName} 提交${label}`)
  }
  return submitted
}
