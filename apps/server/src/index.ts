import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { loadAssets } from './web-assets.js'
import { reserveWriter } from './writer.js'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { handleModelCredentialsApi, handleStorageApi, handleWorldApi, isWorldApi, json } from './world-api.js'
import { openWorkspaceServices, StorageError, WebStorage } from '@fly-novel/workbench'
import { loadWebConfig } from './config.js'

async function main() {
  const { values } = parseArgs({ options: {
    web: { type: 'string', default: 'legacy' },
    config: { type: 'string' },
    'world-root': { type: 'string' },
    'story-root': { type: 'string' },
    'novel-root': { type: 'string' },
    'novel-timeout-ms': { type: 'string', default: '600000' },
    'story-timeout-ms': { type: 'string', default: '1800000' },
    'generation-timeout-ms': { type: 'string', default: '7200000' },
    'discussion-timeout-ms': { type: 'string', default: '600000' },
    port: { type: 'string', default: '4310' },
  } })
  const port = Number(values.port)
  if (!/^\d+$/.test(values.port) || port > 65535) throw new Error('端口必须为 0 到 65535 的整数')
  const generation = Number(values['generation-timeout-ms'])
  const discussion = Number(values['discussion-timeout-ms'])
  const storyTimeout = Number(values['story-timeout-ms'])
  const novelTimeout = Number(values['novel-timeout-ms'])
  if ([generation, discussion, storyTimeout, novelTimeout].some(timeout => !Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647)) {
    throw new Error('后台运行超时必须为 1 到 2147483647 毫秒的整数')
  }
  const lookup = await loadAssets(values.web, resolve(__dirname, '../..'))
  const config = await loadWebConfig(values.config)
  const absolute = (path?: string) => path === undefined ? undefined : resolve(path)
  const storage = await WebStorage.load(resolve(values.config ? values.config + '.storage.json' : '.fly-novel/web-storage.local.json'),
    resolve('data'), { worlds: absolute(values['world-root']), stories: absolute(values['story-root']), novels: absolute(values['novel-root']) })
  let release = await reserveWriter(storage.roots)
  const external = config.novels.filter(novel => novel.writable).map(novel => novel.novelDirectory)
  const releaseBindings = await reserveWriter(external)
  const services = await openWorkspaceServices(storage, { novels: config.novels, generation, discussion, storyTimeout, novelTimeout })
  let activeRequests = 0
  let switching = false
  async function change(path: string, action: 'move' | 'open') {
    if (activeRequests || switching) throw new StorageError('当前工作区正在读写或运行任务，请稍后再试。')
    switching = true
    try {
      const target = await storage.inspect(path)
      if (target.action !== action) throw new StorageError('目标目录状态已变化，请重新检查。')
      const previous = storage.roots
      const next = await reserveWriter(storage.rootsAt(target.path))
      try { await services.change(target.path, action) }
      finally {
        if (storage.roots === previous) next()
        else { release(); release = next }
      }
    } finally { switching = false }
  }
  const workspaceScope = () => values.web === 'new' ? createHash('sha256').update(JSON.stringify([storage.roots, config.worlds, config.novels])).digest('hex') : undefined
  const host = '127.0.0.1'
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.headers.host !== authority) {
      response.writeHead(403).end()
      return
    }
    const path = request.url?.split('?')[0] ?? ''
    if (path === '/api/settings/model-credentials') {
      void handleModelCredentialsApi(request, response)
      return
    }
    if (path === '/api/settings/storage' || isWorldApi(path) || (path === '/api/workspace' && values.web === 'new')) {
      if (switching || services.changing) return json(response, 503, { error: '正在切换数据目录，请稍后重试。' })
      const scope = workspaceScope()
      if (scope) {
        response.setHeader('X-Fly-Workspace', scope)
        if (path === '/api/workspace') {
          if (request.method !== 'GET') return json(response, 405, { error: '请使用 GET。' })
          return json(response, 200, { scope })
        }
        const expected = request.headers['x-fly-workspace']
        if (expected !== undefined && expected !== scope) return json(response, 409, { error: '数据目录已切换，请返回星图重新选择。' })
      }
      if (path === '/api/settings/storage') {
        void handleStorageApi(request, response, storage, async (target, action) => {
          // 读取请求体时其他窗口可能已完成切换，在预留目标前再次核对来源。
          if (scope !== workspaceScope()) throw new StorageError('源目录已切换，请重新检查。')
          await change(target, action)
        })
        return
      }
      const workspace = services.current
      activeRequests++
      void handleWorldApi(request, response, path, config.worlds, workspace.initialization, workspace.stories, workspace.novels,
        () => storage.markCurrent(), scope).finally(() => { activeRequests-- })
      return
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end()
      return
    }
    const file = lookup(path)
    if (file) response.writeHead(200, { 'Content-Type': file.contentType.startsWith('text/')
      ? file.contentType + '; charset=utf-8' : file.contentType }).end(file.body)
    else response.writeHead(404).end()
  })
  server.listen(port, host)
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法读取 Web 服务端口')
  const authority = `${host}:${address.port}`
  console.log(`Fly Novel Web http://${authority}/`)
  const stop = () => {
    server.close(() => {
      void services.close().then(() => { release(); releaseBindings() })
    })
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
