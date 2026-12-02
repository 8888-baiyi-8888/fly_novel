import type { NovelWorkspace } from '../types.js'
import type { ChapterMaterial, ChapterMaterialSelection } from './types.js'

/** 读取指定结算故事和已登记前文，前文按章节目录顺序返回。 */
export async function readChapterMaterial(workspace: NovelWorkspace, selection: ChapterMaterialSelection): Promise<ChapterMaterial> {
  const storyIds = [...new Set(selection.storyIds)]
  const previousIds = new Set(selection.previousChapterIds)
  const [settled, chapters] = await Promise.all([workspace.readSettledStories(), workspace.chapters.list()])
  const remainingStories = new Set(storyIds)
  const stories = settled.filter(story => remainingStories.delete(story.storyId))
  if (remainingStories.size) throw new Error(`指定故事没有可用的结算素材：${[...remainingStories].join('、')}`)
  const previous = chapters.filter(chapter => previousIds.delete(chapter.id))
  if (previousIds.size) throw new Error(`指定前文未登记在小说目录：${[...previousIds].join('、')}`)
  const previousChapters = await Promise.all(previous.map(chapter => workspace.chapters.read(chapter.id)))
  return { stories, previousChapters }
}
