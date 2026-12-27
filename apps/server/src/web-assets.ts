import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { z } from 'zod'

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

const strings = z.array(z.string()).default([])
const manifest = z.record(z.string(), z.object({
  file: z.string(), isEntry: z.boolean().optional(), imports: strings, dynamicImports: strings,
  css: strings, assets: strings,
}))
const types = new Map(Object.entries({
  js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif',
}))

/** 只加载入口可达的构建资源。请求时不再解析文件系统路径。 */
export async function loadAssets(version: string, base: string) {
  if (version !== 'new' && version !== 'legacy') throw new Error('--web 只允许 new 或 legacy')
  const legacy = version === 'legacy'
  const files = new Map<string, { body: Buffer; contentType: string }>()
  try {
    const root = await realpath(resolve(base, legacy ? 'web-legacy/dist' : 'web/dist'))
    async function read(file: string) {
      const path = await realpath(resolve(root, file))
      const local = relative(root, path)
      if (isAbsolute(local) || local.startsWith('..')) throw new Error('资源越界')
      return readFile(path)
    }
    if (legacy) {
      for (const [route, [file, contentType]] of assets) files.set(route, { body: await read(file), contentType })
    } else {
      const body = await read('index.html')
      const chunks = manifest.parse(JSON.parse((await read('.vite/manifest.json')).toString()))
      const entry = chunks['index.html']
      if (!entry?.isEntry) throw new Error('缺少 Vite 入口')
      async function asset(file: string, kind: string) {
        const match = /^assets\/[\w.-]+-[\w-]{8,}\.([a-z]+)$/.exec(file)
        const contentType = match && types.get(match[1])
        if (!contentType?.startsWith(kind)) throw new Error('非法资源路径或类型')
        if (!files.has('/' + file)) files.set('/' + file, { body: await read(file), contentType })
      }
      const pending = new Set(['index.html'])
      for (const key of pending) {
        if (!Object.hasOwn(chunks, key)) throw new Error('清单缺少分块')
        const chunk = chunks[key]
        await asset(chunk.file, 'text/javascript')
        for (const file of chunk.css) await asset(file, 'text/css')
        for (const file of chunk.assets) await asset(file, 'image/')
        for (const ref of [...chunk.imports, ...chunk.dynamicImports]) pending.add(ref)
      }
      // 校验 Vite 生成的外部引用，避免混合部署时把 JS 当成样式或漏载入口。
      const styles = new Set(entry.css.map(file => '/' + file))
      let foundEntry = false
      for (const [tag, name] of body.toString().matchAll(/<(script|link)\b[^>]*>/gi)) {
        const script = name.toLowerCase() === 'script'
        const url = (script ? /\ssrc=["']([^"']+)["']/i : /\shref=["']([^"']+)["']/i).exec(tag)?.[1]
        const rel = /\srel=["']([^"']+)["']/i.exec(tag)?.[1]
        const expected = script || rel === 'modulepreload' ? 'text/javascript'
          : rel === 'stylesheet' ? 'text/css' : 'image/'
        if (!url || !files.get(url)?.contentType.startsWith(expected)) throw new Error('入口引用无效')
        if (script && url === '/' + entry.file) foundEntry = true
        if (rel === 'stylesheet') styles.delete(url)
      }
      if (!foundEntry || styles.size) throw new Error('入口与清单不一致')
      for (const route of ['/', '/workbench']) files.set(route, { body, contentType: 'text/html' })
    }
  } catch (cause) {
    throw new Error('请检查浏览器构建产物并运行 pnpm run build:web' + (legacy ? '-legacy' : ''), { cause })
  }
  return (path: string) => files.get(legacy && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(path) && (worldPage.test(path) || ['/create-world', '/tasks', '/settings'].includes(path))
    ? '/workspace.html' : path)
}
