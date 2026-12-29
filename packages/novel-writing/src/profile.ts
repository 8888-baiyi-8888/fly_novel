import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { NovelDraft } from './types.js'

export const metadataSchema = z.strictObject({
  formatVersion: z.literal(1),
  title: z.string().trim().min(1),
  cover: z.string().min(1).nullable(),
})
export const pendingProfile = '.profile-pending.json'
const pair = z.strictObject({ metadata: z.string(), synopsis: z.string() })
const journal = z.strictObject({ formatVersion: z.literal(1), before: pair, after: pair })
type Pair = z.infer<typeof pair>
const queues = new Map<string, Promise<void>>()

export class ProfileConflict extends Error {}

export function profileVersion({ title, synopsis }: NovelDraft) {
  return createHash('sha256').update(JSON.stringify([title, synopsis])).digest('hex')
}

function parse(value: Pair) {
  const metadata = metadataSchema.parse(JSON.parse(value.metadata))
  if (value.synopsis && !value.synopsis.trim()) throw new Error('简介读取失败：synopsis.md 内容为空')
  return { ...metadata, synopsis: value.synopsis }
}

/** 以删除日志为提交点。只读观察者在中断后仍读取完整旧稿，下一次授权写入前回滚。 */
export function bindProfile(key: string, io: {
  read(path: string): Promise<string>
  pending(): Promise<boolean>
  create(path: string, text: string): Promise<void>
  replace(path: string, text: string): Promise<void>
  clear(): Promise<void>
}) {
  async function exclusive<T>(task: () => Promise<T>) {
    const previous = queues.get(key)
    let release!: () => void
    const done = new Promise<void>(resolve => { release = resolve })
    queues.set(key, done)
    try {
      await previous
      return await task()
    } finally {
      release()
      if (queues.get(key) === done) queues.delete(key)
    }
  }
  async function apply(from: Pair, to: Pair) {
    if (from.metadata !== to.metadata) await io.replace('novel.json', to.metadata)
    if (from.synopsis !== to.synopsis) await io.replace('synopsis.md', to.synopsis)
    await io.clear()
  }
  async function snapshot(recover: boolean) {
    const current = { metadata: await io.read('novel.json'), synopsis: await io.read('synopsis.md') }
    parse(current)
    if (!await io.pending()) return current
    const { before, after } = journal.parse(JSON.parse(await io.read(pendingProfile)))
    if (parse(before).cover !== parse(after).cover ||
      (current.metadata !== before.metadata && current.metadata !== after.metadata) ||
      (current.synopsis !== before.synopsis && current.synopsis !== after.synopsis)) {
      throw new ProfileConflict('作品资料与中断记录不符，请先核查原文件。')
    }
    if (recover) await apply(current, before)
    return before
  }
  return {
    // 单文件读取也不得暴露中断时已替换的一半资料。
    observe: <T>(read: (before?: Pair) => Promise<T>) => exclusive(async () =>
      read(await io.pending() ? await snapshot(false) : undefined)),
    read: () => exclusive(async () => {
      const { title, cover, synopsis } = parse(await snapshot(false))
      return { title, cover, synopsis }
    }),
    recover: () => exclusive(async () => {
      if (await io.pending()) await snapshot(true)
    }),
    save: (version: string, draft: NovelDraft) => exclusive(async () => {
      const before = await snapshot(true)
      const current = parse(before)
      if (!draft.title.trim()) throw new Error('小说名称不能为空')
      const next = { title: draft.title.trim(), synopsis: draft.synopsis.trim() ? draft.synopsis : '' }
      if (current.title === next.title && current.synopsis === next.synopsis) return
      if (profileVersion(current) !== version) throw new ProfileConflict('作品资料已在其他窗口修改，请保留输入并刷新后核对。')
      const after = {
        metadata: next.title === current.title ? before.metadata :
          JSON.stringify({ formatVersion: 1, title: next.title, cover: current.cover }, null, 2) + '\n',
        synopsis: next.synopsis,
      }
      await io.create(pendingProfile, JSON.stringify({ formatVersion: 1, before, after }))
      try { await apply(before, after) }
      catch (error) {
        await snapshot(true)
        throw error
      }
    }),
  }
}
