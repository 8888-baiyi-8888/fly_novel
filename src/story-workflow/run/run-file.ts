import { randomUUID } from 'node:crypto'
import { link, lstat, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { parseStrictJson } from '../records/story-record-formats.js'

const maxBytes = 1024 * 1024

export function isMissingStoryFile(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** 只读所选真实目录的普通有界文件，发布时由同目录文件原子占用最终名称。 */
export async function readRunFile<T>(root: string, name: string, schema: z.ZodType<T>): Promise<T> {
  const path = join(root, name)
  const before = await lstat(path)
  if (!before.isFile() || await realpath(path) !== path || before.size > maxBytes) throw new Error('故事运行记录文件无效')
  const bytes = await readFile(path)
  const after = await lstat(path)
  if (bytes.length > maxBytes || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('故事运行记录读取期间变化')
  return schema.parse(parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
}

export async function publishRunFile(root: string, name: string, record: unknown): Promise<boolean> {
  if (await realpath(root) !== root) throw new Error('故事运行根已变化')
  const text = `${JSON.stringify(record)}\n`
  if (Buffer.byteLength(text) > maxBytes) throw new Error('故事运行记录超过大小限制')
  const temporary = join(root, `.story-run-${randomUUID()}.tmp`)
  await writeFile(temporary, text, { flag: 'wx' })
  try {
    await link(temporary, join(root, name))
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false
    throw error
  } finally { await unlink(temporary) }
}
