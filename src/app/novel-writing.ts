import type { NovelWorkspaceReader } from '../novel-writing/index.js'
import { generateTitle } from '../novel-writing/title/index.js'
import { createWriterAgent } from './agents/writer.js'

export { openNovelWorkspace } from '../novel-writing/index.js'
export type { NovelWorkspace, NovelWorkspaceOptions, NovelWorkspaceReader } from '../novel-writing/index.js'

/** 在绑定的工作区为小说拟定书名，校验工具提交后返回书名。 */
export function generateNovelTitle(workspace: NovelWorkspaceReader): Promise<string> {
  return generateTitle(async submitTitle => {
    const writer = await createWriterAgent(workspace, submitTitle)
    try {
      await writer.run({ prompt: '请根据当前小说工作区的素材拟定并提交书名。' })
    } finally {
      await writer.dispose()
    }
  })
}
