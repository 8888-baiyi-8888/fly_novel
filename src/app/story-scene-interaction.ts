import { randomUUID } from 'node:crypto'
import { sceneRecoveryGoal } from '../story-workflow/scene-interaction.js'
import { openStory, readIfPresent } from '../story-workflow/story-query.js'
import { isDeepStrictEqual } from 'node:util'
import { interactionObservationContent, interactionObservationSource, resolveInteractionPerceptions, sceneActionAnswerSchema, sceneActionEffects, sceneActionRuleSchema, sceneInteractionConditionsSchema, sceneInteractionDecisionInputSchema, sceneInteractionDigest, verifySceneActions, visibleCharacterResponse, type InteractionObservationId, type SceneInteractionConditions, type SceneInteractionDispatch, type SceneInteractionEvent } from '../story-workflow/scene-interaction.js'
import type { CharacterKnowledgeGrant } from '../story-workflow/character-participation.js'
import { parseStoryModelJson, requestStoryOutput } from '../story-workflow/model-output.js'
import type { StoryCharacterScope } from './story-character-participation.js'
import type { openStoryCharacterRuntime } from './story-character-runtime.js'
import { currentScheduledScene } from './story-schedule-context.js'

type Roots = Parameters<typeof openStory>[0]
export interface SceneInteractionIdentity { runId: string; storyId: string; sceneId: string }
type CharacterRuntime = Awaited<ReturnType<typeof openStoryCharacterRuntime>>
type AllowObservation = (subject: { characterId: string; reference: InteractionObservationId; content: string }) => boolean
export type SceneWorldRuleJudge = (input: { event: SceneInteractionEvent; index: number; attempt: string }) => Promise<{ allowed: boolean; basis: string }>

function parseActionAnswers(output: string) {
  const answers = parseStoryModelJson(output)
  if (!Array.isArray(answers)) return sceneActionAnswerSchema.parse(answers)
  return sceneActionAnswerSchema.parse(answers.map((item: unknown) => {
    if (item === null || typeof item !== 'object' || !('status' in item) || item.status !== 'unresolved' || !('observable' in item)) return item
    // 模型附加的现场描述不能进入待定行动的可观察结果。
    const { observable: _, ...waiting } = item
    return waiting
  }))
}

