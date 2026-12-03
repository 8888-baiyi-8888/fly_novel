import { readFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { z } from 'zod'
import { readDeliveredWorldSnapshot } from '../../world-init/recovery/delivery.js'
import type { WorldBinding, WorldList, WorldSummary } from './types.js'

const text = z.string().trim().min(1)
const configSchema = z.object({
  worlds: z.array(z.object({ deliveryPath: text, name: text.optional(), description: text.optional() }).strict()),
}).strict()

export async function loadWorldBindings(configPath: string): Promise<WorldBinding[]> {
  const path = resolve(configPath)
  try {
    const config = configSchema.parse(JSON.parse(await readFile(path, 'utf8')))
    return config.worlds.map(world => ({ ...world, deliveryPath: resolve(dirname(path), world.deliveryPath) }))
  } catch (cause) {
    throw new Error(`无法加载 Web 工作区配置 ${path}`, { cause })
  }
}

export async function readBoundWorld(binding: WorldBinding) {
  const source = binding.name ?? basename(binding.deliveryPath)
  try {
    const delivery = { ...await readDeliveredWorldSnapshot(binding.deliveryPath), sourcePath: binding.deliveryPath }
    const world: WorldSummary = {
      id: delivery.worldId, name: binding.name ?? delivery.worldId,
      description: binding.description, deliveryId: delivery.id,
    }
    return { source, world, delivery } as const
  } catch (error) {
    console.error(`读取世界交付失败：${binding.deliveryPath}`, error)
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
    const reason = code === 'ENOENT' ? '交付文件不存在。' :
      code === 'EACCES' || code === 'EPERM' ? '无法读取交付文件，请检查权限。' : '交付文件不可读取或校验失败。'
    return { issue: { source, reason } } as const
  }
}

export async function listWorlds(bindings: readonly WorldBinding[]): Promise<WorldList> {
  const result: WorldList = { worlds: [], issues: [] }
  const ids = new Set<string>()
  for (const binding of bindings) {
    const bound = await readBoundWorld(binding)
    if (bound.issue) {
      result.issues.push(bound.issue)
      continue
    }
    if (ids.has(bound.world.id)) {
      result.issues.push({ source: bound.source, reason: '该世界已绑定。每个世界只配置一份交付。' })
      continue
    }
    ids.add(bound.world.id)
    result.worlds.push(bound.world)
  }
  return result
}
