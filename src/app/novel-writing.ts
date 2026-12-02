import { defineTool } from '@fly-novel/tools'
import type { NovelWorkspaceReader } from '../novel-writing/index.js'

export { openNovelWorkspace } from '../novel-writing/index.js'
export type { NovelWorkspace, NovelWorkspaceOptions, NovelWorkspaceReader } from '../novel-writing/index.js'

/** 将读取工具绑定到可信应用打开的工作区。 */
export function createNovelWorkspaceReadTool(workspace: NovelWorkspaceReader) {
  return defineTool({
    name: 'read_novel_workspace',
    description: '读取当前小说工作区。世界交付和已结算故事可先列出，再按列表中的标识读取正文。',
    parameters: {
      source: { type: 'string', enum: ['novel', 'world', 'stories'], required: true, description: 'novel 为小说文件，world 为世界交付，stories 为已结算故事。' },
      item: { type: 'string', description: '小说文件的相对路径、交付成果的零基索引或故事 ID。世界和故事可省略此项以列出素材。' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute({ source, item }, { signal }) {
      signal.throwIfAborted()
      switch (source) {
        case 'novel':
          if (!item) throw new Error('请指定小说文件的相对路径')
          return workspace.readNovelFile(item)
        case 'world': {
          const { id, worldId, artifacts } = await workspace.readWorld()
          if (item === undefined) return JSON.stringify({ id, worldId, artifacts: artifacts.map(({ target }, index) => ({ target, index })) })
          const artifact = /^(?:0|[1-9][0-9]*)$/.test(item) ? artifacts[Number(item)] : undefined
          if (!artifact) throw new Error('交付成果索引超出范围')
          return JSON.stringify(artifact)
        }
        case 'stories': {
          const stories = await workspace.readSettledStories()
          if (item === undefined) return JSON.stringify(stories.map(({ runId, storyId, description }) => ({ runId, storyId, description })))
          const story = stories.find(({ storyId }) => storyId === item)
          if (!story) throw new Error('当前工作区没有该故事的结算素材')
          return JSON.stringify(story)
        }
      }
    },
  })
}
