import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { constants, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { promisify } from 'node:util'
import { isPathUnder } from '@fly-novel/fs-sandbox'
import { z } from 'zod'
import { publishRunFile, readRunFile } from '../../story-workflow/run/run-file.js'
import { portableWorldBindingFingerprint, taskSchema, worldBindingFingerprint } from '../../world-init/recovery/task-store.js'
import { initializationWorld } from '../world-initialization-layout.js'
import { webStorySessionBinding } from './story-runs/index.js'
import { isMissing, requireDirectory } from './world-storage.js'

const marker = 'fly-novel.json'
const roles = ['worlds', 'stories', 'novels'] as const
const release = z.literal(1)
const manifest = z.object({ formatVersion: release }).strict()
const preferences = manifest.extend({ root: z.string().min(1) }).strict()
const sessionBinding = z.object({
  formatVersion: release, runId: z.uuid(), key: z.literal('story-execution.session-root'), value: z.string(),
}).strict()
export const storageAction = z.object({ action: z.enum(['inspect', 'move', 'open']), path: z.string().trim().min(1).max(4096) }).strict()
export class StorageError extends Error {}
class MissingVolume extends StorageError {}

function storageRoots(root: string, legacy = false) {
  return { root, worlds: join(root, legacy ? 'web-worlds' : 'worlds'), stories: join(root, legacy ? 'web-story-runs' : 'story-runs'),
    novels: join(root, legacy ? 'web-novels' : 'novels') }
}
export type StorageRoots = ReturnType<typeof storageRoots>

async function systemDefault() {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath("MyDocuments", "DoNotVerify")'],
      { windowsHide: true, timeout: 5000, encoding: 'utf8' })
      if (isAbsolute(stdout.trim())) return join(stdout.trim(), 'fly-novel')
    } catch (error) {
      console.warn('无法获取系统文档位置，使用用户目录下的 Documents。', error instanceof Error ? error.name : typeof error)
    }
  }
  return join(homedir(), 'Documents', 'fly-novel')
}

async function ifPresent<T>(run: () => Promise<T>): Promise<T | undefined> {
  try { return await run() }
  catch (error) { if (isMissing(error)) return undefined; throw error }
}

function absoluteFolder(input: string) {
  const invalidWindowsPath = process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(input) ||
    /[:<>"|?*]/.test(input.slice(2)) || input.slice(3).split(/[\\/]/).some(part => /[. ]$/.test(part) && part !== '.' && part !== '..'))
  if (!isAbsolute(input) || invalidWindowsPath || /[\x00-\x1f]/.test(input) || resolve(input) === parse(resolve(input)).root) {
    throw new StorageError('请输入本机文件夹的完整路径。')
  }
  return resolve(input)
}

async function physicalFolder(path: string): Promise<string> {
  const info = await ifPresent(() => lstat(path))
  if (info) {
    if (!info.isDirectory() || info.isSymbolicLink()) throw new StorageError('请选择真实文件夹。')
    return realpath(path)
  }
  const parent = dirname(path)
  if (parent === path) throw new MissingVolume('路径所在磁盘不存在或暂不可用。')
  return join(await physicalFolder(parent), basename(path))
}

const equalPath = (left: string, right: string) => process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right

async function hasLegacyData(root: string) {
  const paths = storageRoots(root, true)
  for (const role of roles) {
    if ((await ifPresent(() => readdir(paths[role])))?.length) return true
  }
  return false
}

async function isDataRoot(root: string) {
  if (!await ifPresent(() => lstat(join(root, marker)))) return false
  try {
    await readRunFile(root, marker, manifest)
    for (const role of roles) {
      const path = storageRoots(root)[role]
      if (await ifPresent(() => lstat(path))) await requireDirectory(path)
    }
  } catch (cause) { throw new StorageError('目录的 Fly Novel 数据标记或子目录无效。', { cause }) }
  return true
}

async function digest(path: string) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest('hex')
}

async function copyVerified(source: string, target: string) {
  const info = await lstat(source)
  if (info.isDirectory() && !info.isSymbolicLink()) {
    await mkdir(target)
    for (const name of await readdir(source)) await copyVerified(join(source, name), join(target, name))
    return
  }
  if (!info.isFile()) throw new StorageError('源目录含链接或特殊文件，无法迁移。')
  await copyFile(source, target, constants.COPYFILE_EXCL)
  const [before, after] = await Promise.all([digest(source), digest(target)])
  if (before !== after) throw new StorageError('数据校验失败，当前目录仍可使用。')
}

/** 在未发布的副本上转换旧绝对绑定。仅接受匹配原工作区身份的记录。 */
async function relocateLegacyRecords(source: StorageRoots, staged: StorageRoots) {
  for (const id of await ifPresent(() => readdir(staged.worlds)) ?? []) {
    if (!z.uuid().safeParse(id).success) continue
    const folder = join(staged.worlds, id, 'task', 'tasks')
    const oldWorld = initializationWorld(join(source.worlds, id), id)
    const portable = portableWorldBindingFingerprint(oldWorld)
    for (const name of await ifPresent(() => readdir(folder)) ?? []) {
      const task = await readRunFile(folder, name, taskSchema)
      if (name !== task.id + '.json' || task.worldId !== id) throw new StorageError('世界任务与原项目身份不一致。')
      if (task.worldBinding === portable) continue
      if (task.worldBinding !== worldBindingFingerprint(oldWorld)) throw new StorageError('无法核对旧世界任务的路径归属：' + id)
      await writeFile(join(folder, name), JSON.stringify({ ...task, worldBinding: portable }) + '\n')
    }
  }
  for (const id of await ifPresent(() => readdir(staged.stories)) ?? []) {
    if (!z.uuid().safeParse(id).success) continue
    const folder = join(staged.stories, id, 'stories')
    for (const name of await ifPresent(() => readdir(folder)) ?? []) {
      const suffix = '.story-execution.session-root.run.json'
      if (!name.endsWith(suffix)) continue
      const record = await readRunFile(folder, name, sessionBinding)
      if (name !== record.runId + suffix) throw new StorageError('旧演绎会话记录与运行身份不一致。')
      if (record.value === webStorySessionBinding) continue
      if (!equalPath(record.value, join(source.stories, id, 'story-sessions'))) throw new StorageError('无法核对旧演绎会话的路径归属：' + id)
      await writeFile(join(folder, name), JSON.stringify({ ...record, value: webStorySessionBinding }) + '\n')
    }
  }
}

