import { readWorldApi } from './index.js'

interface Connection {
  baseURL: string
  model: string
  credentialRef: string
}

export interface ModelProvider {
  provider: string
  status: 'new' | 'missing' | 'configured' | 'invalid'
  connection?: Connection
}

const endpoint = '/api/settings/model-credentials'

function isProvider(value: unknown): value is ModelProvider {
  return typeof value === 'object' && value !== null && 'provider' in value && typeof value.provider === 'string' &&
    'status' in value && (value.status === 'new' || value.status === 'missing' || value.status === 'configured' || value.status === 'invalid') &&
    (!('connection' in value) || isConnection(value.connection))
}

function isConnection(value: unknown): value is Connection {
  return typeof value === 'object' && value !== null && 'baseURL' in value && typeof value.baseURL === 'string' &&
    'model' in value && typeof value.model === 'string' && 'credentialRef' in value && typeof value.credentialRef === 'string'
}

export async function listModelProviders(signal: AbortSignal): Promise<ModelProvider[]> {
  const value = await readWorldApi(endpoint, signal)
  if (!value || typeof value !== 'object' || !('providers' in value) || !Array.isArray(value.providers) || !value.providers.every(isProvider)) {
    throw new Error('无法读取模型供应商配置。')
  }
  return value.providers
}

export async function changeModelProvider(provider: string, edit: { action: 'add' | 'edit'; apiKey?: string; connection: Connection }
  | { action: 'delete' }, signal: AbortSignal): Promise<ModelProvider> {
  const value = await readWorldApi(endpoint, signal, { provider, ...edit })
  if (!isProvider(value) || value.provider !== provider) throw new Error('无法读取更新后的供应商配置。')
  return value
}
