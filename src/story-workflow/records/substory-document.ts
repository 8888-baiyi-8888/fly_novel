import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CollaborationStore } from './story-store.js'

function storyParagraph(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_\[\]]/g, '\\$&').replace(/\s+/g, ' ').trim()
}

/** 从已核对的场景处境与结算生成子故事阅读稿。 */
export async function buildSubstoryDocument(store: CollaborationStore, runId: string, storyId: string): Promise<string | undefined> {
  const lines: string[] = []
  for (const setup of await store.listSceneSetups(runId, storyId)) {
    const result = await store.readSceneResult(setup)
    if (!result || result.status === 'unresolved' || result.simulation.unresolved.length) continue
    lines.push(`## 场景 ${setup.order}`, '', storyParagraph(setup.situation), '')
    if (result.simulation.summary.trim() !== setup.situation) lines.push(storyParagraph(result.simulation.summary), '')
  }
  return lines.length ? ['# 子故事', '', ...lines].join('\n') : undefined
}

function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code
}

/** 从同目录的临时文件原子更新阅读稿。 */
export async function publishStoryReading(directory: string, filename: string, content: string): Promise<void> {
  try { await mkdir(directory) }
  catch (error) { if (!hasCode(error, 'EEXIST')) throw error }
  if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw new Error('故事文档目录无效')
  const path = join(directory, filename)
  async function readCurrent() {
    try {
      if (!(await lstat(path)).isFile() || await realpath(path) !== path) throw new Error('故事文档文件无效')
      return await readFile(path, 'utf8')
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error
    }
  }
  const current = await readCurrent()
  if (current === content) return
  const temporary = join(directory, `.substory-${randomUUID()}.tmp`)
  await writeFile(temporary, content, { flag: 'wx', encoding: 'utf8' })
  try {
    await rename(temporary, path)
  } finally {
    await unlink(temporary).catch(error => { if (!hasCode(error, 'ENOENT')) throw error })
  }
}
