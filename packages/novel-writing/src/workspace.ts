import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, link, lstat, mkdir, open, readdir, readFile, realpath, rename, unlink } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isPathUnder } from '@fly-novel/fs-sandbox'
import { bindProfile, metadataSchema, pendingProfile } from './profile.js'
import { readSettledStoryMaterials } from '@fly-novel/story-workflow'
import { readDeliveredWorld } from '@fly-novel/world-init'
import { bindChapterStore, chapterContentsPath, chapterPendingPath, emptyChapterContents } from './chapter/index.js'
import type { CreatedNovel, NovelDraft, NovelFiles, NovelWorkspace, NovelWorkspaceOptions, NovelWorkspaceState } from './types.js'

const creatingRoots = new Set<string>()
const initialPaths = ['novel.json', 'synopsis.md', chapterContentsPath, 'chapters'] as const

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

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

async function checkNovelFile(path: string): Promise<void> {
  await identify(path, false)
  if ((await lstat(path)).nlink !== 1) throw new Error('小说文件不能使用硬链接')
}

async function replaceNovelFile(temporary: string, file: string): Promise<void> {
  for (const retryDelay of [25, 50, 100, 200, 400, 800, 1200, 0]) {
    await checkNovelFile(file)
    try {
      await rename(temporary, file)
      return
    } catch (error) {
      // Windows 上目标文件被短暂占用时，原子替换可能返回 EPERM。
      if (!retryDelay || process.platform !== 'win32' || !(error instanceof Error) || !('code' in error) || error.code !== 'EPERM') throw error
      await delay(retryDelay)
    }
  }
}

async function readNovelText(path: string, preserveBOM = false): Promise<string> {
  await checkNovelFile(path)
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBOM }).decode(await readFile(path))
}

async function readState(path: string): Promise<NovelWorkspaceState> {
  if (!(await exists(path))) return { status: 'uncreated' }
  const { title, cover } = metadataSchema.parse(JSON.parse(await readNovelText(path)))
  return { status: 'existing', title, cover }
}

function bindSources(root: string, options: NovelWorkspaceOptions) {
  const deliveryPath = absolutePath(options.worldDeliveryPath)
  const storyPath = absolutePath(options.storyRunDirectory)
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

  return { readWorld, readSettledStories }
}

/** 核对外部来源及目录隔离，不要求作品目录可写。 */
export async function readNovelSources(options: NovelWorkspaceOptions) {
  const sources = bindSources(await novelRoot(options.novelDirectory), options)
  const [world, stories] = await Promise.all([sources.readWorld(), sources.readSettledStories()])
  return { world, stories }
}

/** AI 工作区在交付和正式结算均通过校验后才可用。 */
export async function openNovelWorkspace(options: NovelWorkspaceOptions): Promise<NovelWorkspace> {
  const root = await novelRoot(options.novelDirectory)
  const sources = bindSources(root, options)
  const [files] = await Promise.all([bindNovelFiles(root, true), sources.readWorld(), sources.readSettledStories()])
  return Object.freeze({ ...files, ...sources })
}

async function novelRoot(directory: string) {
  const path = absolutePath(directory)
  return atSource('小说目录', path, () => identify(path, true))
}

/** 仅绑定作品目录。打开不创建文件，写入权限由可信调用方明确授予。 */
export async function openNovelFiles(directory: string, writable: boolean): Promise<NovelFiles> {
  return bindNovelFiles(await novelRoot(directory), writable)
}

