import type { readSettledStoryMaterials } from '../story-workflow/index.js'
import type { readDeliveredWorld } from '../world-init/recovery/delivery.js'
import type { ChapterEntry, ChapterStore } from './chapter/index.js'

export interface NovelWorkspaceOptions {
  novelDirectory: string
  worldDeliveryPath: string
  storyRunDirectory: string
}

export type NovelWorkspaceState =
  | { readonly status: 'uncreated' }
  | { readonly status: 'existing'; readonly title: string; readonly cover: string | null }

export type NovelWorldMaterial = Awaited<ReturnType<typeof readDeliveredWorld>>
export type NovelStoryMaterial = Awaited<ReturnType<typeof readSettledStoryMaterials>>[number]

export interface NovelDraft {
  readonly title: string
  readonly synopsis: string
}

export interface CreatedNovel extends NovelDraft {
  readonly status: 'created'
  readonly cover: null
}

export interface NovelWorkspaceReader {
  /** 读取当前小说目录内的 UTF-8 普通文件，参数为相对路径。 */
  readNovelFile(path: string): Promise<string>
  /** 从绑定位置重读交付及结算，来源失效时抛出带路径的错误。 */
  readWorld(): Promise<NovelWorldMaterial>
  readSettledStories(): Promise<NovelStoryMaterial[]>
}

export interface NovelWorkspace extends NovelWorkspaceReader {
  readonly chapters: ChapterStore
  /** 打开时观察到的小说状态，重开可刷新。 */
  readonly state: NovelWorkspaceState
  /** 在当前小说目录内已有的父目录中独占发布文件。 */
  createNovelFile(path: string, content: string): Promise<void>
  /** 仅在初始化路径均空闲时生成并发布小说，最后提交元数据。 */
  initializeNovel(generate: () => Promise<NovelDraft>): Promise<CreatedNovel>
}

export interface ChapterBatchOptions {
  readonly chapterCount?: number
  readonly confirmationTimeoutMs?: number
}

export interface ProtagonistCandidate {
  readonly id: string
  readonly name: string
}

export interface ChapterBatchChoice {
  readonly protagonistIds?: readonly string[]
  readonly style?: string
}

export interface ChapterWritingChoices {
  readonly protagonists: readonly ProtagonistCandidate[]
  readonly style: string
}

export interface ChapterBatchProgress {
  readonly id: string
  readonly chapterCount: number
  readonly deadline: number
  readonly protagonists: readonly ProtagonistCandidate[]
  readonly styles: readonly string[]
  readonly choices: ChapterBatchChoice
  readonly completedChapters: readonly ChapterEntry[]
}

export type ChapterBatchResult = ChapterBatchProgress & (
  | { readonly status: 'awaiting-confirmation' | 'ready' | 'completed' }
  | { readonly status: 'failed'; readonly error: string }
)
