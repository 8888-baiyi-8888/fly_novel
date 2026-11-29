import { bootstrapAgents, jsonlSessionPersistencePlugin, sceneDirectorAgentPreset } from '@fly-novel/agents'
import type { LlmAdapter } from '@fly-novel/llm'
import { validateAgentMaxSteps } from './loop-options.js'

export interface SceneDirectorConfig {
  readonly provider: string
  readonly model: string
  readonly adapter: LlmAdapter
  readonly maxSteps?: number
  readonly sessionRoot: string
}

/** 绑定模型和 Session 目录，返回每次启动并释放一个场景导演实例的函数。 */
export function bindSceneDirector(config: SceneDirectorConfig) {
  const binding = { ...config }
  validateAgentMaxSteps(binding.maxSteps)
  if ([binding.provider, binding.model].some(value => !value || value.trim() !== value)) throw new Error('场景导演模型路由必须非空且无首尾空白')
  return (sessionId: string, prompt: string, signal?: AbortSignal) =>
    runSceneDirector(binding, sessionId, prompt, signal)
}

async function runSceneDirector(config: SceneDirectorConfig, sessionId: string, prompt: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const framework = await bootstrapAgents()
  const backend = framework.context.plugin(jsonlSessionPersistencePlugin, { root: config.sessionRoot })
  const failures: unknown[] = []
  try {
    await backend
    signal?.throwIfAborted()
    const director = await framework.manager.create({ id: sessionId, presetId: sceneDirectorAgentPreset.id, pluginConfigs: {
      'agent-loop-runtime': { provider: config.provider, model: config.model, maxSteps: config.maxSteps, sessionId },
      llm: { adapters: [{ providers: [config.provider], adapter: config.adapter }] },
    } })
    const cancel = () => director.cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      signal?.throwIfAborted()
      await director.run({ prompt })
      signal?.throwIfAborted()
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  } catch (error) {
    failures.push(error)
  }
  try { await framework.manager.disposeAll() } catch (error) { failures.push(error) }
  try { await backend.dispose() } catch (error) { failures.push(error) }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, '场景导演运行及资源清理失败')
}
