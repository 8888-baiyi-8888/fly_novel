import type { NovelStoryMaterial } from '../types.js'

export interface ChapterDraft {
  readonly title: string
  readonly body: string
}

export type SubmitChapter = (draft: ChapterDraft) => ChapterDraft

export interface ChapterEvaluation {
  readonly draftVersion: string
  readonly issues: readonly { readonly line: number; readonly problem: string; readonly blocking?: boolean }[]
}

export interface EvaluatedChapterDraft extends ChapterDraft {
  readonly evaluation: ChapterEvaluation
}

export interface ChapterEntry {
  readonly id: string
  readonly title: string
  readonly path: string
  readonly draft?: {
    readonly revision: number
    readonly originalTitle: string
    readonly digest: string
    readonly requestId: string
  }
  readonly reportPath: string | null
}

export interface SavedChapter {
  readonly entry: ChapterEntry
  readonly body: string
  readonly report: string | null
  readonly reportFromOriginal?: boolean
}

export interface SavedChapterEvaluation {
  readonly text: string
  readonly versionStatus: 'current' | 'stale' | 'unversioned'
  readonly issues: ChapterEvaluation['issues']
}

export interface ChapterInspection {
  readonly chapters: readonly ChapterEntry[]
  readonly pending: ChapterEntry | null
  readonly issues: readonly { readonly path: string; readonly message: string }[]
}

export interface ChapterStore {
  list(): Promise<readonly ChapterEntry[]>
  read(id: string): Promise<SavedChapter>
  /** 只检查待提交标志，不展开已登记的正文和报告。 */
  hasPending(): Promise<boolean>
  /** 以请求 UUID 追加零字节章节，重试只确认同名且完整的空章。 */
  appendBlank(id: string, title: string): Promise<number>
  hasReview(id: string): Promise<boolean>
  /** 发布正文及可选报告。批次可提供稳定的章节 ID，重复 ID 会被拒绝。 */
  save(draft: ChapterDraft, report?: string | ChapterEvaluation, id?: string): Promise<ChapterEntry>
  /** 读取一致的标题、正文和修订，待核查时拒读。 */
  readDraft(id: string): Promise<ChapterDraft & { revision: number; number: number }>
  /** 持锁比较基础修订，返回实际落盘的修订。 */
  syncDraft(id: string, input: ChapterDraft & { baseRevision: number; requestId: string }): Promise<number>
  revise(id: string, expectedVersion: string, body: string): Promise<void>
  saveReview(id: string, evaluation: ChapterEvaluation, revision: number): Promise<void>
  inspect(): Promise<ChapterInspection>
}

export interface ChapterMaterialSelection {
  readonly storyIds: readonly string[]
  readonly previousChapterIds: readonly string[]
}

export interface ChapterMaterial {
  readonly stories: readonly NovelStoryMaterial[]
  readonly previousChapters: readonly SavedChapter[]
}

/** 工作区向章节存储提供的受限文件操作。 */
export interface ChapterFiles {
  read(path: string): Promise<string>
  create(path: string, content: string): Promise<void>
  check(path: string): Promise<void>
  replaceContents(content: string): Promise<void>
  replace(path: string, content: string): Promise<void>
  clearPending(): Promise<void>
}
