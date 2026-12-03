import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { listWorlds, loadWorldBindings } from './world-list.js'
import { openWorldResources } from './world-resources.js'

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/workspace.html', ['workspace.html', 'text/html']],
  ['/app/index.js', ['app/index.js', 'text/javascript']],
  ['/app/world.js', ['app/world.js', 'text/javascript']],
  ['/app/routes.js', ['app/routes.js', 'text/javascript']],
  ['/api/index.js', ['api/index.js', 'text/javascript']],
  ['/pages/platform/world-list/index.js', ['pages/platform/world-list/index.js', 'text/javascript']],
  ['/pages/platform/world-list/styles.css', ['pages/platform/world-list/styles.css', 'text/css']],
  ['/pages/world/styles.css', ['pages/world/styles.css', 'text/css']],
  ['/pages/world/overview/index.js', ['pages/world/overview/index.js', 'text/javascript']],
  ['/pages/world/resources/index.js', ['pages/world/resources/index.js', 'text/javascript']],
] as const)

const worldPage = /^\/worlds\/[^/]+(?:\/resources(?:\/[^/]+)?)?\/?$/
const worldApi = /^\/api\/worlds\/([^/]+)(?:\/resources\/([^/]+))?\/?$/

function json(response: ServerResponse, status: number, data: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data))
}

async function main() {
  const { values } = parseArgs({ options: {
    config: { type: 'string' },
    port: { type: 'string', default: '4310' },
  } })
  const port = Number(values.port)
  if (!/^\d+$/.test(values.port) || port > 65535) throw new Error('端口必须为 0 到 65535 的整数')
  const bindings = values.config === undefined ? [] : await loadWorldBindings(values.config)
  const dist = resolve(__dirname, '../../../clients/web/dist')
  const files = new Map<string, { body: Buffer; contentType: string }>()
  try {
    for (const [route, [file, contentType]] of assets) {
      files.set(route, { body: await readFile(resolve(dist, file)), contentType })
    }
  } catch (cause) {
    throw new Error('无法读取浏览器构建产物，请先运行 pnpm run build:web', { cause })
  }
  const host = '127.0.0.1'
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.headers.host !== authority) {
      response.writeHead(403).end()
      return
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end()
      return
    }
    const path = request.url?.split('?')[0] ?? ''
    const api = worldApi.exec(path)
    if (path === '/api/worlds' || api) {
      void (async () => {
        if (!api) return json(response, 200, await listWorlds(bindings))
        let worldId: string
        let resourceId: string | undefined
        try {
          worldId = decodeURIComponent(api[1])
          resourceId = api[2] === undefined ? undefined : decodeURIComponent(api[2])
        } catch {
          return json(response, 400, { error: '链接中的标识格式无效。' })
        }
        const workspace = await openWorldResources(bindings, worldId)
        if (!workspace) return json(response, 404, { error: '找不到该世界，或该世界当前没有可读取的绑定。' })
        if (resourceId === undefined) return json(response, 200, workspace.catalog)
        const resource = workspace.resources.get(resourceId)
        if (!resource) return json(response, 404, { error: '当前世界的交付中找不到这份资料。' })
        json(response, 200, resource)
      })().catch(error => {
        console.error(error)
        json(response, 500, { error: '世界资料暂时无法读取，请重试。' })
      })
      return
    }
    const file = files.get(worldPage.test(path) ? '/workspace.html' : path)
    if (file) response.writeHead(200, { 'Content-Type': `${file.contentType}; charset=utf-8` }).end(file.body)
    else response.writeHead(404).end()
  })
  server.listen(port, host)
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法读取 Web 服务端口')
  const authority = `${host}:${address.port}`
  console.log(`Fly Novel Web http://${authority}/`)
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
