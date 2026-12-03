import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { listWorlds, loadWorldBindings } from './world-list.js'

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app/index.js', ['app/index.js', 'text/javascript']],
  ['/api/index.js', ['api/index.js', 'text/javascript']],
  ['/pages/platform/world-list/index.js', ['pages/platform/world-list/index.js', 'text/javascript']],
  ['/pages/platform/world-list/styles.css', ['pages/platform/world-list/styles.css', 'text/css']],
] as const)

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
    if (path === '/api/worlds') {
      void listWorlds(bindings).then(result => {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(result))
      }).catch(error => {
        console.error(error)
        response.writeHead(500).end()
      })
      return
    }
    const file = files.get(path)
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
