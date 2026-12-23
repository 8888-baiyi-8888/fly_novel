import { basename } from 'node:path'
import { readDeliveredWorldSnapshot } from '@fly-novel/world-init'
import type { WorldList, WorldSummary } from '@fly-novel/contracts'
import type { WorldBinding } from './types.js'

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
