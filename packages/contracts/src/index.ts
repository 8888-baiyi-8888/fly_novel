export interface CreateWorldInput {
  name: string
  idea?: string
  /** 客户端可预分配 UUID，网络重试必须复用。 */
  id?: string
}

export interface WorldSummary {
  id: string
  name: string
  description?: string
  deliveryId?: string
  managed?: boolean
  initializing?: boolean
  initializationStarted?: boolean
  createdAt?: string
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

export interface SnapshotDocument {
  title: string
  content: string
}

export interface DeliverySummary {
  id: string
  createdAt: string
  resourceCount: number
}

export interface DeliveryDetail extends DeliverySummary {
  artifacts: SnapshotDocument[]
}

export interface PlatformTask {
  kind: 'world' | 'story' | 'novel'
  status: 'running' | 'waiting' | 'failed'
  worldName: string
  title: string
  href: string
}

export interface TaskOverview {
  tasks: PlatformTask[]
  issues: string[]
}
