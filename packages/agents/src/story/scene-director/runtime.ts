import { randomUUID } from 'node:crypto'
import { bootstrapAgents } from '../../bootstrap.js'
import { sceneDirectorAgentPreset } from './preset.js'
import { createCharacterCreatorDelegationTool } from '../../shared/tools/delegate-character-creator.js'
import { createHistoryDelegationTool } from '../../shared/tools/delegate-history.js'
import { createInitialSituationDelegationTool } from '../../shared/tools/delegate-initial-situation.js'
import { createOrganizationDelegationTool } from '../../shared/tools/delegate-organization.js'
import { createWorldDevelopmentDelegationTool } from '../../shared/tools/delegate-world-development.js'
import { createWorldSpecificDelegationTool } from '../../shared/tools/delegate-world-specific.js'
import { createWorldBasicsDelegationTool } from '../../shared/tools/delegate-world-basics.js'
import { validateAgentMaxSteps } from '../../shared/runtime/loop-options.js'
import { jsonlSessionPersistencePlugin } from '@fly-novel/harness'
import type { LlmAdapter } from '@fly-novel/llm'
import { createMapDelegationTool } from '@fly-novel/map'
import { createPersistentAgentCreator, createPersistentAgentRouter, type PersistentAgentCreatorConfig } from '@fly-novel/subagent-persistent-in-process'
import {
  bindSceneCharacters,
  openSceneExecution,
  sceneCharacterOperation,
  SceneRecoveryBlocked,
  SceneRuntimeCleanupError,
  type SceneCharacterScope,
  type SceneRuntimeManagerOptions,
  type SceneRuntimeOptions,
  type SceneRuntimeTask,
  type StoryNoticeDecision,
  inspectSceneToolRecovery,
  recoverSceneToolCalls,
  type SceneToolCall,
} from '@fly-novel/story-workflow'
import { createSceneCharacterTool } from './tools/call-scene-character.js'
import { createSceneContinuationTool } from './tools/plan-scene-continuation.js'
import { createSceneAssistanceTool } from './tools/request-scene-assistance.js'
import { bindSceneCharacter, type SceneCharacterModel } from '../character/runtime.js'
import { observeAgentOutput, publishAgentOutput, type AgentOutputListener } from '../shared/agent-output.js'

const worldDelegationTools = [
  ['character-creator', createCharacterCreatorDelegationTool, '角色创建 Agent'],
  ['world-basics', createWorldBasicsDelegationTool, '世界基础 Agent'],
  ['map-agent', createMapDelegationTool, '地图 Agent'],
  ['organization-agent', createOrganizationDelegationTool, '组织 Agent'],
  ['history-agent', createHistoryDelegationTool, '历史 Agent'],
  ['initial-situation-agent', createInitialSituationDelegationTool, '初始局势 Agent'],
  ['world-development-agent', createWorldDevelopmentDelegationTool, '世界发展规划 Agent'],
  ['world-specific-agent', createWorldSpecificDelegationTool, '世界专有内容 Agent'],
] as const

export interface SceneDirectorConfig {
  /** 把场景导演、实际参与角色和世界构建 Agent 的正文交给应用展示。 */
  readonly onAgentOutput?: AgentOutputListener
  readonly provider: string
  readonly model: string
  readonly adapter: LlmAdapter
  readonly maxSteps?: number
  readonly sessionRoot: string
  /** 可信应用提供本场角色授权；角色模型在场景启动时确定。 */
  readonly characters?: (scene: Readonly<SceneRuntimeTask>) => Promise<(SceneCharacterScope & { model: SceneCharacterModel }) | undefined>
  /** 绑定当前世界的专用子 Agent；仅暴露已配置的委派工具。 */
  readonly worldSubagents?: Readonly<Partial<Record<(typeof worldDelegationTools)[number][0], Omit<PersistentAgentCreatorConfig, 'presetId'>>>>
  /** 已开始且没有 Session 结果的世界调用，仅接受可归属到原调用的业务回执。 */
  readonly recoverWorldTool?: (scene: Readonly<SceneRuntimeTask>, call: Readonly<SceneToolCall>) => Promise<{ text: string; isError: boolean } | undefined>
  /** 可信应用绑定上级 Agent，场景导演自行决定是否请求协助。 */
  readonly requestAssistance?: (scene: Readonly<SceneRuntimeTask>, task: string, signal: AbortSignal) => Promise<string | StoryNoticeDecision>
}

