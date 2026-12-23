import { z } from 'zod'
import { simulationSchema } from './story-record-formats.js'

const uuid = z.string().uuid()
const text = z.string().trim().min(1)

export const sceneOrderSchema = z.number().int().positive()

export const sceneSetupInputSchema = z.object({
  order: sceneOrderSchema,
  situation: text,
  preparation: text,
}).strict()

export type SceneSetupInput = z.infer<typeof sceneSetupInputSchema>

const sceneSetupRecordFields = sceneSetupInputSchema.extend({
  runId: uuid,
  storyId: uuid,
  sceneId: text,
}).strict()

export const sceneSetupRecordSchema = sceneSetupRecordFields.extend({ formatVersion: z.literal(1) })

export type SceneSetupRecord = z.infer<typeof sceneSetupRecordSchema>

export const sceneResultInputSchema = z.object({
  status: z.enum(['completed', 'terminated', 'unresolved']),
  simulation: simulationSchema,
}).strict()

export type SceneResultInput = z.infer<typeof sceneResultInputSchema>

const sceneResultRecordFields = sceneResultInputSchema.extend({
  runId: uuid,
  storyId: uuid,
  sceneId: text,
}).strict()

export const sceneResultRecordSchema = sceneResultRecordFields.extend({ formatVersion: z.literal(1) })

export type SceneResultRecord = z.infer<typeof sceneResultRecordSchema>
