import { join } from 'node:path'

export const initializationOwners = ['basics', 'characters', 'map', 'organization', 'history', 'situation', 'development', 'specific'] as const

export const initializationDirectories = [
  'world/main', 'world/confirmed', 'world/catalog', 'world/basics', 'world/characters', 'world/map/places', 'world/map/connections',
  'world/organization/organizations', 'world/organization/relations', 'world/organization/memberships', 'world/history/events', 'world/history/candidates',
  'world/situation/overviews', 'world/situation/situations', 'world/situation/candidates', 'world/specific/topics', 'world/specific/items', 'world/specific/candidates',
  ...['macro-development/blueprints', 'macro-development/directions', 'macro-development/proposals', 'storylines/stories', 'storylines/growth-lines',
    'character-growth/blueprints', 'character-growth/items', 'candidates'].map(name => `world/development/${name}`),
  'sessions', 'discussion/discussions', 'discussion/candidates', 'impact', 'review/reviews', 'review/confirmations',
  'commit', 'batch', 'task/tasks', 'task/first-versions', 'delivery/reviews', 'delivery/deliveries',
]

/** 本地初始化工作区使用固定的负责人目录，路径须已由调用方建立并校验。 */
export function initializationWorld(root: string, worldId: string) {
  const view = join(root, 'world')
  return { worldId, readRoot: view, confirmedRoot: join(view, 'confirmed'), catalogRoot: join(view, 'catalog'),
    mainAgent: { agentId: 'main', writableRoot: join(view, 'main') },
    agents: initializationOwners.map(agentId => ({ agentId, writableRoot: join(view, agentId) })) }
}

export function initializationRoots(root: string) {
  return { task: join(root, 'task'), discussion: join(root, 'discussion'), impact: join(root, 'impact'), review: join(root, 'review'),
    commit: join(root, 'commit'), batch: join(root, 'batch'), delivery: join(root, 'delivery') }
}
