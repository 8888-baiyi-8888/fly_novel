import { isDeepStrictEqual } from 'node:util'
import { planetSchema } from './planet.js'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { readDeliveredWorldSnapshot, initializeCatalog } from '@fly-novel/world-init'
import { initializationDirectories, initializationWorld } from './world-initialization-layout.js'
import { validateWorldInitializationWorkspace } from '@fly-novel/agents'
import type { WorldSummary } from '@fly-novel/contracts'
import type { ManagedWorld } from './types.js'

const uuid = z.uuid()
const original = z.object({
  formatVersion: z.literal(1), id: uuid, name: z.string().min(1).max(120),
  idea: z.string().min(1).max(12000), createdAt: z.iso.datetime(),
}).strict()

const current = original.extend({
  formatVersion: z.literal(2), name: z.string().trim().min(1).max(120), idea: z.string().trim().max(12000),
})
const styled = current.extend({ formatVersion: z.literal(3), appearance: planetSchema })
const manifestSchema = z.discriminatedUnion('formatVersion', [original, current, styled])
const maxBytes = 384 * 1024

export class WorldConflict extends Error {}

export function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export async function requireDirectory(path: string): Promise<void> {
  const info = await lstat(path)
  if (info.isSymbolicLink() || !info.isDirectory() || await realpath(path) !== path) throw new Error('世界工作区必须位于配置的真实目录中')
}

export class ManagedWorldStorage {
  constructor(private readonly root: string) {}

  private readonly updating = new Set<string>()

  async create(name: string, idea = '', id: string = randomUUID(), appearance?: ManagedWorld['appearance']): Promise<ManagedWorld> {
    const fields = { id, name, idea, createdAt: new Date().toISOString() }
    const value: ManagedWorld = appearance === undefined ? current.parse({ ...fields, formatVersion: 2 })
      : styled.parse({ ...fields, formatVersion: 3, appearance })
    await mkdir(this.root, { recursive: true })
    await requireDirectory(this.root)
    const directory = join(this.root, value.id)
    try { await mkdir(directory) }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
      const existing = (await this.get(id))?.value
      if (existing?.formatVersion === value.formatVersion && existing.name === value.name && existing.idea === value.idea &&
        isDeepStrictEqual(existing.appearance, value.appearance)) return existing
      throw new WorldConflict('世界标识已占用，请刷新列表核对创建结果。')
    }
    for (const subdir of initializationDirectories) await mkdir(join(directory, subdir), { recursive: true })
    const world = initializationWorld(directory, value.id)
    await validateWorldInitializationWorkspace({ viewRoot: world.readRoot, draftRoot: world.mainAgent.writableRoot, confirmedRoot: world.confirmedRoot })
    await initializeCatalog(world.catalogRoot, world.worldId)
    await this.publish(directory, value)
    return value
  }

  private async publish(directory: string, value: ManagedWorld) {
    const pending = join(directory, randomUUID() + '.tmp')
    const json = JSON.stringify(value)
    if (Buffer.byteLength(json) > maxBytes) throw new WorldConflict('世界记录过大，请精简构想。')
    await writeFile(pending, json, { flag: 'wx' })
    try { await rename(pending, join(directory, 'web.json')) }
    catch (error) { await rm(pending, { force: true }); throw error }
  }

  /** 仅补录空白构想，不能覆盖已有资料。宿主保证同一目录单写。 */
  async supplyIdea(id: string, idea: string) {
    if (this.updating.has(id)) throw new WorldConflict('正在补录构想，请刷新后核对。')
    this.updating.add(id)
    try {
      const entry = await this.get(id)
      if (!entry || entry.value.formatVersion === 1 || entry.value.idea) throw new WorldConflict('仅可补录尚无构想的受管世界。')
      const value = manifestSchema.parse({ ...entry.value, idea: z.string().trim().min(1).parse(idea) })
      await this.publish(entry.directory, value)
      return value
    } finally { this.updating.delete(id) }
  }

  async get(id: string) {
    if (!uuid.safeParse(id).success) return undefined
    const directory = join(this.root, id)
    let value: ManagedWorld
    try {
      await requireDirectory(directory)
      const file = join(directory, 'web.json')
      const info = await lstat(file)
      if (!info.isFile() || info.size > maxBytes) throw new Error('无法读取世界工作区记录')
      value = manifestSchema.parse(JSON.parse(await readFile(file, 'utf8')))
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
    if (value.id !== id) throw new Error('世界工作区标识不匹配')
    return { value, directory }
  }

  async deliveries(id: string, directory: string) {
    const folder = join(directory, 'delivery', 'deliveries')
    await requireDirectory(folder)
    const snapshots = []
    for (const name of await readdir(folder)) {
      if (!name.endsWith('.json') || !uuid.safeParse(name.slice(0, -5)).success) throw new Error('交付目录存在未知记录')
      const delivery = await readDeliveredWorldSnapshot(join(folder, name))
      if (delivery.worldId !== id || name !== `${delivery.id}.json`) throw new Error('交付标识或所属世界不匹配')
      snapshots.push({ ...delivery, sourcePath: join(folder, name) })
    }
    return snapshots.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  }

  async summaries(): Promise<{ worlds: WorldSummary[]; issues: { source: string; reason: string }[] }> {
    const worlds: WorldSummary[] = []
    const issues: { source: string; reason: string }[] = []
    let names: string[]
    try {
      await requireDirectory(this.root)
      names = await readdir(this.root)
    } catch (error) {
      if (isMissing(error)) return { worlds, issues }
      throw error
    }
    for (const id of names) {
      try {
        const entry = await this.get(id)
        if (!entry) continue
        const [delivery] = await this.deliveries(id, entry.directory)
        const initializationStarted = await lstat(join(entry.directory, 'task', 'tasks', id + '.json'))
          .then(info => info.isFile()).catch(error => { if (isMissing(error)) return false; throw error })
        worlds.push({ id, appearance: entry.value.appearance, createdAt: entry.value.createdAt, initializationStarted, name: entry.value.name, description: entry.value.idea, managed: true, deliveryId: delivery?.id })
      } catch (error) {
        console.error('Web 世界读取失败', error)
        issues.push({ source: id, reason: '世界工作区或交付不可读取。' })
      }
    }
    return { worlds, issues }
  }
}
