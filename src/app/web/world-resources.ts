import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { parseCharacterDocument } from '@fly-novel/character'
import type { DiscussionTarget } from '../../world-init/discussion/service.js'
import type { readDeliveredWorld } from '../../world-init/recovery/delivery.js'
import type { WorldBinding, WorldCatalog, WorldResource, WorldSummary } from './types.js'
import { readBoundWorld } from './world-list.js'

const categories = {
  basics: '世界基础',
  characters: '人物',
  places: '地点',
  maps: '地图',
  organizations: '组织',
  relationships: '关系',
  history: '历史',
  specific: '专有设定',
  situation: '初始局势',
  development: '发展蓝图',
  other: '其他资料',
}
type Category = keyof typeof categories

function fileCategory(path: string): Category {
  if (path.startsWith('map/places/')) return 'places'
  if (/^(characters\/relationships|organization\/(relationships|relations|memberships))\//.test(path)) return 'relationships'
  const root = path.split('/')[0]
  switch (root) {
    case 'main': return 'basics'
    case 'map': return 'maps'
    case 'organization': return 'organizations'
    case 'basics': case 'characters': case 'history': case 'specific': case 'situation': case 'development': return root
    default: return 'other'
  }
}

function categoryOf(target: DiscussionTarget): Category {
  switch (target.kind) {
    case 'file': return fileCategory(target.path.replaceAll('\\', '/'))
    case 'place': return 'places'
    case 'character': return 'characters'
    case 'organization': return 'organizations'
    case 'character-relationship': case 'organization-relation': case 'organization-membership': return 'relationships'
    case 'history-event': return 'history'
    case 'situation': case 'situation-start': return 'situation'
    case 'development': case 'specific': return target.kind
  }
}

function displayText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function describeResource(worldId: string, target: DiscussionTarget, content: string): WorldResource {
  const id = createHash('sha256').update(JSON.stringify([worldId, target])).digest('hex')
  const categoryId = categoryOf(target)
  const path = target.kind === 'file' ? target.path.replaceAll('\\', '/') : ''
  const filename = path ? posix.basename(path) : ''
  const fallback = ({ 'map.json': '世界地图', 'start.json': '世界起点' } as Record<string, string>)[filename] ??
    (path ? posix.parse(path).name : categories[categoryId])
  if (categoryId === 'characters' && (target.kind === 'character' || filename === 'profile.md')) {
    try {
      const { metadata, body } = parseCharacterDocument(content)
      return { id, categoryId, title: metadata.name, summary: displayText(metadata.summary), format: 'markdown', content, readingText: body }
    } catch {
      // 已校验的交付可能包含旧版人物正文，仍可按普通文档阅读。
    }
  }
  if (filename.endsWith('.json') || !path) {
    let value: unknown
    try {
      value = JSON.parse(content)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
    if (value && typeof value === 'object') {
      const fields = value as Record<string, unknown>
      return {
        id, categoryId, title: displayText(fields.name) ?? displayText(fields.title) ?? fallback,
        summary: displayText(fields.summary), format: 'json', content,
        readingText: displayText(fields.body) ?? displayText(fields.description),
      }
    }
  }
  const heading = /^#{1,6}[ \t]+([^\r\n]+)/m.exec(content)?.[1]
  return { id, categoryId, title: heading?.trim() || fallback, format: filename.endsWith('.md') || heading ? 'markdown' : 'text', content }
}

/** 只查找显式绑定的世界，并通过已校验交付读取该世界的资料。 */
export async function openWorldResources(bindings: readonly WorldBinding[], worldId: string) {
  for (const binding of bindings) {
    const bound = await readBoundWorld(binding)
    if (bound.issue || bound.world.id !== worldId) continue
    return projectWorldResources(bound.world, bound.delivery)
  }
  return undefined
}

export function projectWorldResources(world: WorldSummary, delivery?: Awaited<ReturnType<typeof readDeliveredWorld>>) {
  const resources = new Map(delivery?.artifacts.map(({ target, content }) => {
    const resource = describeResource(world.id, target, content)
    return [resource.id, resource] as const
  }))
  const catalog: WorldCatalog = { world, categories: [] }
  for (const [id, label] of Object.entries(categories)) {
    const entries = [...resources.values()].filter(resource => resource.categoryId === id)
    if (entries.length) {
      catalog.categories.push({
        id, label, resources: entries.map(({ id, title, summary }) => ({ id, title, summary })),
      })
    }
  }
  return { catalog, resources }
}
