import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { readDeliveredWorldSnapshot } from '../../world-init/recovery/delivery.js'
import { initializeCatalog } from '../../world-init/workspace/catalog/format.js'
import { initializationDirectories, initializationWorld } from '../world-initialization-layout.js'
import { validateWorldInitializationWorkspace } from '../agents/world-initialization-workspace.js'
import type { ManagedWorld, WorldSummary } from './types.js'

const uuid = z.uuid()
const manifestSchema = z.object({
  formatVersion: z.literal(1), id: uuid, name: z.string().min(1).max(120),
  idea: z.string().min(1).max(12000), createdAt: z.iso.datetime(),
}).strict()

export function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export async function requireDirectory(path: string): Promise<void> {
  const info = await lstat(path)
  if (info.isSymbolicLink() || !info.isDirectory() || await realpath(path) !== path) throw new Error('世界工作区必须位于配置的真实目录中')
}

export class ManagedWorldStorage {
  constructor(private readonly root: string) {}

  async create(name: string, idea: string): Promise<ManagedWorld> {
    const value = manifestSchema.parse({ formatVersion: 1, id: randomUUID(), name, idea, createdAt: new Date().toISOString() })
    await mkdir(this.root, { recursive: true })
    await requireDirectory(this.root)
    const directory = join(this.root, value.id)
    await mkdir(directory)
    for (const subdir of initializationDirectories) await mkdir(join(directory, subdir), { recursive: true })
    const world = initializationWorld(directory, value.id)
    await validateWorldInitializationWorkspace({ viewRoot: world.readRoot, draftRoot: world.mainAgent.writableRoot, confirmedRoot: world.confirmedRoot })
    await initializeCatalog(world.catalogRoot, world.worldId)
    await writeFile(join(directory, 'web.json'), JSON.stringify(value), { flag: 'wx' })
    return value
  }

  async get(id: string) {
    if (!uuid.safeParse(id).success) return undefined
    const directory = join(this.root, id)
    let value: ManagedWorld
    try {
      await requireDirectory(directory)
      const file = join(directory, 'web.json')
      const info = await lstat(file)
      if (!info.isFile() || info.size > 64 * 1024) throw new Error('无法读取世界工作区记录')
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
        worlds.push({ id, name: entry.value.name, description: entry.value.idea, managed: true, deliveryId: delivery?.id })
      } catch (error) {
        console.error('Web 世界读取失败', error)
        issues.push({ source: id, reason: '世界工作区或交付不可读取。' })
      }
    }
    return { worlds, issues }
  }
}
