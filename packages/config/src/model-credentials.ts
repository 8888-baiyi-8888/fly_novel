import { randomBytes, randomUUID } from 'node:crypto'
import { link, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { decryptSecret, encryptSecret } from './credentials.js'
import { APP_HOME } from './paths.js'
import { parseProviderSettings } from './provider-settings.js'
import { readCredentialRefs, readDocument } from './settings.js'

interface ProviderConnection {
  baseURL: string
  model: string
  credentialRef: string
}

export class ModelCredentialError extends Error {}

export type ModelCredentialEdit =
  | { action: 'add'; connection: ProviderConnection; apiKey: string }
  | { action: 'edit'; connection: ProviderConnection; apiKey?: string }
  | { action: 'delete' }

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

async function optional<T>(read: () => Promise<T>): Promise<T | undefined> {
  try { return await read() }
  catch (error) { if (hasCode(error, 'ENOENT')) return undefined; throw error }
}

async function readLocalFiles(home: string) {
  const [settings, credentials] = await Promise.all([
    optional(() => readDocument('settings.json', home)),
    optional(() => readDocument('.credentials.json', home)),
  ])
  return { settings, credentials, refs: credentials ? readCredentialRefs(credentials) : {} }
}

function hasCredential(value: string | undefined): value is string {
  return Boolean(value?.trim()) && value?.trim() !== '这里粘贴加密结果'
}

/** 返回供应商配置状态和凭据引用，供设置页使用。 */
export async function readModelCredentials(providers: readonly string[], home = APP_HOME) {
  const { settings, refs } = await readLocalFiles(home)
  const key = (await optional(() => readFile(join(home, '.encryption-key'), 'utf8')))?.trim()
  return providers.map(provider => {
    if (!settings || !Object.hasOwn(settings, provider)) return { provider, status: 'new' as const }
    let connection: ProviderConnection
    try {
      const { baseURL, model, credentialRef } = parseProviderSettings(settings[provider], provider)
      connection = { baseURL, model, credentialRef }
    }
    catch { return { provider, status: 'invalid' as const } }
    const { credentialRef } = connection
    const encrypted = Object.hasOwn(refs, credentialRef) ? refs[credentialRef] : undefined
    if (!hasCredential(encrypted)) return { provider, connection, status: 'missing' as const }
    try {
      const status = key && decryptSecret(encrypted, key).trim() ? 'configured' as const : 'invalid' as const
      return { provider, connection, status }
    } catch { return { provider, connection, status: 'invalid' as const } }
  })
}

async function writeDocument(home: string, filename: string, value: unknown, replace: boolean) {
  const staged = join(home, '.model-settings-' + randomUUID() + '.tmp')
  const target = join(home, filename)
  try {
    await writeFile(staged, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    if (replace) await rename(staged, target)
    else await link(staged, target)
  } finally {
    await unlink(staged).catch(error => { if (!hasCode(error, 'ENOENT')) throw error })
  }
}

async function encryptionKey(home: string, refs: Record<string, string>) {
  const path = join(home, '.encryption-key')
  const saved = await optional(() => readFile(path, 'utf8'))
  if (saved !== undefined) return saved.trim()
  if (Object.values(refs).some(hasCredential)) throw new ModelCredentialError('现有凭据缺少加密密钥，请先恢复 .encryption-key。')
  const key = randomBytes(32).toString('hex')
  try { await writeFile(path, key + '\n', { flag: 'wx', mode: 0o600 }); return key }
  catch (error) { if (hasCode(error, 'EEXIST')) return (await readFile(path, 'utf8')).trim(); throw error }
}

function reference(config: unknown): string | undefined {
  if (config && typeof config === 'object' && 'credentialRef' in config && typeof config.credentialRef === 'string') {
    return config.credentialRef.trim() || undefined
  }
}

function isReferenced(settings: Record<string, unknown>, ref: string) {
  return Object.values(settings).some(config => reference(config) === ref)
}

/** 修改已注册供应商的连接和凭据，沿用项目的配置格式。 */
export async function changeModelCredential(provider: string, edit: ModelCredentialEdit, home = APP_HOME): Promise<void> {
  await mkdir(home, { recursive: true })
  const lockPath = join(home, '.model-credentials.lock')
  const lock = await open(lockPath, 'wx', 0o600).catch(error => {
    if (hasCode(error, 'EEXIST')) throw new ModelCredentialError('配置正在更新，请稍后重试。')
    throw error
  })
  try {
    const { settings, credentials, refs } = await readLocalFiles(home)
    const remaining = { ...settings }
    const exists = Object.hasOwn(remaining, provider)
    if (exists && edit.action === 'add') throw new ModelCredentialError('该供应商已配置，请刷新页面后修改。')
    if (!exists && edit.action !== 'add') throw new ModelCredentialError('该供应商尚未配置，请刷新页面。')
    const before = exists ? remaining[provider] : undefined
    const previousRef = reference(before)
    delete remaining[provider]

    async function publish(next: Record<string, unknown>, cleanup?: string) {
      await writeDocument(home, 'settings.json', next, settings !== undefined)
      if (cleanup !== undefined && Object.hasOwn(refs, cleanup) && !isReferenced(next, cleanup)) {
        const updated = { ...refs }
        delete updated[cleanup]
        try { await writeDocument(home, '.credentials.json', { ...credentials, refs: updated }, true) }
        catch (error) {
          await writeDocument(home, 'settings.json', settings, true)
          throw error
        }
      }
    }
    if (edit.action === 'delete') {
      await publish(remaining, previousRef)
      return
    }

    let connection: ReturnType<typeof parseProviderSettings>
    try { connection = parseProviderSettings(edit.connection, provider) }
    catch (error) { throw new ModelCredentialError(error instanceof Error ? error.message : '模型配置不完整。') }
    const { baseURL, model, credentialRef } = connection
    const renamed = previousRef !== credentialRef
    if ((renamed || edit.apiKey !== undefined) && isReferenced(remaining, credentialRef)) {
      throw new ModelCredentialError('该凭据引用已供其他供应商使用，请使用独立的凭据引用。')
    }
    if (renamed && Object.hasOwn(refs, credentialRef) && hasCredential(refs[credentialRef])) {
      throw new ModelCredentialError('已有同名加密凭据，请使用其他凭据引用。')
    }
    const next = { ...settings, [provider]: { ...(typeof before === 'object' && before !== null ? before : {}), baseURL, model, credentialRef } }
    const updated: Record<string, string> = Object.assign(Object.create(null), refs)
    if (edit.apiKey !== undefined) {
      const key = await encryptionKey(home, refs)
      if (!/^[a-f0-9]{64}$/i.test(key)) throw new ModelCredentialError('本机加密密钥无效，请检查 .encryption-key。')
      updated[credentialRef] = encryptSecret(edit.apiKey, key)
    } else if (renamed && previousRef && Object.hasOwn(refs, previousRef)) {
      updated[credentialRef] = refs[previousRef]
    }
    const previous = Object.hasOwn(refs, credentialRef) ? refs[credentialRef] : undefined
    const changesKey = updated[credentialRef] !== previous
    if (changesKey) await writeDocument(home, '.credentials.json', { ...credentials, refs: updated }, credentials !== undefined)
    let published = false
    try {
      await publish(next)
      published = true
      if (renamed && previousRef && Object.hasOwn(updated, previousRef) && !isReferenced(next, previousRef)) {
        delete updated[previousRef]
        await writeDocument(home, '.credentials.json', { ...credentials, refs: updated }, true)
      }
    }
    catch (error) {
      if (published) await writeDocument(home, 'settings.json', settings, true)
      if (changesKey) {
        if (credentials) await writeDocument(home, '.credentials.json', credentials, true)
        else await unlink(join(home, '.credentials.json'))
      }
      throw error
    }
  } finally {
    try { await lock.close() } finally { await unlink(lockPath) }
  }
}
