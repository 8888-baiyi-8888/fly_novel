import { openStoryRunWorkflow as openRun, type StoryRunWorkflowOptions } from '../story-workflow/index.js'
import { openStoryDirectors } from './agents/story-director.js'

export type { StoryRunSceneOptions, StoryRunWorkflowOptions } from '../story-workflow/index.js'

/** 将导演模型装配到故事运行服务。 */
export function openStoryRunWorkflow(options: StoryRunWorkflowOptions) {
  return openRun(options, openStoryDirectors)
}
