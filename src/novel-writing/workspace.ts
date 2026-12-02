import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, link, lstat, open, readFile, realpath, unlink } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { isPathUnder } from '@fly-novel/fs-sandbox'
import { z } from 'zod'
import { readSettledStoryMaterials } from '../story-workflow/index.js'
import { readDeliveredWorld } from '../world-init/recovery/delivery.js'
import type { NovelWorkspace, NovelWorkspaceOptions, NovelWorkspaceState } from './types.js'

const metadataSchema = z.object({
  formatVersion: z.literal(1),
  title: z.string().trim().min(1),
  cover: z.string().min(1).nullable(),
}).strict()

function absolutePath(path: string): string {
  if (typeof path !== 'string' || !path.trim()) throw new Error('工作区位置必须是非空路径')
  return resolve(path)
}

async function identify(path: string, directory: boolean): Promise<string> {
  const canonical = await realpath(path)
  const info = await lstat(path)
  if (relative(path, canonical) || (directory ? !info.isDirectory() : !info.isFile())) {
    throw new Error(directory ? '须使用真实目录' : '须使用普通文件')
  }
  return canonical
}

async function atSource<T>(source: string, path: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    throw new Error(`${source}：${path}（${error instanceof Error ? error.message : String(error)}）`, { cause: error })
  }
}

function novelFilePath(root: string, path: string): string {
  const parts = path.split(/[/\\]/)
  if (parts.some(part => !part || part === '.' || part === '..' || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) ||
    /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part))) {
    throw new Error('须指定小说目录内的相对文件路径')
  }
  return join(root, ...parts)
}

async function readNovelText(path: string): Promise<string> {
  await identify(path, false)
  if ((await lstat(path)).nlink !== 1) throw new Error('小说文件不能使用硬链接')
  return new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path))
}

async function readState(path: string): Promise<NovelWorkspaceState> {
  try {
    await lstat(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { status: 'uncreated' }
    throw error
  }
  const { title, cover } = metadataSchema.parse(JSON.parse(await readNovelText(path)))
  return { status: 'existing', title, cover }
}

/** 绑定三个现有位置并校验来源。打开时只读取文件，不创建小说。 */
export async function openNovelWorkspace(options: NovelWorkspaceOptions): Promise<NovelWorkspace> {
  const novelPath = absolutePath(options.novelDirectory)
  const deliveryPath = absolutePath(options.worldDeliveryPath)
  const storyPath = absolutePath(options.storyRunDirectory)
  const root = await atSource('小说目录', novelPath, async () => {
    const directory = await identify(novelPath, true)
    await access(directory, constants.R_OK | constants.W_OK)
    return directory
  })

  async function readWorld() {
    return atSource('世界初始化交付', deliveryPath, async () => {
      const path = await identify(deliveryPath, false)
      if (await isPathUnder(path, root)) throw new Error('交付文件位于可写小说目录内')
      return readDeliveredWorld(path)
    })
  }

  async function readSettledStories() {
    return atSource('故事演绎运行目录', storyPath, async () => {
      const directory = await identify(storyPath, true)
      if (await isPathUnder(directory, root) || await isPathUnder(root, directory)) {
        throw new Error('故事演绎运行目录与可写小说目录重叠')
      }
      return readSettledStoryMaterials({
        planRoot: join(directory, 'plans'),
        collaborationRoot: join(directory, 'stories'),
        protectedRoots: [root],
      })
    })
  }

  const metadataPath = join(root, 'novel.json')
  const [state] = await Promise.all([
    atSource('小说元数据', metadataPath, () => readState(metadataPath)),
    readWorld(),
    readSettledStories(),
  ])
  return Object.freeze({
    state: Object.freeze(state),
    readWorld,
    readSettledStories,
    async readNovelFile(path: string) {
      const file = novelFilePath(root, path)
      return atSource('小说文件读取失败', file, () => readNovelText(file))
    },
    async createNovelFile(path: string, content: string) {
      const file = novelFilePath(root, path)
      return atSource('小说文件写入失败', file, async () => {
        const directory = await identify(dirname(file), true)
        const temporary = join(directory, `.novel-${randomUUID()}.tmp`)
        const handle = await open(temporary, 'wx')
        try {
          try { await handle.writeFile(content, 'utf8') }
          finally { await handle.close() }
          await link(temporary, file)
        } finally {
          await unlink(temporary)
        }
      })
    },
  })
}