/** 场景互动的可信应用入口。业务读取按运行、故事及场景核对。 */
export function openStorySceneInteraction(roots: Roots, identity: SceneInteractionIdentity) {
  const { runId, storyId, sceneId } = identity
  async function open() {
    const story = await openStory(roots, runId, storyId)
    if (story.decision?.kind !== 'direct' || story.plan.formatVersion !== 2) throw new Error('场景互动要求绑定世界的直接演绎故事')
    const setup = await story.store.readSceneSetup(runId, storyId, sceneId)
    if (setup.formatVersion === 2 && (setup.mapEvidence.worldId !== story.plan.input.world.worldId ||
      setup.mapEvidence.deliveryId !== story.plan.input.world.deliveryId || setup.mapEvidence.deliveryVersion !== story.plan.input.world.deliveryVersion)) {
      throw new Error('场景互动的世界证据不匹配')
    }
    return { store: story.store, setup, worldId: story.plan.input.world.worldId }
  }

  async function trace() {
    const { store } = await open()
    const events = await store.listInteractionEvents(runId, storyId, sceneId)
    return Promise.all(events.map(async event => {
      const decision = await store.readInteractionDecision(event)
      const dispatch = await store.readInteractionDispatch(event)
      const actions = await store.readInteractionActions(event)
      return { event, decision, ...(dispatch ? { dispatch } : {}), ...(actions ? { actions } : {}) }
    }))
  }

  return Object.freeze({
    async append(sequence: number, participationId: string, input: SceneInteractionConditions) {
      const conditions = sceneInteractionConditionsSchema.parse(input)
      const permit = currentScheduledScene()
      for (const { characterId } of conditions.participants) permit?.assertCharacter(characterId, sceneId, runId, storyId)
      const { store, setup, worldId } = await open()
      const { claim, result } = await store.readCharacterParticipation(runId, storyId, sceneId, participationId)
      if (claim.request.worldId !== worldId || result?.outcome.status !== 'responded') throw new Error('场景事件缺少可信角色响应')
      const event = { formatVersion: 1 as const, runId, storyId, sceneId, sequence, participationId, characterId: claim.request.characterId,
        conditions, setupDigest: sceneInteractionDigest(setup), ...visibleCharacterResponse(result.outcome.response) }
      await store.saveInteractionEvent(event)
      return event
    },
    async read() {
      const { store } = await open()
      return store.listInteractionEvents(runId, storyId, sceneId)
    },
    async judgeActions(sequence: number, choose: (prompt: string) => Promise<string>, judge: SceneWorldRuleJudge = async () => ({ allowed: true, basis: '世界规则占位判断通过' }), signal?: AbortSignal) {
      signal?.throwIfAborted()
      const { store, setup } = await open()
      const event = await store.readInteractionEvent(runId, storyId, sceneId, sequence)
      const existing = await store.readInteractionActions(event)
      if (existing) return existing
      if (!event.actions.length) throw new Error('场景事件没有待判断的行动')
      const rules: ReturnType<typeof sceneActionRuleSchema.parse>[] = []
      for (const [index, attempt] of event.actions.entries()) {
        signal?.throwIfAborted()
        rules.push(sceneActionRuleSchema.parse({ ...await judge({ event: structuredClone(event), index, attempt }), index }))
      }
      signal?.throwIfAborted()
      const prompt = `你是当前子导演，判断行动尝试的实际结果。规则允许只表示检查通过，仍需判断行动是否发生。只返回与行动顺序一致的 JSON 数组，每项含 index、status、reason。status 只能是 succeeded、blocked 或 unresolved。仅已确定的 succeeded 或 blocked 可选填 observable，描述实际可见结果。unresolved 只写 index、status、reason。资料：${JSON.stringify({ situation: setup.situation, conditions: event.conditions, attempts: event.actions, rules })}`
      const eventDigest = sceneInteractionDigest(event)
      const record = await requestStoryOutput({ step: '行动判断', prompt, choose, signal,
        correction: '上一份输出未通过核查。按行动尝试逐项返回正确的顺序号和状态。规则禁止的行动不能填 succeeded，待定行动不写 observable。',
        parse(text) {
          const record = { formatVersion: 1 as const, sequence, eventDigest, rules, outcomes: parseActionAnswers(text) }
          verifySceneActions(event, record)
          return record
        },
      })
      await store.saveInteractionActions(event, record)
      return record
    },
    /** 向子导演提供当时的可用感知和触发依据，保存前复核选择。 */
    async decide(sequence: number, conditionsVersion: string, choose: (prompt: string) => Promise<string>, signal?: AbortSignal,
      repair = false, sceneGoal?: string, checkEnd?: () => Promise<void>, allowObservation?: AllowObservation) {
      signal?.throwIfAborted()
      const { store, setup } = await open()
      const event = await store.readInteractionEvent(runId, storyId, sceneId, sequence)
      if (event.conditions.version !== conditionsVersion) throw new Error('互动感知条件版本已变化')
      const previous = await store.readInteractionDecision(event)
      if (previous) return previous
      const actions = await store.readInteractionActions(event)
      if (event.actions.length && !actions) throw new Error('场景事件须先判断行动结果')
      const { characterId, speech, conditions, responseKind } = event
      const consumed = sequence === 1 || !conditions.participants.some(actor => actor.initiative) ? [] : await store.usedInteractionInitiatives(
        (await store.listInteractionEvents(runId, storyId, sceneId)).filter(item => item.sequence < sequence),
      )
      const used = (actor: string, id: string) => consumed.some(item => item.characterId === actor && item.id === id)
      const available = { ...conditions, participants: conditions.participants.map(({ initiative, ...actor }) =>
        initiative && !used(actor.characterId, initiative.id) ? { ...actor, initiative } : actor) }
      const prompt = `你是当前子导演。逐角色判断能感知哪些发言与已判断的行动影响，同时选一位有依据的回应者，或等待、核查、结束。只返回 JSON {"perceptions":[{"characterId":"角色 ID","status":"received/partial/not-received/uncertain","reason":"依据","observations":[{"kind":"speech","index":0,"range":[0,2]}]}],"next":{"kind":"respond","characterId":"角色 ID","trigger":{"kind":"observation","index":0}}}。触发的 index 指回应者 observations 内的位置。下标从 0 开始，range 为 UTF-16 左闭右开，完整原话省略 range，未收到或待确认 observations 为空。行动结果用 {"kind":"effect","index":0} 引用可观察结果。当前角色可根据自己本回合已经确认且可感知的行动结果继续回应，不能用自己的发言触发。独立触发须引用条件中尚可用的 initiative.id，格式为 {"kind":"initiative","id":"已有 ID"}，同一角色在同一场景内只能使用一次。无回应者用 next.kind 为 wait、review 或 end，并提供 reason。发言是角色说法，不据此确认世界事实。资料：${JSON.stringify({ characterId, speech, effects: sceneActionEffects(actions), conditions: available, responseKind })}`
      const goalContext = sceneGoal ? `\n先核对场景目标和行动结果。碰到场内小障碍，例如找不到标记或工具，优先由原行动者换一种已有线索支持的方法，或放下这项尝试。即使没有新观察或已用过独立触发，也可用 next.kind=respond，trigger={"kind":"recovery","index":0} 引用当前回合一项未决行动。index 是行动下标。只有确实缺少关键资料、无法换办法或合理收尾时才选择 review。只有当前场景具备可收尾的结果时才选 end。额外资料：${JSON.stringify({
        sceneGoal, situation: setup.situation, actions: actions?.outcomes.map(item => ({ ...item, attempt: event.actions[item.index] })),
      })}` : ''
      const input = await requestStoryOutput({ step: '感知与下一回合决定', prompt: prompt + goalContext, choose, signal,
        correction: repair ? '逐个列出所有在场角色。使用合法观察下标或条件中尚可用的独立触发。当前回合存在未定行动时请选择有依据的回应或 review。只返回协议中的 JSON 字段。' : undefined,
        parse(text) {
          const input = sceneInteractionDecisionInputSchema.parse(parseStoryModelJson(text))
          const perceptions = resolveInteractionPerceptions(event, input, actions)
          if (input.next.kind === 'respond') {
            const { characterId: actor, trigger } = input.next
            if (trigger.kind === 'recovery' && !sceneGoal) throw new Error('当前场景未开启导演恢复')
            if (trigger.kind === 'initiative' && used(actor, trigger.id)) throw new Error('独立触发依据已用')
            if (trigger.kind === 'observation' && actor === characterId && allowObservation) {
              const observation = perceptions.find(item => item.characterId === actor)!.observations[trigger.index]!
              if (!allowObservation({ characterId: actor, reference: { sequence, index: trigger.index }, content: observation.content })) {
                throw new Error('角色无权使用所选行动观察')
              }
            }
          }
          if (sceneGoal && input.next.kind === 'end' && actions?.outcomes.some(action => action.status === 'unresolved')) {
            throw new Error('当前回合有未结算的行动')
          }
          return input
        },
      })
      signal?.throwIfAborted()
      const formatVersion: 1 | 2 = input.next.kind === 'respond' && input.next.trigger.kind === 'recovery' ? 2 : 1
      const record = { formatVersion, sequence, eventDigest: sceneInteractionDigest(event),
        ...(actions ? { actionDigest: sceneInteractionDigest(actions) } : {}), ...input }
      // 暂无后续动作时保留当前互动位置，恢复时可以重新判断。
      if (sceneGoal && (input.next.kind === 'wait' || input.next.kind === 'review')) {
        return { ...record, perceptions: resolveInteractionPerceptions(event, record, actions) }
      }
      if (input.next.kind === 'end') await checkEnd?.()
      signal?.throwIfAborted()
      await store.saveInteractionDecision(runId, storyId, sceneId, record)
      return (await store.readInteractionDecision(event))!
    },
    trace,
    async findParticipation(participationId: string) {
      return (await trace()).filter(item => item.event.participationId === participationId || item.dispatch?.record.participationId === participationId)
    },
    /** 只执行已保存决定选中的角色。调用方重新批准该角色的观察。 */
    async dispatch(sequence: number, scope: StoryCharacterScope, runtime: CharacterRuntime, grants: readonly CharacterKnowledgeGrant[],
      allowObservation: AllowObservation, signal?: AbortSignal, recover = false) {
      signal?.throwIfAborted()
      const { store, worldId } = await open()
      if (scope.worldId !== worldId || scope.runId !== runId || scope.storyId !== storyId || !runtime.isBoundTo(scope)) throw new Error('角色运行器与当前场景互动不匹配')
      const event = await store.readInteractionEvent(runId, storyId, sceneId, sequence)
      const existing = await store.readInteractionDispatch(event)
      if (existing && (!recover || existing.participation)) return existing
      if (existing && await readIfPresent(store.readCharacterParticipation(runId, storyId, sceneId, existing.record.participationId))) return existing
      const decision = await store.readInteractionDecision(event)
      if (decision?.next.kind !== 'respond') throw new Error('场景没有可执行的角色调度')
      const { characterId, trigger } = decision.next
      currentScheduledScene()?.assertCharacter(characterId, sceneId, runId, storyId)
      if (grants.some(item => item.source.kind === 'fixed' &&
        (item.source.id.startsWith(`${sceneId}:interaction:`) || item.source.id.startsWith(`${sceneId}:recovery:`)))) {
        throw new Error('互动观察和恢复指引须来自已核验的记录')
      }
      const participationId = existing?.record.participationId ?? randomUUID()
      const request = await scope.issueScheduled(sceneId, characterId, participationId, event.setupDigest)
      const observations: InteractionObservationId[] = []
      const input = [...grants]
      for (const item of (await trace()).filter(item => item.event.sequence <= sequence)) {
        const received = item.decision?.perceptions.find(entry => entry.characterId === characterId)
        for (const [index, observation] of (received?.observations ?? []).entries()) {
          const reference = { sequence: item.event.sequence, index }
          const ownEffect = item.event.characterId === characterId
          if (ownEffect && (reference.sequence !== sequence || trigger.kind !== 'observation' ||
            trigger.index !== index || observation.kind !== 'effect')) continue
          if (!allowObservation({ characterId, reference, content: observation.content })) {
            if (ownEffect) throw new Error('角色无权使用所选行动观察')
            continue
          }
          observations.push(reference)
          input.push({ characterId, sceneId, category: 'observation', content: interactionObservationContent(observation), basis: observation.basis,
            source: { kind: 'fixed', id: interactionObservationSource(sceneId, reference), version: sceneInteractionDigest(item.decision) } })
        }
      }
      if (trigger.kind === 'initiative') {
        const initiative = event.conditions.participants.find(item => item.characterId === characterId)!.initiative!
        input.push({ characterId, sceneId, category: 'goal', content: initiative.description, basis: '场景已核准的独立触发',
          source: { kind: 'fixed', id: initiative.id, version: event.conditions.version } })
      }
      if (trigger.kind === 'recovery') {
        const { id, version, content, basis } = sceneRecoveryGoal(event, trigger.index, sceneInteractionDigest(decision))
        input.push({ characterId, sceneId, category: 'goal', content, basis, source: { kind: 'fixed', id, version } })
      }
      await scope.prepare(request, input)
      const record: SceneInteractionDispatch = { formatVersion: 1, sequence, characterId, participationId, decisionDigest: sceneInteractionDigest(decision), observations }
      signal?.throwIfAborted()
      if (existing) {
        if (!isDeepStrictEqual(record, existing.record)) throw new Error('已领取角色回合的授权或观察已变化')
      } else if (!await store.claimInteractionDispatch(event, record)) return (await store.readInteractionDispatch(event))!
      const participation = await runtime.respond(request, input, signal)
      return { record, participation }
    },
  })
}

export type StorySceneInteraction = ReturnType<typeof openStorySceneInteraction>
