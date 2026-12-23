import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'

const text = z.string().trim().min(1)
const configSchema = z.object({
  worlds: z.array(z.object({ deliveryPath: text, name: text.optional(), description: text.optional() }).strict()).default([]),
  novels: z.array(z.object({ id: z.uuid(), worldId: text, novelDirectory: text, worldDeliveryPath: text, storyRunDirectory: text,
    writable: z.boolean().optional() }).strict()).default([]),
}).strict()

export async function loadWebConfig(configPath: string | undefined) {
  if (configPath === undefined) return { worlds: [], novels: [] }
  const path = resolve(configPath)
  try {
    const config = configSchema.parse(JSON.parse(await readFile(path, 'utf8')))
    if (new Set(config.novels.map(novel => novel.id)).size !== config.novels.length) throw new Error('已有小说绑定的 ID 不得重复')
    const absolute = (location: string) => resolve(dirname(path), location)
    return {
      worlds: config.worlds.map(world => ({ ...world, deliveryPath: absolute(world.deliveryPath) })),
      novels: config.novels.map(novel => ({ ...novel, novelDirectory: absolute(novel.novelDirectory),
        worldDeliveryPath: absolute(novel.worldDeliveryPath), storyRunDirectory: absolute(novel.storyRunDirectory) })),
    }
  } catch (cause) {
    throw new Error(`无法加载 Web 工作区配置 ${path}`, { cause })
  }
}
