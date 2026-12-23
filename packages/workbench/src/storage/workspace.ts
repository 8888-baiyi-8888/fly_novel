import { isPathUnder } from '@fly-novel/fs-sandbox'
import { ManagedWorldStorage } from '../world/world-storage.js'
import { WebWorldInitialization } from '../world/world-initialization.js'
import { WebStoryRuns } from '../story/story-runs/index.js'
import { WebNovels } from '../novel/novels/index.js'
import type { ExistingNovelBinding } from '../novel/novels/types.js'
import { StorageError, type StorageRoots, type WebStorage } from './storage-settings.js'

interface WorkspaceOptions {
  novels: readonly ExistingNovelBinding[]
  generation: number
  discussion: number
  storyTimeout: number
  novelTimeout: number
}

/** 绑定三个业务服务。切换时调用方暂停新操作，退出前等待 close 完成。 */
export async function openWorkspaceServices(storage: WebStorage, options: WorkspaceOptions) {
  const { generation, discussion, storyTimeout, novelTimeout } = options
  const { worlds, stories, novels } = storage.roots
  for (const [left, right] of [[stories, worlds], [novels, worlds], [novels, stories]]) {
    if (await isPathUnder(left, right) || await isPathUnder(right, left)) throw new Error('世界、演绎和小说受管目录不得重叠')
  }
  function openWorkspace(roots: StorageRoots) {
    const stories = new WebStoryRuns(roots.stories, storyTimeout)
    return {
      stories,
      initialization: new WebWorldInitialization(new ManagedWorldStorage(roots.worlds), { generate: generation, discuss: discussion }),
      novels: new WebNovels(roots.novels, options.novels, stories, novelTimeout),
    }
  }
  let workspace = openWorkspace(storage.roots)
  let changing: Promise<void> | undefined
  const close = (state: typeof workspace) => Promise.all([state.initialization.close(), state.stories.close(), state.novels.close()])
  async function change(path: string, action: 'move' | 'open') {
    const current = workspace
    if (changing || current.initialization.busy || current.stories.busy || current.novels.busy) {
      throw new StorageError('当前工作区正在读写或运行任务，请稍后再试。')
    }
    changing = storage.change(path, action).then(async roots => {
      workspace = openWorkspace(roots)
      await close(current)
    })
    try { await changing }
    finally { changing = undefined }
  }

  return {
    get current() { return workspace },
    get changing() { return changing !== undefined },
    change,
    async close() {
      const release = () => close(workspace)
      await (changing ?? Promise.resolve()).then(release, release)
    },
  }
}
