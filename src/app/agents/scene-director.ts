import { bootstrapAgents, jsonlSessionPersistencePlugin, sceneDirectorAgentPreset } from '@fly-novel/agents'
import type { LlmAdapter } from '@fly-novel/llm'
import { createMapDelegationTool } from '@fly-novel/map'
import { createPersistentAgentCreator, createPersistentAgentRouter, type PersistentAgentCreatorConfig } from '@fly-novel/subagent-persistent-in-process'
import { bindSceneCharacters, type SceneCharacterScope, type SceneRuntimeOptions, type SceneRuntimeTask } from '../../story-workflow/index.js'
import {
  createCharacterCreatorDelegationTool, createHistoryDelegationTool, createInitialSituationDelegationTool,
  createOrganizationDelegationTool, createSceneCharacterTool, createWorldDevelopmentDelegationTool, createWorldSpecificDelegationTool,
} from '../../tools/index.js'
import { createWorldBasicsDelegationTool } from '../../tools/subagent-world-basics/delegate-world-basics.js'
import { bindSceneCharacter, type SceneCharacterModel } from './character.js'
import { validateAgentMaxSteps } from './loop-options.js'

const worldDelegationTools = [
  ['character-creator', createCharacterCreatorDelegationTool],
  ['world-basics', createWorldBasicsDelegationTool],
  ['map-agent', createMapDelegationTool],
  ['organization-agent', createOrganizationDelegationTool],
  ['history-agent', createHistoryDelegationTool],
  ['initial-situation-agent', createInitialSituationDelegationTool],
  ['world-development-agent', createWorldDevelopmentDelegationTool],
  ['world-specific-agent', createWorldSpecificDelegationTool],
] as const

export interface SceneDirectorConfig {
  readonly provider: string
  readonly model: string
  readonly adapter: LlmAdapter
  readonly maxSteps?: number
  readonly sessionRoot: string
  /** 可信应用提供本场角色授权；角色模型在场景启动时确定。 */
  readonly characters?: (scene: Readonly<SceneRuntimeTask>) => Promise<(SceneCharacterScope & { model: SceneCharacterModel }) | undefined>
  /** 绑定当前世界的专用子 Agent；仅暴露已配置的委派工具。 */
  readonly worldSubagents?: Readonly<Partial<Record<(typeof worldDelegationTools)[number][0], Omit<PersistentAgentCreatorConfig, 'presetId'>>>>
}

/** 绑定模型、Session 目录及获准委派，返回每次启动并释放一个场景导演实例的函数。 */
export function bindSceneDirector(config: SceneDirectorConfig, roots: Parameters<typeof bindSceneCharacters>[0]): SceneRuntimeOptions['runDirector'] {
  const binding = { ...config }
  validateAgentMaxSteps(binding.maxSteps)
  if ([binding.provider, binding.model].some(value => !value || value.trim() !== value)) throw new Error('场景导演模型路由必须非空且无首尾空白')
  const delegates = worldDelegationTools.flatMap(([presetId, tool]) => {
    const child = binding.worldSubagents?.[presetId]
    return child ? [{ presetId, tool, create: createPersistentAgentCreator({ ...child, presetId }) }] : []
  })
  const delegation = delegates.length
    ? { create: createPersistentAgentRouter(Object.fromEntries(delegates.map(({ presetId, create }) => [presetId, create]))),
        tools: delegates.map(({ tool }) => tool) }
    : undefined
  return (sessionId, prompt, signal, scene) =>
    runSceneDirector(binding, roots, scene, sessionId, prompt, signal, delegation)
}

async function runSceneDirector(config: SceneDirectorConfig, roots: Parameters<typeof bindSceneCharacters>[0], scene: SceneRuntimeTask,
  sessionId: string, prompt: string, signal: AbortSignal | undefined, delegation?: {
    create: ReturnType<typeof createPersistentAgentRouter>
    tools: readonly (typeof worldDelegationTools)[number][1][]
  }) {
  signal?.throwIfAborted()
  const framework = await bootstrapAgents()
  const backend = framework.context.plugin(jsonlSessionPersistencePlugin, { root: config.sessionRoot })
  const failures: unknown[] = []
  try {
    await backend
    signal?.throwIfAborted()
    const preset = delegation ? {
      ...sceneDirectorAgentPreset, id: 'scene-director-with-world-delegation',
      plugins: [...sceneDirectorAgentPreset.plugins, { pluginId: 'subagent' }, { pluginId: 'subagent-persistent-in-process' }],
    } : sceneDirectorAgentPreset
    if (delegation) framework.presets.register(preset)
    const director = await framework.manager.create({ id: sessionId, presetId: preset.id, pluginConfigs: {
      'agent-loop-runtime': { provider: config.provider, model: config.model, maxSteps: config.maxSteps, sessionId,
        workingDirectory: roots.collaborationRoot },
      llm: { adapters: [{ providers: [config.provider], adapter: config.adapter }] },
      ...(delegation ? { 'subagent-persistent-in-process': { create: delegation.create } } : {}),
    } })
    for (const tool of delegation?.tools ?? []) director.context.tools.register(tool(director.context.subagents, director.info.identity.id))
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
