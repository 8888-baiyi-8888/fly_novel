export interface WorldBinding {
  deliveryPath: string
  name?: string
  description?: string
}

export interface WorldSummary {
  id: string
  name: string
  description?: string
  deliveryId?: string
  managed?: boolean
  initializing?: boolean
}

export interface WorldList {
  worlds: WorldSummary[]
  issues: { source: string; reason: string }[]
}

export interface ResourceSummary {
  id: string
  title: string
  summary?: string
}

export interface ResourceCategory {
  id: string
  label: string
  resources: ResourceSummary[]
}

export interface WorldCatalog {
  world: WorldSummary
  categories: ResourceCategory[]
}

export interface WorldResource extends ResourceSummary {
  categoryId: string
  format: 'text' | 'markdown' | 'json'
  content: string
  readingText?: string
}

export interface ManagedWorld {
  formatVersion: 1
  id: string
  name: string
  idea: string
  createdAt: string
}

export interface DeliverySummary {
  id: string
  createdAt: string
  resourceCount: number
}

export interface OperationState {
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  action: string
  messages: string[]
}

export interface WebTask {
  kind: 'world' | 'story' | 'novel'
  status: 'running' | 'waiting' | 'failed'
  worldName: string
  title: string
  href: string
}
