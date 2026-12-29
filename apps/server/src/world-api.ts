import type { WorldList, WorldCatalog, WorldResource, DeliverySummary, DeliveryDetail } from '@fly-novel/contracts'
import { chapterActionSchema, createNovelSchema, novelAvailability } from './novel-action.js'
import { storyActionSchema } from './story-action.js'
import { actionSchema } from './world-action.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import {
  type WorldBinding,
  InitializationConflict,
  WorldConflict,
  planetSchema,
  recommendPlanet,
  type WebWorldInitialization,
  listWorlds,
  projectWorldResources,
  findWorldDeliveries,
  StoryRunError,
  type WebStoryRuns,
  createStoryRunSchema,
  NovelBindingError,
  manualNovelSchema,
  profileSchema,
  type WebNovels,
  ChapterBatchError,
  StorageError,
  type WebStorage,
} from '@fly-novel/workbench'
import { chapterBody, manualChapterTitle, ChapterRevisionConflict, ProfileConflict } from '@fly-novel/novel-writing'
import { listWebTasks } from './tasks.js'
import { ModelCredentialError, readModelCredentials, changeModelCredential } from '@fly-novel/config'
import { registeredModelProviders } from '@fly-novel/agents'

const storageAction = z.object({ action: z.enum(['inspect', 'move', 'open']), path: z.string().trim().min(1).max(4096) }).strict()
const worldApi = /^\/api\/worlds\/([^/]+)(?:\/(idea|resources|initialization|deliveries|story-runs|novels)(?:\/([^/]+))?)?(?:\/(chapters|drafts|batches)(?:\/([^/]+))?)?\/?$/
const preparationSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('prepare'), chapterCount: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('cancel') }).strict(),
])
const batchActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('advance') }).strict(),
  z.object({ action: z.literal('cancel') }).strict(),
  z.object({ action: z.literal('confirm'), protagonistIds: z.array(z.uuid()).min(1).optional(),
    style: z.string().min(1).optional() }).strict().refine(input => input.protagonistIds !== undefined || input.style !== undefined),
])
const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  idea: z.string().trim().max(12000).optional(),
  id: z.uuidv4().optional(),
  appearance: planetSchema.optional(),
}).strict()

export function isWorldApi(path: string): boolean {
  return path === '/api/planet-recommendations' || path === '/api/worlds' || path === '/api/tasks' || worldApi.test(path)
}

export function json(response: ServerResponse, status: number, data: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data))
}

async function body(request: IncomingMessage, limit = 128 * 1024): Promise<unknown> {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new RequestError(415, '请求必须使用 JSON。')
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    length += chunk.length
    if (length > limit) { request.resume(); throw new RequestError(413, `请求内容过长，JSON 请求体最多 ${limit} 字节。`) }
    chunks.push(chunk)
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) }
  catch { throw new RequestError(400, '请求内容格式无效。') }
}

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

const modelKey = z.string().trim().min(1).max(4096).regex(/^[!-~]+$/)
const modelConnection = z.object({
  baseURL: z.string().trim().min(1).max(2048), model: z.string().trim().min(1).max(256),
  credentialRef: z.string().trim().min(1).max(128).refine(value => !/[\x00-\x1f\x7f]/.test(value)),
}).strict()
const modelCredentialInput = z.discriminatedUnion('action', [
  z.object({ provider: z.string(), action: z.literal('add'), apiKey: modelKey, connection: modelConnection }).strict(),
  z.object({ provider: z.string(), action: z.literal('edit'), apiKey: modelKey.optional(), connection: modelConnection }).strict(),
  z.object({ provider: z.string(), action: z.literal('delete') }).strict(),
])

export async function handleModelCredentialsApi(request: IncomingMessage, response: ServerResponse) {
  try {
    const providers = registeredModelProviders()
    if (request.method === 'GET') return json(response, 200, { providers: await readModelCredentials(providers) })
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST')
      throw new RequestError(405, '该入口不接受此请求方法。')
    }
    if (request.headers.origin !== 'http://' + request.headers.host) throw new RequestError(403, '请从当前设置页保存 API Key。')
    const input = modelCredentialInput.safeParse(await body(request))
    if (!input.success) throw new RequestError(400, '请填写有效的模型配置和 API Key。')
    const { provider, ...edit } = input.data
    if (!providers.includes(provider)) throw new RequestError(400, '该供应商的适配器尚未注册。')
    await changeModelCredential(provider, edit)
    const [updated] = await readModelCredentials([provider])
    return json(response, 200, updated)
  } catch (error) {
    if (error instanceof RequestError) return json(response, error.status, { error: error.message })
    if (error instanceof ModelCredentialError) return json(response, 409, { error: error.message })
    return json(response, 500, { error: '无法读取或保存本机模型配置，请检查 .fly-novel 中的配置文件和写入权限。' })
  }
}

