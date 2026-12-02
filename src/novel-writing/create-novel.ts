import type { CreatedNovel, NovelWorkspace, NovelWorkspaceReader } from './types.js'

/** 依次生成书名和简介，在当前工作区一次性发起初始化。 */
export function createNovel(
  workspace: NovelWorkspace,
  generateTitle: (workspace: NovelWorkspaceReader) => Promise<string>,
  generateSynopsis: (workspace: NovelWorkspaceReader, title: string) => Promise<string>,
  signal?: AbortSignal,
): Promise<CreatedNovel> {
  return workspace.initializeNovel(async () => {
    let title: string
    try {
      title = await generateTitle(workspace)
    } catch (error) {
      throw new Error(`创建小说失败（书名生成）：${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    const synopsis = await generateSynopsis(workspace, title)
    return { title, synopsis }
  }, signal)
}
