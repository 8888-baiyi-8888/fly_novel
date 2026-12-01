import { createHash } from 'node:crypto'
import { currentScheduledScene } from '../scene-runtime/scene-schedule-context.js'
import type { CharacterStore } from '@fly-novel/character'
import { LlmError } from '@fly-novel/llm'
import { z } from 'zod'
import { openSceneExecution } from './scene-execution.js'
import type { SceneRuntimeTask } from '../scene-runtime/scene-runtime.js'

const candidateSchema = z.object({
  characterId: z.string().uuid(),
  version: z.string().min(1),
  presence: z.string().trim().min(1),
  knowledgeRevision: z.string().trim().min(1).optional(),
}).strict()
const inputSchema = z.object({
  characterId: z.string().uuid(), task: z.string().trim().min(1).max(2000), context: z.string().trim().min(1).optional(),
}).strict()

export function sceneCharacterRequestId(scene: SceneRuntimeTask, sessionId: string, position: { turn: number; step: number; callId: string }) {
  const key = JSON.stringify([scene.runId, scene.storyId, scene.sceneId, sessionId, position.turn, position.step, position.callId])
  const hash = createHash('sha256').update(key).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

export type SceneCharacterCandidate = z.input<typeof candidateSchema>
export const sceneCharacterOperation = 'call_scene_character'

export interface SceneCharacterScope {
  readonly store: Pick<CharacterStore, 'readVersioned'>
  readonly candidates: readonly SceneCharacterCandidate[]
}

export interface SceneCharacterTurn {
  readonly characterId: string
  readonly name: string
  readonly profile: string
  readonly context?: string
  readonly task: string
}

export interface SceneCharacterReply {
  readonly text: string
  readonly sessionId: string
  /** 角色 Session 中承载本轮任务和新信息的用户消息序号。 */
  readonly inputSequence: number
}

export interface SceneCharacterRuntime {
  respond(input: SceneCharacterTurn, signal: AbortSignal): Promise<SceneCharacterReply>
  revoke(characterId: string): Promise<void>
}

function readRoster(scope: SceneCharacterScope | undefined) {
  const candidates = scope?.candidates ?? []
  const roster = new Map(candidates.map(candidate => {
    const checked = candidateSchema.parse(candidate)
    return [checked.characterId, checked] as const
  }))
  if (roster.size !== candidates.length) throw new Error('本场角色候选重复')
  return roster
}

/** 为当前场景绑定可调用角色；角色返回文本由 Scene Execution 保存。 */
export async function bindSceneCharacters(
  roots: Parameters<typeof openSceneExecution>[0], scene: SceneRuntimeTask, sessionId: string, initialScope: SceneCharacterScope,
  runtime: SceneCharacterRuntime, refreshScope: () => Promise<SceneCharacterScope | undefined> = async () => initialScope,
) {
  let scope: SceneCharacterScope | undefined = initialScope
  let roster = readRoster(scope)
  async function readCandidate(characterId: string) {
    const candidate = roster.get(characterId)
    if (!candidate || !scope) throw new Error('角色不在本场授权候选内')
    const { document, version } = await scope.store.readVersioned(characterId)
    if (version !== candidate.version || document.metadata.id !== characterId) {
      await runtime.revoke(characterId)
      throw new Error('角色身份或档案版本已变化')
    }
    return { candidate, document }
  }
  const visibleCandidates = await Promise.all([...roster.keys()].map(async characterId => {
    const { candidate, document } = await readCandidate(characterId)
    return { characterId, name: document.metadata.name, presence: candidate.presence }
  }))
  return {
    sessionId, candidates: visibleCandidates,
    async call(input: unknown, position: { turn: number; step: number; callId: string }, signal: AbortSignal) {
      const { characterId, task, context } = inputSchema.parse(input)
      signal.throwIfAborted()
      const nextScope = await refreshScope()
      const nextRoster = readRoster(nextScope)
      for (const [id, previous] of roster) {
        const next = nextRoster.get(id)
        if (!next || scope?.store !== nextScope?.store || previous.version !== next.version || previous.knowledgeRevision !== next.knowledgeRevision) {
          await runtime.revoke(id)
        }
      }
      scope = nextScope
      roster = nextRoster
      const { candidate, document } = await readCandidate(characterId)
      const permit = currentScheduledScene()
      permit?.assertCharacter(characterId, scene.sceneId, scene.runId, scene.storyId)
      const experiences = permit ? (await permit.experiences(characterId)).map(grant => grant.content) : []
      const delivered = [...(context ? [context] : []), ...experiences].join('\n') || undefined
      // 同一导演会话位置派生同一 UUIDv8，供 Scene Execution 去重。
      const requestId = sceneCharacterRequestId(scene, sessionId, position)
      const execution = await openSceneExecution(roots, scene, { operations: new Map([[sceneCharacterOperation, async () => {
        try {
          signal.throwIfAborted()
          const reply = await runtime.respond({ characterId, name: document.metadata.name, profile: document.body, context: delivered, task }, signal)
          if (!reply.text.trim()) return { status: 'rejected', reason: '角色没有返回文本' }
          return { status: 'completed', result: reply.text, changes: [],
            evidenceRefs: [`session:${reply.sessionId}:event:${reply.inputSequence}`] }
        } catch (error) {
          if (signal.aborted) return { status: 'rejected', reason: '角色调用已取消' }
          if (error instanceof LlmError) return { status: 'rejected', reason: `角色运行失败（${error.code}）` }
          throw error
        }
      }]]) })
      signal.throwIfAborted()
      const outcome = await execution.submitChange({
        requestId, operation: sceneCharacterOperation, decision: task,
        input: { characterId, profileVersion: candidate.version,
          ...(candidate.knowledgeRevision ? { knowledgeRevision: candidate.knowledgeRevision } : {}),
          ...(delivered ? { contextDigest: createHash('sha256').update(delivered).digest('hex') } : {}) },
      })
      if (outcome.status === 'pending-verification') throw new Error(`角色请求结果待核查：${outcome.requestId}`)
      if (outcome.status === 'rejected') throw new Error(outcome.reason)
      return z.string().parse(outcome.result)
    },
  }
}
