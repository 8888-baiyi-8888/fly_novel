import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isPathUnder } from '@fly-novel/fs-sandbox'
import { handleModelCredentialsApi, handleStorageApi, handleWorldApi, isWorldApi, json } from './world-api.js'
import { WebWorldInitialization } from './world-initialization.js'
import { loadWebConfig } from './config.js'
import { ManagedWorldStorage } from './world-storage.js'
import { WebStoryRuns } from './story-runs/index.js'
import { WebNovels } from './novels/index.js'
import { StorageError, WebStorage, type StorageRoots } from './storage-settings.js'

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
  ['/api/storage.js', ['api/storage.js', 'text/javascript']],
  ['/api/model-credentials.js', ['api/model-credentials.js', 'text/javascript']],
  ['/pages/platform/settings/model-credentials.js', ['pages/platform/settings/model-credentials.js', 'text/javascript']],
  ['/pages/platform/settings/index.js', ['pages/platform/settings/index.js', 'text/javascript']],
  ['/pages/platform/settings/styles.css', ['pages/platform/settings/styles.css', 'text/css']],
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
  const config = await loadWebConfig(values.config)
  const absolute = (path?: string) => path === undefined ? undefined : resolve(path)
  const storage = await WebStorage.load(resolve(values.config ? values.config + '.storage.json' : '.fly-novel/web-storage.local.json'),
    resolve('data'), { worlds: absolute(values['world-root']), stories: absolute(values['story-root']), novels: absolute(values['novel-root']) })
  const { worlds, stories, novels } = storage.roots
  for (const [left, right] of [[stories, worlds], [novels, worlds], [novels, stories]]) {
    if (await isPathUnder(left, right) || await isPathUnder(right, left)) throw new Error('世界、演绎和小说受管目录不得重叠')
  }
  function openWorkspace(roots: StorageRoots) {
    const stories = new WebStoryRuns(roots.stories, storyTimeout)
    return {
      stories,
      initialization: new WebWorldInitialization(new ManagedWorldStorage(roots.worlds), { generate: generation, discuss: discussion }),
      novels: new WebNovels(roots.novels, config.novels, stories, novelTimeout),
    }
  }
  let workspace = openWorkspace(storage.roots)
  let activeRequests = 0
  let changing: Promise<void> | undefined
  const close = (state: typeof workspace) => Promise.all([state.initialization.close(), state.stories.close(), state.novels.close()])
  async function change(path: string, action: 'move' | 'open') {
    const current = workspace
    if (changing || activeRequests || current.initialization.busy || current.stories.busy || current.novels.busy) {
      throw new StorageError('当前工作区正在读写或运行任务，请稍后再试。')
    }
    changing = storage.change(path, action).then(async roots => {
      workspace = openWorkspace(roots)
      await close(current)
    })
    try { await changing }
    finally { changing = undefined }
  }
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
    if (path === '/api/settings/model-credentials') {
      void handleModelCredentialsApi(request, response)
      return
    }
    if (path === '/api/settings/storage') {
      void handleStorageApi(request, response, storage, change)
      return
    }
    if (isWorldApi(path)) {
      if (changing) return json(response, 503, { error: '正在切换数据目录，请稍后重试。' })
      activeRequests++
      void handleWorldApi(request, response, path, config.worlds, workspace.initialization, workspace.stories, workspace.novels,
        () => storage.markCurrent()).finally(() => { activeRequests-- })
      return
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end()
      return
    }
    const file = files.get(worldPage.test(path) || path === '/create-world' || path === '/tasks' || path === '/settings' ? '/workspace.html' : path)
    if (file) response.writeHead(200, { 'Content-Type': `${file.contentType}; charset=utf-8` }).end(file.body)
    else response.writeHead(404).end()
  })
  server.listen(port, host)
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法读取 Web 服务端口')
  const authority = `${host}:${address.port}`
  console.log(`Fly Novel Web http://${authority}/`)
  const stop = () => {
    server.close()
    void (changing ?? Promise.resolve()).then(() => close(workspace), () => close(workspace))
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
