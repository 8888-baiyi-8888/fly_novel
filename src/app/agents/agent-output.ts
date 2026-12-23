import type { Agent } from '@fly-novel/harness'

export type AgentOutputListener = (agentName: string, output: string) => void

/** 展示失败独立于业务执行。 */
export function publishAgentOutput(write: AgentOutputListener | undefined, name: string, output: string) {
  const text = output.trim()
  if (!write || !text) return
  try { write(name, text) }
  catch { process.emitWarning('Agent 正文输出失败') }
}

/** 随 Agent 生命周期监听自己的会话，只交付助手消息的正文。 */
export function observeAgentOutput(agent: Agent, name: string, write?: AgentOutputListener) {
  if (!write) return
  const session = agent.context.sessions.list()[0]
  if (!session) throw new Error('监听 Agent 输出需要已装配的会话')
  agent.context.effect(() => agent.context.on('session/event', (source, event) => {
    if (source !== session || event.type !== 'assistant/message') return
    const text = event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
    publishAgentOutput(write, name, text)
  }))
}
