export interface PlanetStyle {
  color: string
  land: number
  cloud: number
  size: number
  ring: boolean
  angle: number
}

export interface PlanetAppearance extends PlanetStyle {
  seed: number
  longitude: number
  /** 384 × 192、RGB8 行优先像素的 Base64，不含原始文件或 URL。 */
  texture?: string
}

export interface CreateWorldInput {
  appearance?: PlanetAppearance
  name: string
  idea?: string
  /** 客户端可预分配 UUID，网络重试必须复用。 */
  id?: string
}

export interface CreateManualNovelInput {
  /** 每次主动创建预分配新 UUID，重试沿用同一身份和名称。 */
  id: string
  title: string
}

export interface CreateBlankChapterInput {
  /** 每次主动创建分配新 UUID，重试保留同一作品、标识与标题。 */
  id: string
  novelId: string
  title: string
}

interface ChapterTarget {
  worldId: string
  novelId: string
  id: string
}

export interface ChapterDraftView extends ChapterTarget {
  number: number
  writable: boolean
  title: string
  body: string
  revision: number
}

export interface SyncChapterDraftInput extends ChapterTarget {
  /** 同一写入重试复用，后续编辑重新分配。 */
  requestId: string
  baseRevision: number
  title: string
  body: string
}

export interface ChapterDraftReceipt extends ChapterTarget {
  requestId: string
  revision: number
}

export interface SaveNovelProfileInput {
  /** 打开编辑弹窗时读取的资料版本。 */
  version: string
  title: string
  synopsis: string
}

export interface WorldSummary {
  appearance?: PlanetAppearance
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
