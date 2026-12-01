import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { isMissingStoryFile, publishRunFile, readRunFile } from './run-file.js'
import { PlanStore } from '../records/story-store.js'

export const storyRunIdSchema = z.string().uuid()

export const storyRunDigestSchema = z.string().regex(/^[a-f0-9]{64}$/)

export function runDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

/** 运行意图及步骤的不可变记录。可信调用方协调同一运行的写入。 */
export async function openStoryRunRecords(root: string, protectedRoots: readonly string[]) {
  await PlanStore.open(root, protectedRoots)
  const canonical = await realpath(root)
  const safeKey = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,175}$/)
  const name = (runId: string, key: string) => `${storyRunIdSchema.parse(runId)}.${safeKey.parse(key)}.run.json`
  async function read<T>(runId: string, key: string, schema: z.ZodType<T>): Promise<T | undefined> {
    const filename = name(runId, key)
    try {
      const value = await readRunFile(canonical, filename,
        z.object({ formatVersion: z.literal(1), runId: storyRunIdSchema, key: safeKey, value: schema }).strict())
      if (value.runId !== runId || value.key !== key) throw new Error('故事运行记录身份不匹配')
      return value.value
    } catch (error) {
      if (isMissingStoryFile(error)) return undefined
      throw error
    }
  }
  return Object.freeze({
    root: canonical, read,
    /** 返回本次独占发布的已校验内容。名称已被占用时返回 undefined。 */
    async publish<T>(runId: string, key: string, schema: z.ZodType<T>, item: T): Promise<T | undefined> {
      const value = schema.parse(item)
      const published = await publishRunFile(canonical, name(runId, key), { formatVersion: 1, runId, key, value })
      return published ? value : undefined
    },
    async save<T>(runId: string, key: string, schema: z.ZodType<T>, item: T): Promise<T> {
      const value = schema.parse(item)
      if (!await publishRunFile(canonical, name(runId, key), { formatVersion: 1, runId, key, value }) &&
        !isDeepStrictEqual(await read(runId, key, schema), value)) throw new Error('同一运行步骤已保存不同内容')
      return value
    },
  })
}