export class WebStorage {
  private marking?: Promise<void>

  private constructor(private readonly file: string, private readonly legacy: string, private readonly recommended: string,
    public roots: StorageRoots, private readonly fixed: boolean) {}

  static async load(file: string, legacyPath: string, overrides: Partial<Pick<StorageRoots, 'worlds' | 'stories' | 'novels'>>) {
    const legacy = await physicalFolder(legacyPath)
    if (overrides.worlds || overrides.stories || overrides.novels) {
      const previous = storageRoots(legacy, true)
      return new WebStorage(file, legacy, '', {
        ...previous, worlds: overrides.worlds ?? previous.worlds, stories: overrides.stories ?? previous.stories, novels: overrides.novels ?? previous.novels,
      }, true)
    }
    const saved = await ifPresent(() => readFile(file, 'utf8'))
    const recommended = await systemDefault()
    const chosen = saved !== undefined ? absoluteFolder(preferences.parse(JSON.parse(saved)).root)
      : await hasLegacyData(legacy) ? legacy : recommended
    const root = await physicalFolder(chosen).catch(error => {
      if (saved !== undefined && error instanceof MissingVolume) return chosen
      throw error
    })
    return new WebStorage(file, legacy, recommended, storageRoots(root, equalPath(root, legacy)), false)
  }

  get info() {
    return this.fixed ? { editable: false as const } : { editable: true as const, root: this.roots.root,
      defaultTarget: equalPath(this.roots.root, this.recommended) ? null : this.recommended }
  }

  async markCurrent() {
    if (this.fixed || equalPath(this.roots.root, this.legacy)) return
    this.marking ??= this.mark(this.roots.root).catch(error => { this.marking = undefined; throw error })
    await this.marking
  }

  private async mark(root: string) {
    if (await isDataRoot(root)) return
    if ((await ifPresent(() => readdir(root)))?.length) throw new StorageError('当前目录未标记为 Fly Novel 数据目录，请从设置选择空目录。')
    await mkdir(root, { recursive: true })
    await requireDirectory(root)
    await publishRunFile(root, marker, { formatVersion: 1 })
  }

  async inspect(path: string) {
    if (this.fixed) throw new StorageError('目录由启动参数指定，请移除目录参数后在这里更改。')
    const target = await physicalFolder(absoluteFolder(path))
    if (equalPath(target, this.roots.root)) return { path: target, action: 'current' as const }
    if (await isPathUnder(target, this.roots.root) || await isPathUnder(this.roots.root, target)) {
      throw new StorageError('当前目录和目标目录不能相互包含。')
    }
    if (await isDataRoot(target) || (equalPath(target, this.legacy) && await hasLegacyData(target))) return { path: target, action: 'open' as const }
    if ((await ifPresent(() => readdir(target)))?.length) throw new StorageError('请选择空目录，或已有的 Fly Novel 数据目录。')
    if (equalPath(target, this.legacy)) throw new StorageError('请选择仓库旧数据目录以外的位置。')
    return { path: target, action: 'move' as const }
  }

  async change(path: string, action: 'move' | 'open') {
    const result = await this.inspect(path)
    if (result.action !== action) throw new StorageError('目录状态已变，请重新检查。')
    if (action === 'move') await this.migrate(result.path)
    await mkdir(dirname(this.file), { recursive: true })
    const pending = join(dirname(this.file), '.storage-' + randomUUID() + '.tmp')
    await writeFile(pending, JSON.stringify({ formatVersion: 1, root: result.path }) + '\n', { flag: 'wx' })
    try { await rename(pending, this.file) }
    catch (error) { await rm(pending, { force: true }); throw error }
    this.roots = storageRoots(result.path, equalPath(result.path, this.legacy))
    this.marking = undefined
    return this.roots
  }

  private async migrate(destination: string) {
    await physicalFolder(this.roots.root)
    const parent = dirname(destination)
    await mkdir(parent, { recursive: true })
    await requireDirectory(parent)
    const staging = await mkdtemp(join(parent, '.fly-novel-migrate-'))
    let published = false
    try {
      const target = storageRoots(staging)
      for (const role of roles) {
        const source = this.roots[role]
        if (await ifPresent(() => lstat(source))) {
          await requireDirectory(source)
          await copyVerified(source, target[role])
        }
      }
      await relocateLegacyRecords(this.roots, target)
      await writeFile(join(staging, marker), '{"formatVersion":1}\n', { flag: 'wx' })
      if (await ifPresent(() => lstat(destination))) {
        await requireDirectory(destination)
        await rmdir(destination)
      }
      await rename(staging, destination)
      published = true
    } finally {
      if (!published) await rm(staging, { recursive: true, force: true })
    }
  }
}
