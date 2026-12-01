import { LlmError } from '@fly-novel/llm'
import { ZodError } from 'zod'
import { parseStrictJson } from '../records/story-record-formats.js'

export class StoryOutputError extends Error {}

/** 模型回复可带一层完整的 JSON 围栏，业务记录仍沿用严格 JSON。 */
export function parseStoryModelJson(output: string): unknown {
  const text = output.trim()
  const fenced = /^\x60\x60\x60(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60\x60\x60$/i.exec(text)
  return parseStrictJson(fenced?.[1] ?? text)
}

/** 标记模型调用失败的步骤。只有收到的内容未通过纯校验时才请求一次修正。 */
export async function requestStoryOutput<T>(input: {
  step: string
  prompt: string
  choose(prompt: string): Promise<string>
  parse(output: string): T
  correction?: string
  signal?: AbortSignal
}): Promise<T> {
  const { step, prompt, choose, parse, correction, signal } = input
  async function request(text: string) {
    signal?.throwIfAborted()
    try { return await choose(text) }
    catch (error) {
      if (signal?.aborted || !(error instanceof LlmError) || error.code === 'ABORTED') throw error
      const { status } = error.failure
      throw new LlmError(`[模型调用失败] ${step}（错误码 ${error.code}${status === undefined ? '' : `，HTTP ${status}`}）`,
        error.code, { ...error.failure, cause: error })
    }
  }
  const first = await request(prompt)
  signal?.throwIfAborted()
  try { return parse(first) }
  catch (error) {
    if (!correction) throw error
  }
  const revised = await request(`${prompt}\n${correction}`)
  signal?.throwIfAborted()
  try { return parse(revised) }
  catch (error) {
    const detail = error instanceof ZodError ? error.issues.map(issue => `${issue.path.join('.') || '正文'} ${issue.message}`).join('，')
      : error instanceof SyntaxError ? '无效 JSON' : error instanceof Error ? error.message : '输出无法校验'
    throw new StoryOutputError(`${step}修正后仍未通过核查（${detail}）`, { cause: error })
  }
}
