import type { Agent } from '@fly-novel/harness'

/** 将调用方的取消信号传给当前轮；实例由调用方释放。 */
export async function runAgentTurn(agent: Agent, prompt: string, signal?: AbortSignal): Promise<string> {
  const cancel = () => agent.cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    signal?.throwIfAborted()
    const { content } = await agent.run({ prompt })
    signal?.throwIfAborted()
    return content
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