/** 绑定模型、Session 目录及获准委派，返回每次启动并释放一个场景导演实例的函数。 */
export function bindSceneDirector(config: SceneDirectorConfig, roots: Parameters<typeof bindSceneCharacters>[0]): SceneRuntimeOptions['runDirector'] {
  const binding = { ...config }
  validateAgentMaxSteps(binding.maxSteps)
  if ([binding.provider, binding.model].some(value => !value || value.trim() !== value)) throw new Error('场景导演模型路由必须非空且无首尾空白')
  const onAgentOutput = binding.onAgentOutput
  const delegates = worldDelegationTools.flatMap(([presetId, tool, label]) => {
    const child = binding.worldSubagents?.[presetId]
    if (!child) return []
    const create = createPersistentAgentCreator({ ...child, presetId })
    const createWithOutput: typeof create = async request => {
      const handle = await create(request)
      return { id: handle.id, dispose: () => handle.dispose(), agent: {
        cancel: () => handle.agent.cancel(),
        async run(input) {
          const result = await handle.agent.run(input)
          publishAgentOutput(onAgentOutput, label, result.content)
          return result
        },
      } }
    }
    return [{ presetId, tool, create: onAgentOutput ? createWithOutput : create }]
  })
  const delegation = delegates.length
    ? { create: createPersistentAgentRouter(Object.fromEntries(delegates.map(({ presetId, create }) => [presetId, create]))),
        tools: delegates.map(({ tool }) => tool) }
    : undefined
  return (sessionId, prompt, signal, scene, resume) =>
    runSceneDirector(binding, roots, sessionId, prompt, signal, { scene, resume, delegation })
}

type PlanningTool = ReturnType<typeof createSceneContinuationTool>

async function readDirectorHistory(config: Pick<SceneDirectorConfig, 'sessionRoot'>, sessionId: string) {
  const framework = await bootstrapAgents()
  const backend = framework.context.plugin(jsonlSessionPersistencePlugin, { root: config.sessionRoot })
  try {
    await backend
    const persistence = framework.context.sessionPersistence
    if (!await persistence.stat(sessionId)) return undefined
    const handle = await persistence.open(sessionId, 'read')
    try { return { events: (await handle.read()).events, checkpointed: handle.header.toolCallCheckpoint === true } }
    finally { await handle.close() }
  } finally { await backend.dispose() }
}

/** 读取已保存的最后一条导演叙述，作为故事回报的演绎材料。 */
export async function readSceneDirectorNarration(config: SceneDirectorConfig, sessionId: string) {
  const history = await readDirectorHistory(config, sessionId)
  const message = history && [...history.events].reverse().find(event => event.type === 'assistant/message')
  if (message?.type === 'assistant/message') {
    return message.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') || undefined
  }
}

/** 只读检查导演最新 Turn，持久化后端由应用装配。 */
export function bindSceneDirectorInspection(config: Pick<SceneDirectorConfig, 'sessionRoot' | 'recoverWorldTool'>, roots: Parameters<typeof bindSceneCharacters>[0]):
Pick<SceneRuntimeManagerOptions, 'inspectDirector' | 'inspectRecovery'> {
  const recoverWorld = config.recoverWorldTool
  return {
    async inspectDirector(sessionId) {
      const history = await readDirectorHistory(config, sessionId)
      if (!history) return 'missing'
      const last = [...history.events].reverse().find(event => event.type === 'turn/end' || event.type === 'turn/start')
      return last?.type === 'turn/end' && last.data.reason.kind === 'completed' ? 'returned' : 'incomplete'
    },
    async inspectRecovery(sessionId, scene) {
      const history = await readDirectorHistory(config, sessionId)
      if (history) return inspectSceneToolRecovery(roots, scene, sessionId, history, recoverWorld && (call => recoverWorld(scene, call)))
    },
  }
}

