import { bootstrapAgents, jsonlSessionPersistencePlugin, sceneDirectorAgentPreset } from '@fly-novel/agents'
import type { LlmAdapter } from '@fly-novel/llm'
import { bindSceneCharacters, type SceneCharacterScope, type SceneRuntimeOptions, type SceneRuntimeTask } from '../../story-workflow/index.js'
import { createSceneCharacterTool } from '../../tools/index.js'
import { bindSceneCharacter, type SceneCharacterModel } from './character.js'
import { validateAgentMaxSteps } from './loop-options.js'

export interface SceneDirectorConfig {
  readonly provider: string
  readonly model: string
  readonly adapter: LlmAdapter
  readonly maxSteps?: number
  readonly sessionRoot: string
  /** 可信应用提供本场角色授权；角色模型在场景启动时确定。 */
  readonly characters?: (scene: Readonly<SceneRuntimeTask>) => Promise<(SceneCharacterScope & { model: SceneCharacterModel }) | undefined>
}

/** 绑定模型和 Session 目录，返回每次启动并释放一个场景导演实例的函数。 */
export function bindSceneDirector(config: SceneDirectorConfig, roots: Parameters<typeof bindSceneCharacters>[0]): SceneRuntimeOptions['runDirector'] {
  const binding = { ...config }
  validateAgentMaxSteps(binding.maxSteps)
  if ([binding.provider, binding.model].some(value => !value || value.trim() !== value)) throw new Error('场景导演模型路由必须非空且无首尾空白')
  return (sessionId, prompt, signal, scene) =>
    runSceneDirector(binding, roots, scene, sessionId, prompt, signal)
}

async function runSceneDirector(config: SceneDirectorConfig, roots: Parameters<typeof bindSceneCharacters>[0], scene: SceneRuntimeTask,
  sessionId: string, prompt: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const framework = await bootstrapAgents()
  const backend = framework.context.plugin(jsonlSessionPersistencePlugin, { root: config.sessionRoot })
  const failures: unknown[] = []
  try {
    await backend
    signal?.throwIfAborted()
    const director = await framework.manager.create({ id: sessionId, presetId: sceneDirectorAgentPreset.id, pluginConfigs: {
      'agent-loop-runtime': { provider: config.provider, model: config.model, maxSteps: config.maxSteps, sessionId,
        workingDirectory: roots.collaborationRoot },
      llm: { adapters: [{ providers: [config.provider], adapter: config.adapter }] },
    } })
    const characters = await config.characters?.(scene)
    if (characters?.candidates.length) {
      signal?.throwIfAborted()
      const interaction = await bindSceneCharacters(roots, scene, sessionId, characters,
        bindSceneCharacter(framework, characters.model), async () => config.characters?.(scene))
      director.context.tools.register(createSceneCharacterTool(interaction))
      prompt += `\n当前场景可互动的角色：${JSON.stringify(interaction.candidates)}`
    }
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