export async function handleStorageApi(request: IncomingMessage, response: ServerResponse, storage: WebStorage,
  change: (path: string, action: 'move' | 'open') => Promise<void>) {
  try {
    if (request.method === 'GET') return json(response, 200, storage.info)
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST')
      throw new RequestError(405, '该入口不接受此请求方法。')
    }
    if (request.headers.origin !== `http://${request.headers.host}`) throw new RequestError(403, '请从当前设置页发起操作。')
    const input = storageAction.safeParse(await body(request))
    if (!input.success) throw new RequestError(400, '请输入有效的数据目录路径。')
    const { path, action } = input.data
    if (action === 'inspect') return json(response, 200, await storage.inspect(path))
    await change(path, action)
    return json(response, 200, storage.info)
  } catch (error) {
    if (error instanceof RequestError) return json(response, error.status, { error: error.message })
    if (error instanceof StorageError) return json(response, 409, { error: error.message })
    console.error('数据目录操作失败', error)
    json(response, 500, { error: '无法完成目录操作，请检查路径、磁盘空间和写入权限。' })
  }
}

async function handle(request: IncomingMessage, response: ServerResponse, path: string, bindings: WorldBinding[], initialization: WebWorldInitialization, storyRuns: WebStoryRuns, novels: WebNovels, markStorage: () => Promise<void>, scope?: string) {
  const { storage } = initialization
  if (path === '/api/tasks') {
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET')
      throw new RequestError(405, '该入口不接受此请求方法。')
    }
    return json(response, 200, await listWebTasks(bindings, initialization, storyRuns, novels, scope))
  }
  if (path === '/api/planet-recommendations') {
    if (request.method !== 'POST') throw new RequestError(405, '请使用 POST 请求推荐。')
    if (request.headers.origin !== 'http://' + request.headers.host) throw new RequestError(403, '请从当前工作台发起推荐。')
    const data = z.strictObject({ name: z.string().trim().max(120), idea: z.string().trim().max(12000) }).safeParse(await body(request))
    if (!data.success || !(data.data.name || data.data.idea)) throw new RequestError(400, '请先填写世界名称或构想。')
    const controller = new AbortController()
    const abort = () => controller.abort()
    response.once('close', abort)
    try {
      const style = await recommendPlanet(data.data, AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]))
      return json(response, 200, style)
    } catch {
      if (!response.destroyed) throw new RequestError(503, '推荐不可用，请检查模型配置、凭据或稍后再试。仍可手动调整并创建。')
      return
    } finally { response.off('close', abort) }
  }
  const route = worldApi.exec(path)
  const subpage = route?.[2]
  const allowPost = !route || (subpage === 'idea' && !route[3]) || subpage === 'story-runs' || (subpage === 'novels' && route[3] !== 'new') ||
    (subpage === 'initialization' && (!route[3] || route[3] === 'cancel'))
  if (request.method !== 'GET' && (request.method !== 'POST' || !allowPost)) {
    response.setHeader('Allow', allowPost ? 'GET, POST' : 'GET')
    throw new RequestError(405, '该入口不接受此请求方法。')
  }
  if (request.method === 'POST' && request.headers.origin !== undefined && request.headers.origin !== `http://${request.headers.host}`) {
    throw new RequestError(403, '请从当前 Web 工作台发起操作。')
  }
  if (!route) {
    if (request.method === 'POST') {
      const data = createSchema.safeParse(await body(request, 384 * 1024))
      if (!data.success) throw new RequestError(400, '请检查世界名称（1 至 120 字）、构想或外观参数。')
      await markStorage()
      const world = await storage.create(data.data.name, data.data.idea, data.data.id, data.data.appearance)
      return json(response, 201, { id: world.id })
    }
    const external = await listWorlds(bindings)
    const managed = await storage.summaries()
    const ids = new Set(managed.worlds.map(world => world.id))
    return json(response, 200, { worlds: [...managed.worlds.map(world => ({ ...world, initializing: initialization.running(world.id) })),
      ...external.worlds.filter(world => !ids.has(world.id))],
      issues: [...managed.issues, ...external.issues] } satisfies WorldList)
  }
  let worldId: string
  let recordId: string | undefined
  const novelSection = route[4]
  let itemId: string | undefined
  try {
    worldId = decodeURIComponent(route[1])
    recordId = route[3] === undefined ? undefined : decodeURIComponent(route[3])
    itemId = route[5] === undefined ? undefined : decodeURIComponent(route[5])
  } catch {
    throw new RequestError(400, '链接中的标识格式无效。')
  }
  if (novelSection && (subpage !== 'novels' || !recordId || recordId === 'new')) {
    throw new RequestError(404, '找不到对应的小说入口。')
  }
  if (subpage === 'idea') {
    if (recordId || request.method !== 'POST') throw new RequestError(405, '请使用 POST 补录构想。')
    const data = z.object({ idea: z.string().trim().min(1).max(12000) }).strict().safeParse(await body(request))
    if (!data.success) throw new RequestError(400, '请填写有效的世界构想。')
    const value = await storage.supplyIdea(worldId, data.data.idea)
    return json(response, 200, { id: value.id })
  }
  if (subpage === 'novels') {
    if (recordId === 'new') {
      const sources = await novels.sources(worldId)
      if (!sources.length && !await findWorldDeliveries(storage, bindings, worldId)) throw new RequestError(404, '找不到有可用素材的世界。')
      return json(response, 200, sources)
    }
    if (recordId) {
      const novel = await novels.get(worldId, recordId)
      if (!novel) throw new RequestError(404, '当前世界没有这本小说。')
      if (novelSection === 'drafts') {
        if (!itemId || !z.uuid().safeParse(itemId).success) throw new RequestError(404, '请指定目标章节。')
        if (!scope || request.headers['x-fly-workspace'] !== scope) throw new RequestError(409, '请在当前工作区重新打开稿件。')
        if (!await storage.get(worldId) && !(await listWorlds(bindings)).worlds.some(world => world.id === worldId)) {
          throw new RequestError(404, '找不到所属世界。')
        }
        if (request.method === 'GET') return json(response, 200, await novels.readDraft(novel, itemId))
        const input = z.strictObject({
          worldId: z.literal(worldId), novelId: z.literal(recordId), id: z.literal(itemId),
          requestId: z.uuidv4(), baseRevision: z.int().nonnegative(), title: manualChapterTitle,
          body: chapterBody,
        }).safeParse(await body(request, 2 * 1024 * 1024))
        if (!input.success) throw new RequestError(400, '请核对章节归属、请求标识、基础修订、标题和正文。')
        return json(response, 200, await novels.syncDraft(novel, input.data))
      }
      if (novelSection === 'chapters' && !itemId) {
        if (request.method === 'GET') return json(response, 200, await novels.directory(novel))
        if (!scope || request.headers['x-fly-workspace'] !== scope) throw new RequestError(409, '数据目录已变更，请重新打开作品。')
        const input = z.strictObject({ id: z.uuidv4(), novelId: z.literal(recordId), title: manualChapterTitle }).safeParse(await body(request))
        if (!input.success) throw new RequestError(400, '请核对作品、请求标识和 1 至 65 个字符的单行章节标题。')
        if (!await storage.get(worldId) && !(await listWorlds(bindings)).worlds.some(world => world.id === worldId)) {
          throw new RequestError(404, '找不到所属世界。')
        }
        return json(response, 201, await novels.appendBlank(novel, input.data))
      }
      if (novelSection === 'chapters' && itemId) {
        if (scope && request.headers['x-fly-workspace'] !== scope) throw new RequestError(409, '请在当前工作区重新打开稿件。')
        const chapter = await novels.chapter(novel, itemId)
        if (!chapter) throw new RequestError(404, '当前小说没有这一章。')
        if (request.method === 'POST') {
          const input = chapterActionSchema.safeParse(await body(request))
          if (!input.success) throw new RequestError(400, '章稿操作需要有效的版本，保存时须提供正文。')
          if (scope && input.data.action === 'save') throw new RequestError(409, '请通过草稿同步入口提交基础修订。')
          if ('version' in input.data && input.data.version !== chapter.version) throw new ChapterRevisionConflict('当前章节已更新，请保留修改并重新打开最新稿件。')
          await novels.chapterAction(novel, itemId, input.data)
          if (input.data.action !== 'save') return json(response, 202, { accepted: true })
          return json(response, 200, await novels.chapter(novel, itemId))
        }
        return json(response, 200, chapter)
      }
      if (novelSection === 'batches') {
        const context = await novels.batchContext(novel)
        const batches = novels.batches
        if (!itemId) {
          if (request.method === 'GET') return json(response, 200, await batches.history(context))
          const input = preparationSchema.safeParse(await body(request))
          if (!input.success) throw new RequestError(400, '请选择有效章数。')
          if (input.data.action === 'cancel') batches.cancel(context)
          else batches.prepare(context, input.data.chapterCount)
          return json(response, 202, {})
        }
        const detail = await batches.detail(context, itemId)
        if (!detail) throw new RequestError(404, '当前小说没有这个批次。')
        if (request.method === 'GET') return json(response, 200, detail)
        const input = batchActionSchema.safeParse(await body(request))
        if (!input.success) throw new RequestError(400, '批次操作或确认选项无效。')
        if (input.data.action === 'confirm') {
          const { protagonistIds, style } = input.data
          await batches.confirm(context, itemId, { protagonistIds, style })
          return json(response, 200, {})
        }
        if (input.data.action === 'cancel') batches.cancel(context, itemId)
        else await batches.advance(context, itemId)
        return json(response, 202, {})
      }
      if (request.method === 'GET') {
        const detail = await novels.detail(novel)
        return json(response, 200, { ...detail, availability: await novelAvailability(detail) })
      }
      const action = await body(request)
      const profile = profileSchema.extend({ action: z.literal('save-profile') }).safeParse(action)
      if (profile.success) {
        if (!scope || request.headers['x-fly-workspace'] !== scope) throw new RequestError(409, '数据目录已变更，请重新打开作品。')
        if (!await storage.get(worldId) && !(await listWorlds(bindings)).worlds.some(world => world.id === worldId)) {
          throw new RequestError(404, '找不到所属世界。')
        }
        const { title, synopsis, version } = profile.data
        await novels.saveProfile(novel, { title, synopsis, version })
        return json(response, 200, { id: recordId, worldId })
      }
      const retry = z.object({ action: z.literal('retry') }).strict().safeParse(action)
      if (!retry.success) throw new RequestError(400, '小说操作无效。')
      if (!novels.start(novel)) throw new RequestError(409, '当前小说不可重新创建或已有操作运行。')
      return json(response, 202, {})
    }
    if (request.method === 'POST') {
      const data = await body(request)
      if (data && typeof data === 'object' && 'title' in data) {
        if (!scope || request.headers['x-fly-workspace'] !== scope) throw new RequestError(409, '请在当前工作区重新打开书架。')
        const input = manualNovelSchema.safeParse(data)
        if (!input.success) throw new RequestError(400, '请提供有效的创建标识和 1 至 48 个字符的单行小说名称。')
        if (!await storage.get(worldId) && !(await listWorlds(bindings)).worlds.some(world => world.id === worldId)) {
          throw new RequestError(404, '找不到当前世界，请重新选择。')
        }
        await markStorage()
        const id = await novels.createManual(worldId, input.data)
        return json(response, 201, { id, worldId })
      }
      const input = createNovelSchema.safeParse(data)
      if (!input.success) throw new RequestError(400, '请选择交付和已结算演绎，并确认素材绑定。')
      await markStorage()
      return json(response, 201, { id: await novels.create(worldId, input.data) })
    }
    const items = await novels.list(worldId)
    if (!items.length && !await findWorldDeliveries(storage, bindings, worldId)) throw new RequestError(404, '找不到该世界。')
    return json(response, 200, items)
  }
  if (subpage === 'story-runs' && recordId) {
    const run = await storyRuns.get(worldId, recordId)
    if (!run) throw new RequestError(404, '当前世界没有这次演绎。')
    if (request.method === 'GET') return json(response, 200, await storyRuns.detail(run))
    const input = await body(request)
    if (typeof input === 'object' && input !== null && 'action' in input && input.action === 'pause') {
      if (!storyRuns.cancel(recordId)) throw new RequestError(409, '当前没有可暂停的演绎操作。')
    } else {
      const action = storyActionSchema.safeParse(input)
      if (!action.success) throw new RequestError(400, '演绎操作或审阅选择无效。')
      if (!storyRuns.start(run, action.data)) throw new RequestError(409, '已有演绎操作正在运行。')
    }
    return json(response, 202, {})
  }
  if (subpage === 'initialization') {
    const managed = await storage.get(worldId)
    if (!managed) throw new RequestError(404, '找不到可写的世界初始化工作区。')
    if (request.method === 'GET' && !recordId) return json(response, 200, await initialization.state(managed))
    if (request.method === 'POST' && recordId === 'cancel') {
      if (!initialization.cancel(worldId)) throw new RequestError(409, '当前没有可取消的操作。')
      return json(response, 202, {})
    }
    if (request.method === 'POST' && !recordId) {
      const data = actionSchema.safeParse(await body(request))
      if (!data.success) throw new RequestError(400, '操作缺少有效的输入或确认项。')
      if (!initialization.start(managed, data.data)) throw new RequestError(409, '已有操作正在运行。')
      return json(response, 202, {})
    }
    throw new RequestError(404, '找不到初始化操作。')
  }
  const existingRuns = subpage === 'story-runs' && request.method === 'GET' ? await storyRuns.list(worldId) : undefined
  if (existingRuns?.length) return json(response, 200, existingRuns)
  const workspace = await findWorldDeliveries(storage, bindings, worldId)
  if (!workspace) throw new RequestError(404, '找不到该世界，或该世界当前没有可读取的绑定。')
  const { world, deliveries } = workspace
  if (subpage === 'story-runs') {
    if (existingRuns) return json(response, 200, existingRuns)
    const input = createStoryRunSchema.safeParse(await body(request))
    if (!input.success) throw new RequestError(400, '请填写有效的演绎名称、任务和交付版本。')
    const selected = deliveries.find(delivery => delivery.id === input.data.deliveryId)
    if (!selected) throw new RequestError(404, '当前世界没有这份交付。')
    await markStorage()
    return json(response, 201, { id: await storyRuns.create(worldId, input.data, selected) })
  }
  if (subpage === 'deliveries') {
    const summarize = (delivery: typeof deliveries[number]): DeliverySummary => ({
      id: delivery.id, createdAt: delivery.createdAt, resourceCount: delivery.artifacts.length,
    })
    if (!recordId) return json(response, 200, deliveries.map(summarize))
    const delivery = deliveries.find(item => item.id === recordId)
    if (!delivery) throw new RequestError(404, '当前世界没有这份交付。')
    const artifacts = delivery.artifacts.map(({ target, content }) => ({
      title: target.kind === 'file' ? target.path : ('id' in target ? `${target.kind} · ${target.id}` : target.kind), content,
    }))
    return json(response, 200, { ...summarize(delivery), artifacts } satisfies DeliveryDetail)
  }
  const resources = projectWorldResources(world, deliveries[0])
  if (!recordId) return json(response, 200, resources.catalog satisfies WorldCatalog)
  const resource = resources.resources.get(recordId)
  if (!resource) throw new RequestError(404, '当前世界的交付中找不到这份资料。')
  json(response, 200, resource satisfies WorldResource)
}

export async function handleWorldApi(request: IncomingMessage, response: ServerResponse, path: string,
  bindings: WorldBinding[], initialization: WebWorldInitialization, storyRuns: WebStoryRuns, novels: WebNovels, markStorage: () => Promise<void>, scope?: string): Promise<void> {
  try {
    await handle(request, response, path, bindings, initialization, storyRuns, novels, markStorage, scope)
  } catch (error) {
    if (error instanceof RequestError) json(response, error.status, { error: error.message })
    else if (error instanceof InitializationConflict || error instanceof WorldConflict) json(response, 409, { error: error.message })
    else if (error instanceof StoryRunError) json(response, 409, { error: error.message })
    else if (error instanceof NovelBindingError) json(response, 409, { error: error.message })
    else if (error instanceof ChapterBatchError) json(response, 409, { error: error.message })
    else if (error instanceof ChapterRevisionConflict || error instanceof ProfileConflict) json(response, 409, { error: error.message })
    else if (error instanceof StorageError) json(response, 409, { error: error.message })
    else {
      console.error(error)
      json(response, 500, { error: '世界工作区暂时无法读取，请查看服务终端。' })
    }
  }
}
