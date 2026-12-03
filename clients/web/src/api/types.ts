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

export interface InitializationState {
  world: { id: string; name: string; idea: string }
  operation?: { status: 'running' | 'completed' | 'failed' | 'cancelled'; action: string; messages: string[] }
  draft?: { version: string; artifacts: SnapshotDocument[] }
  confirmed?: boolean
  candidate?: { id: string; summary: string; content: string }
  review?: { id: string; version: string; changes: { difference: { startLine: number; removed: string[]; added: string[] } }[]
    scopes: { reportId: string; name: string; status: string; reason: string }[] }
  delivery?: { id: string; version: string; artifacts: SnapshotDocument[]; deferred: { id: string; summary: string }[]; uncovered: string[] }
}
