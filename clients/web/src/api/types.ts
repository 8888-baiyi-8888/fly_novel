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

export interface StoryRunInput {
  deliveryId: string
  name: string
  task: string
  facts: string[]
  directions: string[]
}

export interface StoryRunSummary extends StoryRunInput {
  id: string
  worldId: string
  createdAt: string
}

export interface StoryRunListItem extends StoryRunSummary {
  status: string
  completedCount: number
}

export interface StoryReport {
  summary: string
  changes: string[]
  unresolved: string[]
  evidence: string
}

export interface StoryRunDetail {
  run: StoryRunSummary
  status: string
  completedCount: number
  reason?: string
  operation?: { action: string; status: string; reason?: string }
  plan?: { kind: 'planned'; events: { id: string; description: string }[] } | { kind: 'no_events'; reason: string }
  nodes?: { id: string; parentId: string | null; description: string; status: string }[]
  scenes?: { storyId: string; sceneId: string; order: number; situation: string; status: string;
    settlement?: { simulation: StoryReport }; actions: { characterId?: string; task: string; status: string; text: string }[] }[]
  reports?: { counted: boolean; result: { storyId: string; value: StoryReport; receipt: string } }[]
  materials?: { runId: string; storyId: string; description: string }[]
  review?: { storyId: string; reviewId: string; children: { id: string; description: string }[];
    options: { id: string; label: string; order: string[] }[] }
}
