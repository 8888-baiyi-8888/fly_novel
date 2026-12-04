import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isPathUnder } from '@fly-novel/fs-sandbox'
import { handleWorldApi, isWorldApi } from './world-api.js'
import { WebWorldInitialization } from './world-initialization.js'
import { loadWebConfig } from './config.js'
import { ManagedWorldStorage } from './world-storage.js'
import { WebStoryRuns } from './story-runs/index.js'
import { WebNovels } from './novels/index.js'

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/workspace.html', ['workspace.html', 'text/html']],
  ['/app/index.js', ['app/index.js', 'text/javascript']],
  ['/app/world.js', ['app/world.js', 'text/javascript']],
  ['/app/routes.js', ['app/routes.js', 'text/javascript']],
  ['/app/recent.js', ['app/recent.js', 'text/javascript']],
  ['/api/index.js', ['api/index.js', 'text/javascript']],
  ['/api/initialization.js', ['api/initialization.js', 'text/javascript']],
  ['/api/story-runs.js', ['api/story-runs.js', 'text/javascript']],
  ['/api/novels.js', ['api/novels.js', 'text/javascript']],
  ['/api/novel-batches.js', ['api/novel-batches.js', 'text/javascript']],
  ['/api/tasks.js', ['api/tasks.js', 'text/javascript']],
  ['/pages/platform/tasks/index.js', ['pages/platform/tasks/index.js', 'text/javascript']],
  ['/pages/platform/tasks/styles.css', ['pages/platform/tasks/styles.css', 'text/css']],
  ['/pages/platform/world-list/index.js', ['pages/platform/world-list/index.js', 'text/javascript']],
  ['/pages/platform/world-list/styles.css', ['pages/platform/world-list/styles.css', 'text/css']],
  ['/pages/world/styles.css', ['pages/world/styles.css', 'text/css']],
  ['/pages/world/overview/index.js', ['pages/world/overview/index.js', 'text/javascript']],
  ['/pages/world/resources/index.js', ['pages/world/resources/index.js', 'text/javascript']],
  ['/pages/world/initialization/index.js', ['pages/world/initialization/index.js', 'text/javascript']],
  ['/pages/world/deliveries/index.js', ['pages/world/deliveries/index.js', 'text/javascript']],
  ['/pages/world/delivery-review/index.js', ['pages/world/delivery-review/index.js', 'text/javascript']],
  ['/pages/world/delivery-detail/index.js', ['pages/world/delivery-detail/index.js', 'text/javascript']],
  ['/pages/world/story-runs/index.js', ['pages/world/story-runs/index.js', 'text/javascript']],
  ['/pages/world/story-run-create/index.js', ['pages/world/story-run-create/index.js', 'text/javascript']],
  ['/pages/world/story-run-detail/index.js', ['pages/world/story-run-detail/index.js', 'text/javascript']],
  ['/pages/world/novels/index.js', ['pages/world/novels/index.js', 'text/javascript']],
  ['/pages/world/novel-create/index.js', ['pages/world/novel-create/index.js', 'text/javascript']],
  ['/pages/novel/overview/index.js', ['pages/novel/overview/index.js', 'text/javascript']],
  ['/pages/novel/chapter-directory/index.js', ['pages/novel/chapter-directory/index.js', 'text/javascript']],
  ['/pages/novel/chapter-editor/index.js', ['pages/novel/chapter-editor/index.js', 'text/javascript']],
  ['/pages/novel/chapter-evaluation/index.js', ['pages/novel/chapter-evaluation/index.js', 'text/javascript']],
  ['/pages/novel/material-binding/index.js', ['pages/novel/material-binding/index.js', 'text/javascript']],
  ['/pages/novel/writing/index.js', ['pages/novel/writing/index.js', 'text/javascript']],
  ['/pages/novel/batch-history/index.js', ['pages/novel/batch-history/index.js', 'text/javascript']],
  ['/pages/novel/batch-detail/index.js', ['pages/novel/batch-detail/index.js', 'text/javascript']],
  ['/pages/novel/styles.css', ['pages/novel/styles.css', 'text/css']],
] as const)

const worldPage = /^\/worlds\/[^/]+(?:\/(?:resources|deliveries|story-runs)(?:\/[^/]+)?|\/(?:initialization|delivery-review)|\/novels(?:\/[^/]+(?:\/(?:materials|writing|batches(?:\/[^/]+)?|chapters(?:\/[^/]+(?:\/evaluation)?)?))?)?)?\/?$/

async function main() {
  const { values } = parseArgs({ options: {
    config: { type: 'string' },
    'world-root': { type: 'string', default: 'data/web-worlds' },
    'story-root': { type: 'string', default: 'data/web-story-runs' },
    'novel-root': { type: 'string', default: 'data/web-novels' },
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
  const storyRoot = resolve(values['story-root'])
  const worldRoot = resolve(values['world-root'])
  const novelRoot = resolve(values['novel-root'])
  for (const [left, right] of [[storyRoot, worldRoot], [novelRoot, worldRoot], [novelRoot, storyRoot]]) {
    if (await isPathUnder(left, right) || await isPathUnder(right, left)) throw new Error('世界、演绎和小说受管目录不得重叠')
  }
  const storyRuns = new WebStoryRuns(storyRoot, storyTimeout)
  const initialization = new WebWorldInitialization(new ManagedWorldStorage(worldRoot), { generate: generation, discuss: discussion })
  const config = await loadWebConfig(values.config)
  const novels = new WebNovels(novelRoot, config.novels, storyRuns, novelTimeout)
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
    const path = request.url?.split('?')[0] ?? ''
    if (isWorldApi(path)) {
      void handleWorldApi(request, response, path, config.worlds, initialization, storyRuns, novels)
      return
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end()
      return
    }
    const file = files.get(worldPage.test(path) || path === '/create-world' || path === '/tasks' ? '/workspace.html' : path)
    if (file) response.writeHead(200, { 'Content-Type': `${file.contentType}; charset=utf-8` }).end(file.body)
    else response.writeHead(404).end()
  })
  server.listen(port, host)
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法读取 Web 服务端口')
  const authority = `${host}:${address.port}`
  console.log(`Fly Novel Web http://${authority}/`)
  const stop = () => { server.close(); void Promise.all([initialization.close(), storyRuns.close(), novels.close()]) }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
