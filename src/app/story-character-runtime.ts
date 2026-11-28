import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { bootstrapAgents, type Agent, type AgentPluginDefinition } from '@fly-novel/agents'
import { LlmError, type LlmAdapter } from '@fly-novel/llm'
import { characterResponseSchema, type CharacterKnowledgeGrant, type CharacterOutcome, type CharacterParticipationResult } from '../story-workflow/character-participation.js'
import { parseStoryModelJson, requestStoryOutput, StoryOutputError } from '../story-workflow/model-output.js'
import type { StoryCharacterScope } from './story-character-participation.js'

export interface StoryCharacterConfig {
  readonly version: string
  readonly provider: string
  readonly model: string
  readonly adapter: LlmAdapter
  readonly timeoutMs?: number
  /** 首个回应格式无效时，可在无旧对话的新实例中修正一次。 */
  readonly repairFirstResponse?: boolean
  /** 由可信代码装配的角色专用插件。不得注册读取其他资料或写入业务数据的能力。 */
  readonly plugins?: readonly { definition: AgentPluginDefinition; config?: unknown }[]
}

type Preparation = Awaited<ReturnType<StoryCharacterScope['prepare']>>
type Request = Preparation['request']
type Participation = Awaited<ReturnType<StoryCharacterScope['record']>>
interface Slot { agent: Agent; version: string; entries: Set<string>; history: CharacterParticipationResult['history'] }