/** 用独立的导演计划 Turn 收集场景安排，具体场景由 Manager 保存。 */
export function bindSceneContinuation(config: SceneDirectorConfig, roots: Parameters<typeof bindSceneCharacters>[0]): SceneRuntimeManagerOptions['planNext'] {
  return async (context, signal) => {
    let plan: Awaited<ReturnType<SceneRuntimeManagerOptions['planNext']>> | undefined
    const previous = context.results.at(-1)
    const tool = createSceneContinuationTool(previous !== undefined, value => {
      if (plan) throw new Error('本次场景安排已经提交')
      plan = value
    })
    let recap = ''
    if (previous && context.directorSessionId) {
      const narration = await readSceneDirectorNarration(config, context.directorSessionId)
      if (narration) recap += `\n前场导演叙述（业务事实以结算为准）：${narration}`
      const execution = await openSceneExecution(roots, previous)
      const { operationResults } = await execution.inspect()
      const replies = operationResults.flatMap(({ request, outcome }) =>
        request.operation === sceneCharacterOperation && outcome.status === 'completed' ? [outcome.result] : [])
      if (replies.length) recap += `\n前场角色已保存的原话：${JSON.stringify(replies)}`
    }
    const instruction = previous
      ? '根据已结算的结果对照子故事任务。若仍需演绎，提交更新后的场景列表并细化下一场；若任务已经完成，提交空列表。'
      : '本子故事尚未演绎。提交的列表必须包含首场，单场即可完成时也须把该场列入，并填写首场处境与准备。'
    const assignment = '本轮只安排场景。根据任务和处境自行决定需要哪些场景。' + instruction +
      '通过计划工具提交决定。看到提交成功后直接结束本轮，无须复述计划。'
    await runSceneDirector(config, roots, `scene-planning-${randomUUID()}`,
      `${assignment}\n${JSON.stringify(context)}${recap}`, signal, { planning: tool })
    if (!plan) throw new Error('场景导演未通过工具提交后续安排')
    publishAgentOutput(config.onAgentOutput, '场景导演（安排）',
      plan.next ? plan.remaining.join('\n') + '\n' + plan.next.situation + '\n' + plan.next.preparation : '已结束场景演绎。')
    return plan
  }
}

