import { readWorldApi } from './index.js'

export type StorageInfo = { editable: false } | { editable: true; root: string; defaultTarget: string | null }
export interface StorageCheck {
  path: string
  action: 'current' | 'move' | 'open'
}

const endpoint = '/api/settings/storage'

export async function readStorage(signal: AbortSignal, change?: { action: 'move' | 'open'; path: string }): Promise<StorageInfo> {
  const result = await readWorldApi(endpoint, signal, change)
  if (result && typeof result === 'object' && 'editable' in result) {
    if (result.editable === false) return { editable: false }
    if (result.editable === true && 'root' in result && typeof result.root === 'string' && 'defaultTarget' in result &&
      (result.defaultTarget === null || typeof result.defaultTarget === 'string')) {
      return { editable: true, root: result.root, defaultTarget: result.defaultTarget }
    }
  }
  throw new Error('数据目录设置格式无效。')
}

export async function inspectStorage(path: string, signal: AbortSignal): Promise<StorageCheck> {
  const result = await readWorldApi(endpoint, signal, { action: 'inspect', path })
  if (result && typeof result === 'object' && 'path' in result && typeof result.path === 'string' && 'action' in result &&
    (result.action === 'current' || result.action === 'move' || result.action === 'open')) {
    return { path: result.path, action: result.action }
  }
  throw new Error('目录检查结果格式无效。')
}
