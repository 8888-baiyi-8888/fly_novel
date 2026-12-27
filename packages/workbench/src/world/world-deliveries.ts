import type { WorldBinding } from './types.js'
import { readBoundWorld } from './world-list.js'
import type { ManagedWorldStorage } from './world-storage.js'

/** 查找同一世界的获准交付。来源路径只在服务端交接。 */
export async function findWorldDeliveries(storage: ManagedWorldStorage, bindings: readonly WorldBinding[], worldId: string) {
  const managed = await storage.get(worldId)
  if (managed) {
    const deliveries = await storage.deliveries(worldId, managed.directory)
    return {
      world: { id: worldId, appearance: managed.value.appearance, name: managed.value.name, description: managed.value.idea, managed: true, deliveryId: deliveries[0]?.id },
      deliveries,
    }
  }
  for (const binding of bindings) {
    const bound = await readBoundWorld(binding)
    if (bound.issue || bound.world.id !== worldId) continue
    return { world: bound.world, deliveries: [bound.delivery] }
  }
  return undefined
}
