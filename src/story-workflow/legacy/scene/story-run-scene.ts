import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { CharacterStore } from '@fly-novel/character'
import type { StorySimulationInput } from '../story/simulation.js'
import type { OpenDirectors, StoryPlanningOptions } from '../story/workflow.js'
import { characterParticipationRequestSchema, type CharacterKnowledgeGrant } from './character-participation.js'
import { simulationSchema, type SceneSetupRecord, type Simulation } from '../story/types.js'
import { openStory, readIfPresent } from '../story/story-query.js'
import { parseStoryModelJson, requestStoryOutput } from '../agents/model-output.js'
import { convoyProposalSchema } from '../world/convoy-state.js'
import { runDigest, storyRunDigestSchema, storyRunIdSchema, type openStoryRunRecords } from '../run/run-records.js'
import type { SceneEvent } from '../world/scene-event.js'
import { openStoryConvoyState, type AuthorizeConvoyChange } from '../world/story-convoy-state.js'
import type { openStoryWorldSchedule } from '../world/story-world-schedule.js'
import type { StoryCharacterConfig } from '../agents/story-character-runtime.js'
import type { bindStoryWorld } from '../world/story-world-materials.js'
import { childDirector } from '../agents/child-director.js'
import { openStoryCharacterRuntime } from '../agents/story-character-runtime.js'
import { openStoryEvents } from '../world/story-event.js'
import type { SceneInteractionConditions } from './scene-interaction.js'
import { bindStoryCharacters, type StoryCharacterCandidate } from './story-character-participation.js'
import { openStorySceneInteraction, type SceneWorldRuleJudge } from './story-scene-interaction.js'
import { createStorySceneWithMap, inspectStoryMapScene, requestStoryMapProposal, readStoryMapCheck, readStoryMapProposal, type StoryMapScope } from './story-map-scene.js'
import { createStoryScene } from './scenes.js'
import { runStorySceneInteraction } from './run-interaction.js'

type Roots = Parameters<typeof createStoryScene>[0]
type Binding = Awaited<ReturnType<typeof bindStoryWorld>>
type Director = Pick<StoryPlanningOptions, 'provider' | 'model' | 'adapter'>
type MapReview = NonNullable<Parameters<typeof createStorySceneWithMap>[6]>
type Identity = Pick<StorySimulationInput, 'runId' | 'storyId' | 'task' | 'preparation' | 'mapNeed'> & { sceneGoal?: string }
type Records = Awaited<ReturnType<typeof openStoryRunRecords>>
type InteractionTrace = Awaited<ReturnType<ReturnType<typeof openStorySceneInteraction>['trace']>>
const convoyIntent = z.union([z.literal('no-change'), convoyProposalSchema])
const finishedScene = z.object({ sceneId: z.string().min(1), result: storyRunDigestSchema, eventId: storyRunDigestSchema }).strict()
const sceneText = z.string().trim().min(1).max(4000)
const nextScene = z.object({ goal: sceneText, situation: sceneText, preparation: sceneText }).strict()
const sceneDirection = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('finish'), reason: sceneText }).strict(),
  z.object({ kind: z.literal('next'), reason: sceneText, scene: nextScene }).strict(),
  z.object({ kind: z.literal('review'), reason: sceneText }).strict(),
])
const savedDirection = z.object({ evidence: storyRunDigestSchema, value: sceneDirection }).strict()
const maxDirectedScenes = 8
const adoption = z.object({ version: storyRunDigestSchema, decision: z.discriminatedUnion('status', [
  z.object({ status: z.literal('accepted'), actor: z.string().trim().min(1), reason: z.string().trim().min(1) }).strict(),
  z.object({ status: z.literal('rejected'), reason: z.string().trim().min(1) }).strict(),
]) }).strict()

