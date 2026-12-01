import type { Agent } from '@fly-novel/agents'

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
