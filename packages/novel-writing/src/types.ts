import type { readSettledStoryMaterials } from '@fly-novel/story-workflow'
import type { readDeliveredWorld } from '@fly-novel/world-init'
import type { ChapterEntry, ChapterStore, SavedChapter } from './chapter/index.js'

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

/** 只依赖作品目录的文件和章节能力。 */
export interface NovelFiles extends Pick<NovelWorkspaceReader, 'readNovelFile'> {
  readonly chapters: ChapterStore
  /** 枚举小说目录中的普通文件名，供可信工作台发现已保存的批次。 */
  listNovelFiles(): Promise<string[]>
  /** 打开时观察到的小说状态，重开可刷新。 */
  readonly state: NovelWorkspaceState
  readState(): Promise<NovelWorkspaceState>
  /** 一次读取同一版本的书名、封面和简介。 */
  readProfile(): Promise<NovelDraft & { cover: string | null }>
  /** 版本不符拒绝覆盖，重复提交已保存的内容视为成功。 */
  saveProfile(version: string, draft: NovelDraft): Promise<void>
  /** 在当前小说目录内已有的父目录中独占发布文件。 */
  createNovelFile(path: string, content: string): Promise<void>
  /** 仅凭名称初始化独立作品，简介文件和章节目录均为空。 */
  initializeManualNovel(title: string): Promise<CreatedNovel>
  /** 仅在初始化路径均空闲时生成并发布小说，最后提交元数据。 */
  initializeNovel(generate: () => Promise<NovelDraft>, signal?: AbortSignal): Promise<CreatedNovel>
}

export interface NovelWorkspace extends NovelFiles, NovelWorkspaceReader {}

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
  readonly openedAt: number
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

export type NovelOverview =
  | { readonly status: 'uncreated' }
  | { readonly status: 'existing'; readonly title: string; readonly cover: string | null;
      readonly synopsis: string; readonly chapters: readonly ChapterEntry[] }

/** 可信调用方打开工作区后交给工作台和操作 Agent 的共同能力。 */
export interface NovelOperations {
  createNovel(signal?: AbortSignal): Promise<CreatedNovel>
  createChapters(request?: { readonly chapterCount?: number; readonly batchId?: string }, signal?: AbortSignal): Promise<ChapterBatchResult>
  confirmChapterBatch(id: string, choice: ChapterBatchChoice): Promise<ChapterBatchResult>
  inspectChapterBatch(id: string): Promise<ChapterBatchResult>
  listChapterBatches(): Promise<readonly ChapterBatchResult[]>
  readNovel(): Promise<NovelOverview>
  readChapter(id: string): Promise<SavedChapter>
  hasChapterReview(id: string): Promise<boolean>
  reviseChapter(id: string, expectedVersion: string, body: string): Promise<void>
  reviewChapter(id: string, expectedVersion: string, signal?: AbortSignal): Promise<void>
}