export interface StoryRunSceneOptions {
  characters: {
    store: CharacterStore
    ownerAgentId: string
    configure(characterId: string): StoryCharacterConfig
  }
  /** 可信应用为当前最小故事提供一个场景、候选、感知条件和认知授权。 */
  prepare(input: Identity): Promise<{
    candidates: readonly StoryCharacterCandidate[]
    initialCandidates: readonly string[]
    grants(characterId: string, scene: SceneSetupRecord): Promise<readonly CharacterKnowledgeGrant[]>
    conditions(scene: SceneSetupRecord, sequence: number, participationId: string): Promise<SceneInteractionConditions>
    allowObservation: Parameters<ReturnType<typeof openStorySceneInteraction>['dispatch']>[4]
    judge?: SceneWorldRuleJudge
  }>
  maxEvents: number
  /** 在互动批次用完后直接继续，并按子导演决定演完当前子故事。 */
  continueUntilStoryEnds?: boolean
  /** 接收场景进度，供调用方显示。 */
  log?(message: string): void
  finishAfterInitialResponse?: boolean
  /** 由子导演根据互动结果验收当前场景，再选择是否在同一子故事续场。 */
  directScenes?: boolean
  map?: { scope: StoryMapScope; model: Director & { timeoutMs: number }; review: MapReview }
  convoy?: {
    convoyId: string
    stateRoot: string
    worldRoot: string
    authorize: AuthorizeConvoyChange
    selectChange(event: SceneEvent): Promise<{ sequence: number; actionIndex: number; locationId: string } | undefined>
  }
  schedule?: {
    handle: Awaited<ReturnType<typeof openStoryWorldSchedule>>
    slot(input: Identity): Promise<string>
    version: string
  }
}

export async function readManagedConvoyReceipt(records: Records, managedId: string, roots: Roots, worldId: string, runId: string, storyId: string,
  config: NonNullable<StoryRunSceneOptions['convoy']>) {
  const intent = await records.read(managedId, `scene.${storyId}.convoy`, convoyIntent)
  if (!intent || intent === 'no-change') return undefined
  if (intent.worldId !== worldId || intent.convoyId !== config.convoyId || intent.evidence.runId !== runId || intent.evidence.storyId !== storyId) {
    throw new Error('场景状态操作与运行归属不匹配')
  }
  const state = await openStoryConvoyState(roots, { ...config, worldId, runId })
  const receipt = await state.inspect(intent.operationId)
  return { operationId: intent.operationId, eventId: intent.evidence.eventId, status: receipt.status,
    ...(receipt.status === 'applied' ? { revision: receipt.state.revision } : {}) }
}

/** 在同一子故事中依次结算场景，恢复时重读导演已保存的续场决定。 */
export async function runManagedScenes(records: Records, managedId: string, roots: Roots, binding: Binding, openDirectors: OpenDirectors, config: StoryRunSceneOptions,
  input: StorySimulationInput, signal: AbortSignal): Promise<Simulation> {
  const { store } = await openStory(roots, input.runId, input.storyId)
  const existing = await store.listSceneSetups(input.runId, input.storyId)
  const simulations: Simulation[] = []
  let next: z.infer<typeof nextScene> = { goal: input.preparation, situation: input.task.background, preparation: input.preparation }
  for (let order = 1; config.continueUntilStoryEnds || order <= (config.directScenes ? maxDirectedScenes : 1); order++) {
    config.log?.(`[场景 ${order}] ${existing[order - 1] ? '读取已有进度' : '准备新场景'}`)
    const { simulation, direction } = await runManagedScene(records, managedId, roots, binding, openDirectors, config, input,
      { order, ...next }, existing[order - 1], simulations, signal)
    config.log?.(`[场景 ${order}] 已结算，${direction?.kind === 'next' ? '将续演下一场' : '进入子故事回报'}`)
    simulations.push(simulation)
    if (direction?.kind !== 'next') {
      if (existing.length > order) throw new Error('已保存场景超出子导演安排')
      return simulations.length === 1 ? simulation : simulationSchema.parse({
        kind: 'simulation',
        summary: simulations.map(item => item.summary).join('\n'),
        changes: simulations.flatMap(item => item.changes),
        unresolved: simulations.flatMap(item => item.unresolved),
        evidence: simulations.map(item => item.evidence).join('\n'),
      })
    }
    next = direction.scene
  }
  throw new Error('子故事已达到场景安全上限，仍需续场，待人工核查')
}

