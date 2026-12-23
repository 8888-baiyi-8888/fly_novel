import type { Agent } from '@fly-novel/harness'
import { LlmError } from '@fly-novel/llm'

export interface DirectorScope { create(role: string): Promise<Agent>; dispose(): Promise<void> }

export type OpenDirectors = () => Promise<DirectorScope>

/** 在一次导演调用中传递取消，并等待作用域释放后再返回结果。 */
export async function withStoryDirector<T>(
  openDirectors: OpenDirectors, signal: AbortSignal | undefined, cleanupMessage: string,
  run: (agent: Agent) => Promise<T>, role = 'director',
): Promise<T> {
  signal?.throwIfAborted()
  const scope = await openDirectors()
  let outcome: { ok: true; value: T } | { ok: false; error: unknown }
  try {
    signal?.throwIfAborted()
    const agent = await scope.create(role)
    const cancel = () => agent.cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      signal?.throwIfAborted()
      outcome = { ok: true, value: await run(agent) }
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  } catch (error) {
    outcome = { ok: false, error }
  }
  try {
    await scope.dispose()
  } catch (error) {
    if (!outcome.ok) throw new AggregateError([outcome.error, error], cleanupMessage)
    throw error
  }
  if (!outcome.ok) throw outcome.error
  signal?.throwIfAborted()
  return outcome.value
}

export async function runStoryDirector(openDirectors: OpenDirectors, prompt: string, signal?: AbortSignal): Promise<string> {
  const output = await withStoryDirector(openDirectors, signal, '导演运行与清理失败',
    async agent => (await agent.run({ prompt })).content)
  if (!output?.trim()) throw new Error('导演没有返回结果')
  return output
}

/** 在释放导演前取得本轮退出原因和最后一条工具失败。业务完成由调用方核对。 */
export async function runStoryToolTurn(agent: Agent, prompt: string) {
  const [session] = agent.context.sessions.list()
  if (!session) throw new Error('故事导演未装配会话')
  const afterIndex = session.read().at(-1)?.seq ?? -1
  let reason: 'returned' | 'max-steps' = 'returned'
  try { await agent.run({ prompt }) }
  catch (error) {
    const end = session.read({ afterIndex }).at(-1)
    if (!(error instanceof LlmError) || error.code !== 'MAX_STEPS' ||
        end?.type !== 'turn/end' || end.data.reason.kind !== 'max-steps') throw error
    reason = 'max-steps'
  }
  const events = session.read({ afterIndex })
  const failed = events.filter(event => event.type === 'tool/result').filter(event => event.data.error).at(-1)
  if (!failed?.data.error) return { reason }
  const { step, message, error } = failed.data
  const { callId } = message.source
  const call = events.filter(event => event.type === 'tool/call')
    .find(event => event.data.step === step && event.data.callId === callId)
  return { reason, toolFailure: { callId, step, code: error.code, tool: call?.data.name } }
}