async function bindNovelFiles(root: string, writable: boolean): Promise<NovelFiles> {
  await atSource('小说目录', root, () => access(root, writable ? constants.R_OK | constants.W_OK : constants.R_OK))
  function requireWritable() {
    if (!writable) throw new Error('当前小说以只读方式打开。')
  }

  const metadataPath = join(root, 'novel.json')


  async function publishNovelFile(path: string, content: string, replace: boolean) {
    requireWritable()
    const file = novelFilePath(root, path)
    return atSource('小说文件写入失败', file, async () => {
      const directory = await identify(dirname(file), true)
      const temporary = join(directory, `.novel-${randomUUID()}.tmp`)
      const handle = await open(temporary, 'wx')
      let renamed = false
      try {
        try { await handle.writeFile(content, 'utf8') }
        finally { await handle.close() }
        if (replace) {
          await replaceNovelFile(temporary, file)
          renamed = true
        } else {
          await link(temporary, file)
        }
      } finally {
        if (!renamed) await unlink(temporary)
      }
    })
  }

  function createNovelFile(path: string, content: string) { return publishNovelFile(path, content, false) }

  async function readNovelFile(path: string) {
    const file = novelFilePath(root, path)
    return atSource('小说文件读取失败', file, () => readNovelText(file, path.startsWith('chapters/') && path.endsWith('.md')))
  }

  const profile = bindProfile(process.platform === 'win32' ? root.toLowerCase() : root, {
    read: readNovelFile,
    create: createNovelFile,
    pending: () => exists(join(root, pendingProfile)),
    replace: (path, content) => publishNovelFile(path, content, true),
    async clear() {
      requireWritable()
      const path = join(root, pendingProfile)
      await checkNovelFile(path)
      await unlink(path)
    },
  })
  if (writable) await profile.recover()
  const readNovelState = () => profile.observe<NovelWorkspaceState>(async before => {
    if (!before) return atSource('小说元数据', metadataPath, () => readState(metadataPath))
    const { title, cover } = metadataSchema.parse(JSON.parse(before.metadata))
    return { status: 'existing', title, cover }
  })
  const state = await readNovelState()
  const chapters = bindChapterStore({
    read: readNovelFile,
    async create(path, content) {
      if (path === chapterPendingPath && (await atSource('小说元数据', metadataPath, () => readState(metadataPath))).status !== 'existing') {
        throw new Error(`保存章节前须创建小说：${metadataPath}`)
      }
      await createNovelFile(path, content)
    },
    check(path) {
      const file = novelFilePath(root, path)
      return atSource('章节文件检查失败', file, () => checkNovelFile(file))
    },
    replaceContents: content => publishNovelFile(chapterContentsPath, content, true),
    replace: (path, content) => publishNovelFile(path, content, true),
    clearPending() {
      requireWritable()
      const file = novelFilePath(root, chapterPendingPath)
      return atSource('章节待提交记录清理失败', file, async () => {
        await checkNovelFile(file)
        await unlink(file)
      })
    },
  })

  async function initializeNovel(input: string | (() => Promise<NovelDraft>), signal?: AbortSignal): Promise<CreatedNovel> {
    requireWritable()
    signal?.throwIfAborted()
    const key = process.platform === 'win32' ? root.toLowerCase() : root
    if (creatingRoots.has(key)) throw new Error(`当前小说目录已有创建任务在运行：${root}`)
    creatingRoots.add(key)
    try {
      async function checkInitialPaths() {
        await identify(root, true)
        const paths = initialPaths.map(name => join(root, name))
        const occupied = (await Promise.all(paths.map(exists))).map((present, index) => present ? paths[index] : undefined).filter(Boolean)
        if (occupied.length) throw new Error(`创建目标已有小说资料，请核查：${occupied.join('、')}`)
      }
      await atSource('创建小说前检查失败', root, checkInitialPaths)
      signal?.throwIfAborted()
      const draft = typeof input === 'string' ? { title: input, synopsis: '' } : await input()
      const metadata = metadataSchema.parse({ formatVersion: 1, title: draft.title, cover: null })
      const synopsis = draft.synopsis.trim()
      if (typeof input !== 'string' && !synopsis) throw new Error('创建小说失败：简介不能为空')
      return await atSource('创建小说保存失败', root, async () => {
        await checkInitialPaths()
        signal?.throwIfAborted()
        // 先独占发布简介，同一目录的并行创建只有一方可以继续保存。
        await createNovelFile('synopsis.md', synopsis ? `${synopsis}\n` : '')
        await createNovelFile(chapterContentsPath, `${JSON.stringify(emptyChapterContents, null, 2)}\n`)
        const chaptersPath = join(root, 'chapters')
        await atSource('章节目录创建失败', chaptersPath, async () => {
          await identify(root, true)
          await mkdir(chaptersPath)
        })
        // 元数据最后发布，打开工作区时用它识别已创建的小说。
        await createNovelFile('novel.json', `${JSON.stringify(metadata, null, 2)}\n`)
        return { status: 'created', title: metadata.title, cover: null, synopsis }
      })
    } finally {
      creatingRoots.delete(key)
    }
  }

  return Object.freeze({
    state: Object.freeze(state),
    readState: readNovelState,
    readProfile: profile.read,
    saveProfile(version: string, draft: NovelDraft) {
      requireWritable()
      return profile.save(version, draft)
    },
    chapters,
    readNovelFile(path: string) {
      if (path !== 'novel.json' && path !== 'synopsis.md') return readNovelFile(path)
      return profile.observe(async before => before
        ? path === 'novel.json' ? before.metadata : before.synopsis
        : readNovelFile(path))
    },
    listNovelFiles: () => atSource('小说目录读取失败', root, async () => {
      await identify(root, true)
      return (await readdir(root, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name)
    }),
    createNovelFile,
    initializeManualNovel: (title: string) => initializeNovel(title),
    initializeNovel,
  })
}
