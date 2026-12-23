import { readdir } from 'node:fs/promises'
import { z } from 'zod'
import { runDigest, storyRunDigestSchema, type openStoryRunRecords } from '../run/run-records.js'
import { sceneResultInputSchema } from '../records/scene-record-formats.js'
import type { SceneRuntimeTask } from '../scene-runtime/scene-runtime.js'

const text = z.string().trim().min(1).max(2000)
export const changeRequestSchema = z.object({
  requestId: z.string().uuid(), operation: text, decision: text, input: z.json().optional(),
}).strict()
export const changeOutcomeSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('completed'), result: z.json(), changes: z.array(text).max(32), evidenceRefs: z.array(text).max(32),
  }).strict(),
  z.object({ status: z.literal('rejected'), reason: text }).strict(),
])
export const endRequestSchema = z.object({
  requestId: z.string().uuid(), unresolved: z.array(text).max(32).default([]),
  terminated: z.literal(true).optional(),
}).strict()

const eventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('change-request'), request: changeRequestSchema }).strict(),
  z.object({ kind: z.literal('change-outcome'), requestId: z.string().uuid(), outcome: changeOutcomeSchema }).strict(),
  z.object({ kind: z.literal('settlement-request'), request: endRequestSchema, result: sceneResultInputSchema }).strict(),
  z.object({ kind: z.literal('settlement-outcome'), requestId: z.string().uuid(), resultDigest: storyRunDigestSchema }).strict(),
])
export type ExecutionEvent = z.infer<typeof eventSchema>
type Identity = SceneRuntimeTask & { readonly sessionId: string }

const recordSchema = z.object({
  runId: z.string().uuid(), storyId: z.string().uuid(),
  sceneId: z.string().min(1), sessionId: z.string().min(1),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  previous: storyRunDigestSchema.nullable(), event: eventSchema,
}).strict()
type ExecutionRecord = z.infer<typeof recordSchema>

/** 读取单场记录快照，从同一个序号独占发布变更与结算步骤。 */
export function bindSceneExecutionRecords(store: Awaited<ReturnType<typeof openStoryRunRecords>>, identity: Identity) {
  const { runId, storyId, sceneId, sessionId } = identity
  const prefix = `scene-execution.${sceneId}.`
  const filePrefix = `${runId}.${prefix}`
  const suffix = '.run.json'
  const key = (sequence: number) => `${prefix}${sequence}`

  async function read() {
    const indexes = (await readdir(store.root)).filter(name => name.startsWith(filePrefix) && name.endsWith(suffix))
      .map(name => name.slice(filePrefix.length, -suffix.length))
      .map(index => {
        const number = Number(index)
        if (!Number.isSafeInteger(number) || number < 1 || String(number) !== index) throw new Error('场景执行记录序号无效')
        return number
      }).sort((left, right) => left - right)
    const records: ExecutionRecord[] = []
    let previous: string | null = null
    for (const sequence of indexes) {
      if (sequence !== records.length + 1) throw new Error('场景执行记录序号不连续')
      const record = await store.read(runId, key(sequence), recordSchema)
      if (!record || record.runId !== runId || record.storyId !== storyId || record.sceneId !== sceneId ||
        record.sessionId !== sessionId || record.sequence !== sequence || record.previous !== previous) {
        throw new Error('场景执行记录身份或前序摘要不匹配')
      }
      records.push(record)
      previous = runDigest(record)
    }
    return records
  }

  return Object.freeze({
    read,
    /** 返回已发布的记录。序号被占用时返回 undefined，调用方须重读当前状态。 */
    async publish(previous: ExecutionRecord | undefined, event: ExecutionEvent) {
      const sequence = previous ? previous.sequence + 1 : 1
      return store.publish(runId, key(sequence), recordSchema, {
        runId, storyId, sceneId, sessionId, sequence,
        previous: previous ? runDigest(previous) : null, event,
      })
    },
  })
}