async function runSceneDirector(config: SceneDirectorConfig, roots: Parameters<typeof bindSceneCharacters>[0],
  sessionId: string, prompt: string, signal: AbortSignal | undefined, options: { scene?: SceneRuntimeTask; resume?: boolean; planning?: PlanningTool; delegation?: {
    create: ReturnType<typeof createPersistentAgentRouter>
    tools: readonly (typeof worldDelegationTools)[number][1][]
  } }) {
  const { scene, resume, planning, delegation } = options
  signal?.throwIfAborted()
  const framework = await bootstrapAgents()
  const backend = framework.context.plugin(jsonlSessionPersistencePlugin, { root: config.sessionRoot })
  const failures: unknown[] = []
  try {
    await backend
    signal?.throwIfAborted()
    const history = resume && await (async () => {
      const handle = await framework.context.sessionPersistence.open(sessionId, 'read')
      try { return { events: (await handle.read()).events, checkpointed: handle.header.toolCallCheckpoint === true } }
      finally { await handle.close() }
    })()
    const preset = planning ? {
      ...sceneDirectorAgentPreset, id: 'scene-director-planning',
      plugins: sceneDirectorAgentPreset.plugins.filter(plugin => plugin.pluginId !== 'scene-director-system-prompt'),
    } : delegation ? {
      ...sceneDirectorAgentPreset, id: 'scene-director-with-world-delegation',
      plugins: [...sceneDirectorAgentPreset.plugins, { pluginId: 'subagent' }, { pluginId: 'subagent-persistent-in-process' }],
    } : sceneDirectorAgentPreset
    if (planning || delegation) framework.presets.register(preset)
    const director = await framework.manager.create({ id: sessionId, presetId: preset.id, pluginConfigs: {
      'agent-loop-runtime': { provider: config.provider, model: config.model, maxSteps: config.maxSteps, ...(resume ? { resumeSessionId: sessionId } : { sessionId }),
        workingDirectory: roots.collaborationRoot },
      llm: { adapters: [{ providers: [config.provider], adapter: config.adapter }] },
      ...(delegation ? { 'subagent-persistent-in-process': { create: delegation.create } } : {}),
    } })
    if (planning) director.context.tools.register(planning)
    else observeAgentOutput(director, '场景导演（演绎）', config.onAgentOutput)
    const requestAssistance = config.requestAssistance
    if (scene && requestAssistance) director.context.tools.register(createSceneAssistanceTool(async (task, signal) => {
      const response = await requestAssistance(scene, task, signal)
      if (typeof response === 'string') return response
      if (response.action === 'terminate') director.cancel()
      return JSON.stringify(response)
    }))
    for (const tool of delegation?.tools ?? []) director.context.tools.register(tool(director.context.subagents, director.info.identity.id))
    const characters = scene && await config.characters?.(scene)
    let interaction: Awaited<ReturnType<typeof bindSceneCharacters>> | undefined
    if (scene && characters?.candidates.length) {
      signal?.throwIfAborted()
      interaction = await bindSceneCharacters(roots, scene, sessionId, characters,
        bindSceneCharacter(framework, characters.model, config.onAgentOutput), async () => config.characters?.(scene))
      director.context.tools.register(createSceneCharacterTool(interaction))
      prompt += `\n当前场景可互动的角色：${JSON.stringify(interaction.candidates)}`
    }
    const cancel = () => director.cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      signal?.throwIfAborted()
      if (scene && history) {
        const activeSignal = signal ?? new AbortController().signal
        const recoverWorld = config.recoverWorldTool
        const recovered = await recoverSceneToolCalls(roots, scene, sessionId, history, async (call, identity) => {
          if (call.name === sceneCharacterOperation && interaction) {
            try { return { text: await interaction.call(JSON.parse(call.arguments), identity, activeSignal), isError: false } }
            catch (error) {
              activeSignal.throwIfAborted()
              const view = await (await openSceneExecution(roots, scene)).inspect()
              if (view.pendingChange) throw error
              return { text: error instanceof Error ? error.message : '角色调用失败', isError: true }
            }
          }
          const { results } = await director.context.tools.execute({ calls: [call], signal: activeSignal, workingDirectory: roots.collaborationRoot })
          const result = results[0]!.result
          if (result.isError) activeSignal.throwIfAborted()
          return { text: result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n'), isError: result.isError }
        }, recoverWorld && (call => recoverWorld(scene, call)), activeSignal)
        if (recovered.length) prompt += `\n已核对的原工具调用结果，优先于历史中的中断提示：${JSON.stringify(recovered)}`
        const state = await (await openSceneExecution(roots, scene)).inspect()
        if (state.pendingChange) throw new SceneRecoveryBlocked(state.pendingChange, '场景操作结果需要按原请求核查')
      }
      await director.run({ prompt })
      signal?.throwIfAborted()
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  } catch (error) {
    failures.push(error)
  }
  const beforeCleanup = failures.length
  try { await framework.manager.disposeAll() } catch (error) { failures.push(error) }
  try { await backend.dispose() } catch (error) { failures.push(error) }
  if (failures.length > beforeCleanup) throw new SceneRuntimeCleanupError(failures, '场景导演资源清理失败')
  if (failures.length === 1) throw failures[0]
}