/** 当前子故事持有的角色运行器。调用方须在退出时等待 close。 */
export async function openStoryCharacterRuntime(scope: StoryCharacterScope, configure: (characterId: string) => StoryCharacterConfig) {
  const framework = await bootstrapAgents()
  const base = framework.presets.get('character-agent')
  const slots = new Map<string, Slot>()
  const active = new Map<string, { request: Request; grants: readonly CharacterKnowledgeGrant[]; operation: Promise<Participation> }>()
  const cleanupFailures = new Map<string, unknown>()
  const registered = new Map<string, AgentPluginDefinition>()
  const lifecycle = new AbortController()
  let closing: Promise<void> | undefined

  async function disposeSlot(characterId: string) {
    const existing = slots.get(characterId)
    if (!existing) return
    try { await framework.manager.dispose(existing.agent.info.identity.id) }
    catch (error) { cleanupFailures.set(characterId, error); throw error }
    finally { slots.delete(characterId) }
  }

  async function createSlot(characterId: string, config: StoryCharacterConfig) {
    const presetId = `story-character-${randomUUID()}`
    const plugins = base.plugins.filter(item => item.pluginId !== 'mock-memory' && item.pluginId !== 'character-example-memory')
    for (const { definition, config: pluginConfig } of config.plugins ?? []) {
      const prior = registered.get(definition.id)
      if (prior && prior !== definition) throw new Error('角色插件定义冲突')
      if (!prior) {
        framework.plugins.register(definition)
        registered.set(definition.id, definition)
      }
      plugins.push({ pluginId: definition.id, config: pluginConfig })
    }
    framework.presets.register({ ...base, id: presetId, plugins })
    const agent = await framework.manager.create({ id: presetId, presetId, parameters: { characterId }, pluginConfigs: {
      'agent-loop-runtime': { provider: config.provider, model: config.model, maxSteps: 1 },
      llm: { adapters: [{ providers: [config.provider], adapter: config.adapter }] },
    } })
    const slot = { agent, version: config.version, entries: new Set<string>(), history: [] }
    slots.set(characterId, slot)
    if (agent.context.get('tools') || agent.context.get('fs') || agent.context.get('sessionPersistence')) throw new Error('角色场景插件提供了未授权的业务能力')
    return slot
  }

  async function run(preparation: Preparation, config: StoryCharacterConfig, signal?: AbortSignal): Promise<Pick<CharacterParticipationResult, 'outcome' | 'history'>> {
    const { request, entries } = preparation
    const { characterId } = request
    const timeout = config.timeoutMs === undefined ? undefined : AbortSignal.timeout(config.timeoutMs)
    const requestSignal = AbortSignal.any([lifecycle.signal, ...(signal ? [signal] : []), ...(timeout ? [timeout] : [])])
    const allowed = new Set(entries.map(item => JSON.stringify(item)))
    let history: CharacterParticipationResult['history'] = []
    let outcome: CharacterOutcome
    try {
      requestSignal.throwIfAborted()
      let slot = slots.get(characterId)
      if (slot && (slot.version !== config.version || [...slot.entries].some(item => !allowed.has(item)))) {
        await disposeSlot(characterId)
        slot = undefined
      }
      slot ??= await createSlot(characterId, config)
      history = [...slot.history]
      let activeSlot = slot
      let attempted = false
      const visible = entries.map(({ category, content }) => ({ category, content }))
      try {
        const response = await requestStoryOutput({
          step: '角色回应', signal: requestSignal,
          prompt: `以本角色视角回应当前处境。observation 是所见所闻，known 是已有认知，rumor 未经证实，unknown 表示未知。行动只描述尝试，不判定结果。只返回 JSON。发言或动作使用 {"kind":"respond","speech":[{"text":"原话","channel":"normal","intendedCharacterIds":[]}],"actions":["行动尝试"]}。没有发言时 speech 用空数组，没有行动时 actions 用空数组。也可只返回 {"kind":"wait"} 或 {"kind":"decline"}。可用 privateThought 单独表达内心。已获准信息：${JSON.stringify(visible)}`,
          correction: config.repairFirstResponse && !history.length ? '只返回规定形状的 JSON，使用 respond、wait 或 decline；respond 需附两个数组，注意发言或行动至少一项。' : undefined,
          async choose(prompt) {
            if (attempted) {
              await disposeSlot(characterId)
              requestSignal.throwIfAborted()
              activeSlot = await createSlot(characterId, config)
            }
            attempted = true
            const agent = activeSlot.agent
            const cancel = () => agent.cancel()
            requestSignal.addEventListener('abort', cancel, { once: true })
            try {
              requestSignal.throwIfAborted()
              return (await agent.run({ prompt })).content
            } finally { requestSignal.removeEventListener('abort', cancel) }
          },
          parse(text) {
            if (Buffer.byteLength(text) > 64 * 1024) throw new StoryOutputError('角色响应超过大小限制')
            return characterResponseSchema.parse(parseStoryModelJson(text))
          },
        })
        outcome = { status: 'responded', response }
        activeSlot.entries = allowed
        activeSlot.history.push({ participationId: request.participationId, sceneId: request.sceneId })
      } catch (error) {
        if (!(error instanceof ZodError || error instanceof SyntaxError || error instanceof StoryOutputError)) throw error
        outcome = { status: 'invalid' }
      }
    } catch (error) {
      if (cleanupFailures.has(characterId)) throw new Error('角色实例清理失败', { cause: cleanupFailures.get(characterId) })
      const timedOut = timeout?.aborted || (error instanceof LlmError && error.code === 'REQUEST_TIMEOUT')
      outcome = { status: signal?.aborted || lifecycle.signal.aborted ? 'cancelled' : timedOut ? 'timeout' : 'failed' }
    }
    if (outcome.status !== 'responded') await disposeSlot(characterId)
    return { outcome, history }
  }

  return Object.freeze({
    isBoundTo(candidate: StoryCharacterScope) { return candidate === scope },
    async respond(request: Request, grants: readonly CharacterKnowledgeGrant[], signal?: AbortSignal) {
      if (closing) throw new Error('角色运行器已关闭')
      if (cleanupFailures.has(request.characterId)) throw new Error('角色实例清理结果待核查', { cause: cleanupFailures.get(request.characterId) })
      const existing = active.get(request.characterId)
      if (existing) {
        if (existing.request === request && isDeepStrictEqual(existing.grants, grants)) return existing.operation
        throw new Error('角色正在执行其他参与请求')
      }
      const input = structuredClone(grants)
      const operation = (async () => {
        const preparation = await scope.prepare(request, input)
        const config = configure(request.characterId)
        const { timeoutMs } = config
        if (!config.provider.trim() || !config.model.trim() || !config.version.trim() || (timeoutMs !== undefined &&
          (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647))) throw new Error('角色运行配置无效')
        let started = false
        try {
          return await scope.record(preparation, config.version, () => {
            started = true
            return run(preparation, config, signal)
          })
        } catch (error) {
          if (started) {
            try { await disposeSlot(request.characterId) }
            catch (cleanup) { throw new AggregateError([error, cleanup], '角色参与记录及会话清理失败') }
          }
          throw error
        }
      })()
      active.set(request.characterId, { request, grants: input, operation })
      try { return await operation } finally { active.delete(request.characterId) }
    },
    close() {
      return closing ??= (async () => {
        lifecycle.abort()
        await Promise.allSettled([...active.values()].map(item => item.operation))
        const errors = [...cleanupFailures.values()]
        try { await framework.manager.disposeAll() } catch (error) { errors.push(error) }
        if (errors.length) throw new AggregateError(errors, '角色运行器清理失败')
      })()
    },
  })
}