async function runManagedScene(records: Records, managedId: string, roots: Roots, binding: Binding, openDirectors: OpenDirectors, config: StoryRunSceneOptions,
  input: StorySimulationInput, targetScene: z.infer<typeof nextScene> & { order: number }, existing: SceneSetupRecord | undefined,
  previous: readonly Simulation[], signal: AbortSignal): Promise<{ simulation: Simulation; direction?: z.infer<typeof sceneDirection> }> {
  const { runId, storyId, task, mapNeed } = input
  const { goal, ...setup } = targetScene
  const log = (message: string) => config.log?.(`[场景 ${setup.order}] ${message}`)
  const need = setup.order === 1 ? mapNeed : undefined
  const identity = { runId, storyId, task, preparation: setup.preparation, ...(need ? { mapNeed: need } : {}),
    ...(config.directScenes ? { sceneGoal: goal } : {}) }
  const step = (name: string) => `scene.${storyId}.${setup.order === 1 ? '' : `${setup.order}.`}${name}`
  const { store: collaboration } = await openStory(roots, runId, storyId)
  let scene: SceneSetupRecord
  if (existing) {
    scene = existing
    if (scene.order !== setup.order || scene.situation !== setup.situation || scene.preparation !== setup.preparation) throw new Error('已保存场景设置与恢复输入不匹配')
  } else if (need) {
    const map = config.map
    if (!map) throw new Error('场景需要可信地图装配')
    const checkId = await records.read(managedId, step('map'), storyRunIdSchema) ??
      await records.save(managedId, step('map'), storyRunIdSchema, randomUUID())
    const check = await readIfPresent(readStoryMapCheck(roots, runId, storyId, checkId)) ??
      await inspectStoryMapScene(roots, runId, storyId, map.scope, need, signal, checkId)
    if (check.result.status === 'missing' && !await readIfPresent(readStoryMapProposal(roots, runId, storyId, checkId))) {
      await requestStoryMapProposal(roots, runId, storyId, checkId, map.scope, map.model, signal)
    }
    scene = await createStorySceneWithMap(roots, runId, storyId, check.id, map.scope, setup, async evidence => {
      const version = runDigest(evidence)
      const saved = await records.read(managedId, step('map-adoption'), adoption)
      if (saved) {
        if (saved.version !== version) throw new Error('已保存的地图审阅依据已变化')
        return saved.decision
      }
      const decision = await map.review(evidence)
      signal.throwIfAborted()
      return (await records.save(managedId, step('map-adoption'), adoption, { version, decision })).decision
    }, signal)
  } else {
    scene = await createStoryScene(roots, runId, storyId, setup)
  }
  const { sceneId } = scene
  const target = { runId, storyId, sceneId }
  const events = openStoryEvents(roots, { worldId: binding.world.worldId, runId })
  async function proposeDirection(trace: InteractionTrace, active: AbortSignal) {
    log('等待子导演核查场景能否收尾、是否需要续场')
    const outcome = trace.map(({ event, actions }) => ({
      speech: event.speech,
      actions: actions?.outcomes.map(action => ({ ...action, attempt: event.actions[action.index] })),
    }))
    const prompt = `你是当前子导演。核对当前场景目标是否已依据实际对白与确定的行动结果收尾，并据此决定同一个子故事是否需要下一场。未定行动不能当作发生；若它仍阻碍当前目标或发现结论缺证据，选 review。场景已收尾且子故事目标已达到时选 finish。场景已收尾但子故事仍需推进时选 next，提供下一场的 goal、situation、preparation。下一场必须接续已确认经过，沿用现有角色和地点，不得假定未定行动已发生。只返回 JSON，示例：{"kind":"review","reason":"依据不足"}、{"kind":"finish","reason":"目标已达成的依据"}、{"kind":"next","reason":"当前场景已收尾及续场原因","scene":{"goal":"下一场目标","situation":"下一场起始处境","preparation":"演绎准备"}}。资料：${JSON.stringify({
      storyTask: task, sceneGoal: goal, situation: scene.situation, preparation: scene.preparation,
      previous: previous.map(({ summary, changes }) => ({ summary, changes })), outcome,
    })}`
    const value = await requestStoryOutput({ step: '场景收尾与续场决定', prompt, choose: childDirector(openDirectors, active), signal: active,
      correction: '仅返回一种决定对应的 JSON 字段。只有 next 提供完整的 scene。当前场景缺少收尾依据时选择 review。',
      parse: text => sceneDirection.parse(parseStoryModelJson(text)),
    })
    if (value.kind === 'review') throw new Error(`当前场景待核查：${value.reason}`)
    return value
  }
  async function directScene(trace: InteractionTrace, active: AbortSignal, proposed?: Awaited<ReturnType<typeof proposeDirection>>) {
    if (!config.directScenes) return undefined
    const tail = trace.at(-1)
    if (tail?.decision?.next.kind !== 'end' || tail.actions?.outcomes.some(action => action.status === 'unresolved')) {
      throw new Error('当前场景存在未结算的互动，待核查')
    }
    const evidence = runDigest({ task, goal, scene, previous, trace })
    const saved = await records.read(managedId, step('direction'), savedDirection)
    if (saved) {
      if (saved.evidence !== evidence || saved.value.kind === 'review') throw new Error('已保存的场景收尾决定或依据不匹配')
      return saved.value
    }
    const value = proposed ?? await proposeDirection(trace, active)
    active.throwIfAborted()
    return (await records.save(managedId, step('direction'), savedDirection, { evidence, value })).value
  }
  async function settle(active: AbortSignal, simulation: Simulation) {
    const event = await readIfPresent(events.read(target)) ?? await events.adopt(target)
    if (config.convoy) {
      const { selectChange, ...settings } = config.convoy
      const state = await openStoryConvoyState(roots, { ...settings, worldId: binding.world.worldId, runId })
      let intent = await records.read(managedId, step('convoy'), convoyIntent)
      if (intent === undefined) {
        const selected = await selectChange(structuredClone(event))
        active.throwIfAborted()
        intent = await records.save(managedId, step('convoy'), convoyIntent, selected ? {
          worldId: state.worldId, convoyId: state.convoyId, operationId: randomUUID(),
          expectedRevision: (await state.progress.current()).revision, locationId: selected.locationId,
          evidence: { ...target, eventId: event.eventId, sequence: selected.sequence, actionIndex: selected.actionIndex },
        } : 'no-change')
      }
      if (intent !== 'no-change') {
        if (intent.evidence.sceneId !== sceneId || intent.evidence.storyId !== storyId || intent.evidence.runId !== runId ||
          intent.evidence.eventId !== event.eventId || intent.worldId !== state.worldId || intent.convoyId !== state.convoyId) throw new Error('恢复状态操作的证据不匹配')
        const receipt = await state.inspect(intent.operationId)
        const applied = receipt.status === 'not-applied' ? (await state.prepare(intent), await state.apply(intent.operationId, active)) : receipt
        if (applied.status !== 'applied') throw new Error(`商队状态回执待核查：${applied.status}`)
        const change = await state.readChange(intent.operationId)
        if (runDigest(change.proposal) !== runDigest(intent) || runDigest(applied.state.change) !== runDigest(change)) throw new Error('商队已应用的操作与意图不匹配')
      }
    }
    const saved = await collaboration.readSceneResult(scene)
    if (!saved || saved.status === 'unresolved' || runDigest(saved.simulation) !== runDigest(simulation)) throw new Error('模拟结束缺少已核对的场景结果')
    await records.save(managedId, step('completed'), finishedScene, { sceneId, result: runDigest(saved), eventId: event.eventId })
    return saved.simulation
  }
  async function simulate(active: AbortSignal) {
    const result = await collaboration.readSceneResult(scene)
    if (result) {
      if (result.status === 'unresolved') throw new Error('已有场景结果待核查')
      await collaboration.syncSubstoryDocument(runId, storyId)
      const direction = config.directScenes ? await directScene(await openStorySceneInteraction(roots, target).trace(), active) : undefined
      return { simulation: await settle(active, result.simulation), direction }
    }
    const available = await config.prepare(identity)
    const { ownerAgentId, store, configure } = config.characters
    const scope = bindStoryCharacters(roots, target, { binding, ownerAgentId, store, candidates: available.candidates })
    const runtime = await openStoryCharacterRuntime(scope, configure)
    try {
      let request = await records.read(managedId, step('initial'), characterParticipationRequestSchema)
      if (!request) {
        if ((await collaboration.listCharacterParticipationIds(runId, storyId, sceneId)).length) throw new Error('场景已有参与记录但缺少首回合意图')
        log('等待子导演选择首位角色')
        const requests = await scope.select(sceneId, available.initialCandidates, childDirector(openDirectors, active), true)
        if (requests.length !== 1) throw new Error('完整运行的首个回合须选择一名已授权角色')
        request = await records.save(managedId, step('initial'), characterParticipationRequestSchema, requests[0]!)
      }
      if (request.sceneId !== sceneId || !available.initialCandidates.includes(request.characterId)) throw new Error('恢复首回合超出已授权场景或角色')
      const original = await readIfPresent(collaboration.readCharacterParticipation(runId, storyId, sceneId, request.participationId))
      if (original && runDigest(original.claim.request) !== runDigest(request)) throw new Error('恢复的首回合参与记录不匹配')
      if (!original) log('等待角色第 1 次回应')
      const initial = original ? original.result : await runtime.respond(await scope.restore(request), await available.grants(request.characterId, scene), active)
      if (initial?.outcome.status !== 'responded') throw new Error(`初始角色响应待核查（${initial?.outcome.status ?? '仅有领取记录'}）`)
      const interaction = openStorySceneInteraction(roots, target)
      let proposed: Awaited<ReturnType<typeof proposeDirection>> | undefined
      const checkEnd = async () => { proposed = await proposeDirection(await interaction.trace(), active) }
      const interactionOptions: Parameters<typeof runStorySceneInteraction>[1] = {
        initialParticipationId: request.participationId, choose: childDirector(openDirectors, active), scope, runtime,
        conditions: (sequence, id) => available.conditions(scene, sequence, id),
        grants: characterId => available.grants(characterId, scene), allowObservation: available.allowObservation,
        judge: available.judge, maxEvents: config.maxEvents, recoverUnstartedDispatch: true, onProgress: log,
        finishAfterInitialResponse: config.finishAfterInitialResponse, ...(config.directScenes ? { sceneGoal: goal, checkEnd } : {}),
      }
      let progress
      do {
        active.throwIfAborted()
        progress = await runStorySceneInteraction(interaction, interactionOptions, active)
        if (progress.status !== 'limit' || !config.continueUntilStoryEnds) break
        log(`第 ${progress.sequence} 次互动已处理，继续推进本场`)
      } while (true)
      if (progress.status !== 'end') throw new Error(`互动尚未结束：${'reason' in progress && progress.reason ? progress.reason : progress.status}`)
      const trace = await interaction.trace()
      const direction = await directScene(trace, active, proposed)
      const actions = trace.flatMap(item => item.actions?.outcomes ?? [])
      const simulation = simulationSchema.parse({
        kind: 'simulation', summary: `场景已结算：${scene.situation}`,
        changes: actions.flatMap(action => action.status === 'succeeded' && action.observable ? [action.observable] : []),
        unresolved: direction ? [] : actions.filter(action => action.status === 'unresolved').map(action => action.reason),
        evidence: `${sceneId} 的互动记录，共 ${trace.length} 项`,
      })
      log('保存场景结果')
      await input.recordSceneResult(sceneId, { status: 'completed', simulation })
      return { simulation: await settle(active, simulation), direction }
    } finally { await runtime.close() }
  }
  if (!config.schedule) return simulate(signal)
  const { handle } = config.schedule
  const slotId = await records.read(managedId, step('slot'), storyRunIdSchema) ??
    await records.save(managedId, step('slot'), storyRunIdSchema, await config.schedule.slot(identity))
  const scheduled = (await handle.latest())?.window.slots.find(slot => slot.id === slotId)
  if (scheduled?.runId !== runId) throw new Error('恢复排期与故事运行不匹配')
  if (scheduled.resolution?.kind === 'settled') {
    const marker = await records.read(managedId, step('completed'), finishedScene)
    const result = await collaboration.readSceneResult(scene)
    if (!marker || !result || marker.sceneId !== sceneId || marker.result !== runDigest(result) ||
      marker.eventId !== (await events.read(target)).eventId) throw new Error('已结算排期缺少完整模拟结束证据')
    await handle.reconcile(slotId)
    await collaboration.syncSubstoryDocument(runId, storyId)
    return { simulation: result.simulation }
  }
  return handle.execute(slotId, { storyId, sceneId }, (_, active) => simulate(active), signal, !!scheduled.claim)
}
