import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CollaborationStore } from '../storage/store.js'

function storyParagraph(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_\[\]]/g, '\\$&').replace(/\s+/g, ' ').trim()
}

/** 从已核对的场景正文和行动结果生成子故事阅读稿。 */
export async function buildSubstoryDocument(store: CollaborationStore, runId: string, storyId: string) {
  const lines = ['# 子故事', '']
  let preview = ''
  let scenes = 0
  for (const setup of await store.listSceneSetups(runId, storyId)) {
    const result = await store.readSceneResult(setup)
    if (!result || result.status === 'unresolved' || result.simulation.unresolved.length) continue
    if (!scenes) {
      const situation = setup.situation.trim().replace(/\s+/g, ' ')
      preview = storyParagraph(situation.length > 48 ? situation.slice(0, 48) + '…' : situation)
    }
    scenes++
    lines.push(`## 场景 ${setup.order}`, '', storyParagraph(setup.situation), '')
    if (result.formatVersion === 1) {
      if (result.simulation.summary.trim() !== setup.situation) lines.push(storyParagraph(result.simulation.summary), '')
      continue
    }
    for (const event of await store.listInteractionEvents(runId, storyId, setup.sceneId)) {
      for (const speech of event.speech) {
        lines.push(`> ${speech.channel === 'whisper' ? '（低声）' : ''}${storyParagraph(speech.text)}`, '')
      }
      const actions = await store.readInteractionActions(event)
      for (const action of actions?.outcomes ?? []) {
        const attempt = storyParagraph(event.actions[action.index]!)
        if (action.status === 'succeeded') lines.push(storyParagraph(action.observable ?? event.actions[action.index]!), '')
        else if (action.status === 'blocked') lines.push(`尝试：${attempt}。结果：${storyParagraph(action.observable ?? action.reason)}`, '')
      }
    }
  }
  return scenes ? { preview, scenes, content: lines.join('\n') } : undefined
}

function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code
}

/** 同目录发布整份文档。协作快照保留已有修改，运行阅读稿可从业务记录重新派生。 */
export async function publishStoryReading(directory: string, filename: string, content: string, replace = false) {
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
  if (current === content) return path
  if (!replace && current !== undefined) throw new Error(`协作文件已有改动：${path}`)
  const temporary = join(directory, `.substory-${randomUUID()}.tmp`)
  await writeFile(temporary, content, { flag: 'wx', encoding: 'utf8' })
  try {
    if (replace) await rename(temporary, path)
    else await link(temporary, path)
  } catch (error) {
    if (replace || !hasCode(error, 'EEXIST')) throw error
    if (await readCurrent() !== content) throw new Error(`协作文件已有改动：${path}`, { cause: error })
  } finally {
    await unlink(temporary).catch(error => { if (!hasCode(error, 'ENOENT')) throw error })
  }
  return path
}
