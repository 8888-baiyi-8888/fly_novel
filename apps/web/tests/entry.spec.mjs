import { expect, test } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('../../server/dist/index.js', import.meta.url))

async function start(cwd, web, config) {
  const args = config ? ['--config', config]
    : ['--world-root', 'worlds', '--story-root', 'stories', '--novel-root', 'novels']
  const child = spawn(process.execPath, [entry, '--web', web, '--port', '0', ...args],
  { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', text => { errors += text })
  const closed = once(child, 'close')
  const stop = async () => { child.kill(); await closed }
  const timeout = setTimeout(() => child.kill(), 30000)
  try {
    const base = await new Promise((resolve, reject) => {
      let output = ''
      child.stdout.on('data', chunk => {
        output += chunk
        const url = output.match(/http:\/\/127\.0\.0\.1:\d+\//)
        if (url) resolve(url[0])
      })
      closed.then(() => reject(new Error(errors || '启动失败')), reject)
    })
    return { base, stop }
  } finally { clearTimeout(timeout) }
}

async function withService(web, run) {
  const temp = fileURLToPath(new URL('../../../tmp/', import.meta.url))
  await mkdir(temp, { recursive: true })
  const cwd = await realpath(await mkdtemp(join(temp, 'fly-web-')))
  try {
    let service = await start(cwd, web)
    const restart = async () => {
      await service.stop()
      service = await start(cwd, web)
      return service.base
    }
    try { await run(service.base, cwd, restart) }
    finally { await service.stop() }
  } finally { await rm(cwd, { recursive: true, force: true }) }
}

function raw(base, path, host = new URL(base).host) {
  return new Promise((resolve, reject) => {
    get({ hostname: '127.0.0.1', port: new URL(base).port, path, headers: { host } }, response => {
      response.resume()
      resolve(response.statusCode)
    }).on('error', reject)
  })
}

test('新版正式入口、深链刷新及静态资源隔离', async ({ page, request }) => {
  await withService('new', async (base, cwd) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(base)
    await expect(page.getByRole('heading', {name: /世界星图/})).toBeVisible()
    await expect(page.getByText('创建你的第一个世界')).toBeVisible()
    await page.getByRole('button', { name: '创建世界' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', {name: '创建并定位'}).click()
    await expect(dialog.getByRole('alert')).toContainText('名称')
    await dialog.getByLabel('世界名称').fill('星落港')
    await dialog.getByRole('button', {name: '创建并定位'}).click()
    await expect(page.getByRole('complementary')).toContainText('未初始化')
    await page.getByRole('link', {name: '进入世界'}).click()
    await page.waitForURL('**/workbench?world=*')
    await page.reload()
    await expect(page.getByRole('heading')).toHaveText('星落港')
    await page.getByRole('link', {name: '返回星图'}).click()
    await page.getByRole('button', {name:'列表',exact:true}).click()
    await expect(page.getByRole('region',{name:'世界列表'})).toContainText('星落港')
    await page.getByLabel('搜索世界').fill('落港')
    await page.getByLabel('搜索世界').press('Enter')
    await expect(page.getByRole('complementary')).toContainText('星落港')
    expect(errors).toEqual([])
    for (const [selector, attr, type] of [['script', 'src', 'text/javascript'], ['link[rel=stylesheet]', 'href', 'text/css']]) {
      const url = await page.locator(selector).getAttribute(attr)
      const asset = await request.get(new URL(url, base).href)
      expect(asset.status()).toBe(200)
      expect(asset.headers()['content-type']).toContain(type)
      expect(asset.headers()['x-content-type-options']).toBe('nosniff')
    }
    for (const path of ['/unknown', '/workbench/other', '/app/index.js', '/api/index.js', '/.vite/manifest.json',
      '/assets/missing.js', '/assets/../workbench', '/%2e%2e/workbench', '/api/missing']) {
      expect(await raw(base, path), path).toBe(404)
    }
    expect(await raw(base, '/workbench?q=1')).toBe(200)
    expect(await raw(base, '/', 'invalid.local')).toBe(403)
    expect((await request.post(base + 'workbench')).status()).toBe(405)
    expect((await request.get(base + 'api/worlds')).headers()['content-type']).toContain('application/json')
    expect((await request.post(base + 'api/settings/storage', { headers: { origin: 'http://invalid.local' } })).status()).toBe(403)
    await expect(start(cwd, 'legacy').then(async other => other.stop())).rejects.toThrow(/独占/)
  })
})

test('旧版单独启动，不提供新版深链', async () => {
  await withService('legacy', async base => {
    expect(await raw(base, '/')).toBe(200)
    expect(await raw(base, '/app/index.js')).toBe(200)
    expect(await raw(base, '/workbench')).toBe(404)
  })
})

test('切换时拒绝已占用目标，释放后可打开并交回旧目录', async ({ request }) => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'fly-switch-')))
  const active = new Set()
  async function open(name) {
    const root = join(cwd, name)
    const config = root + '.json'
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'fly-novel.json'), JSON.stringify({ formatVersion: 1 }))
    await writeFile(config, '{}')
    await writeFile(config + '.storage.json', JSON.stringify({ formatVersion: 1, root }))
    const service = await start(cwd, 'new', config)
    active.add(service)
    return { ...service, root, close: async () => { await service.stop(); active.delete(service) } }
  }
  try {
    const first = await open('a')
    const second = await open('b')
    const { scope } = await (await request.get(first.base + 'api/workspace')).json()
    const change = () => request.post(first.base + 'api/settings/storage', {
      headers: { origin: new URL(first.base).origin }, data: { action: 'open', path: second.root },
    })
    expect((await change()).status()).toBe(409)
    expect((await (await request.get(first.base + 'api/settings/storage')).json()).root).toBe(first.root)
    await second.close()
    expect((await change()).status()).toBe(200)
    expect((await (await request.get(first.base + 'api/settings/storage')).json()).root).toBe(second.root)
    const stale = await request.post(first.base + 'api/worlds', { headers: { 'X-Fly-Workspace': scope }, data: { name: '旧窗口' } })
    expect(stale.status()).toBe(409)
    expect((await (await request.get(first.base + 'api/worlds')).json()).worlds).toEqual([])
    await open('a')
  } finally {
    await Promise.all([...active].map(service => service.stop()))
    await rm(cwd, { recursive: true, force: true })
  }
})

test('三维星图可暂停、缩放、复位、检索聚焦及切换列表', async ({page,request})=>{
 await withService('new',async base=>{
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const worlds=[]
  for(const name of ['澄海','星河']){
    const response=await request.post(base+'api/worlds',{data:{name}})
    expect(response.status()).toBe(201)
    worlds.push(await response.json())
  }
  await page.goto(base)
  const canvas=page.getByLabel('三维世界星图')
  await expect(canvas).toBeVisible({timeout:12000})
  await page.getByTitle('暂停动态').click()
  await expect(page.getByTitle('恢复动态')).toBeVisible()
  await page.getByTitle('放大').click()
  await expect(page.getByText('128%')).toBeVisible()
  await page.getByTitle('复位视角').click()
  await expect(page.getByText('100%')).toBeVisible()
  await page.getByTitle('平移模式').click()
  await expect(page.getByTitle('平移模式')).toHaveAttribute('aria-pressed','true')
  await page.getByTitle('恢复动态').click()
  await page.getByRole('button',{name:'列表',exact:true}).click()
  await expect(page.getByRole('region',{name:'世界列表'}).getByRole('button')).toHaveCount(2)
  await page.keyboard.press('/')
  await page.getByLabel('搜索世界').fill('星河')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('complementary')).toContainText('星河')
  await expect(page.getByRole('link',{name:'进入世界'})).toHaveAttribute('href','/workbench?world='+worlds[1].id+'&scope='+(await (await page.request.get(base+'api/workspace')).json()).scope)
  await expect(canvas).toBeVisible()
  await expect(page.getByText('100%')).toHaveCount(0)
  await canvas.evaluate(el=>el.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
  await expect(page.getByRole('status')).toContainText('三维不可用')
  await expect(page.getByRole('region',{name:'世界列表'})).toContainText('澄海')
  expect(errors).toEqual([])
 })
})

test('浏览器没有 WebGL 时仍可从列表进入世界',async({page,request})=>{
 await withService('new',async base=>{
  const r=await request.post(base+'api/worlds',{data:{name:'水镜'}})
  expect(r.status()).toBe(201)
  await page.addInitScript(()=>{
   const get=HTMLCanvasElement.prototype.getContext
   HTMLCanvasElement.prototype.getContext=function(kind,...args){
     return kind==='webgl2'?null:get.call(this,kind,...args)
   }
  })
  await page.goto(base)
  await expect(page.getByRole('status')).toContainText('三维不可用')
  await page.getByRole('button',{name:/水镜/}).click()
  await page.getByRole('link',{name:'进入世界'}).click()
  await expect(page.getByRole('heading')).toHaveText('水镜')
 })
})

test.describe('首屏视觉基准', () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1,
    reducedMotion: 'reduce', locale: 'zh-CN' })
  test('创建页视觉基准 · 随机与手调', async ({ page }) => {
    test.setTimeout(90000)
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new', async base => {
      await page.clock.setFixedTime(new Date('2026-12-27T00:00:00Z'))
      await page.addInitScript(() => {
        const random = crypto.getRandomValues.bind(crypto)
        crypto.getRandomValues = values => {
          if (values instanceof Uint32Array && values.length === 1) {
            values[0] = 423510
            return values
          }
          return random(values)
        }
      })
      await page.goto(base)
      await page.getByRole('button', { name: '创建世界' }).first().click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.locator('canvas[data-engine]')).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      const check = name => expect(page).toHaveScreenshot(name + '.png', { animations: 'disabled', maxDiffPixelRatio: 0.001 })
      await check('create')
      await dialog.getByLabel('世界名称').fill('苍穹界')
      await dialog.getByRole('button', { name: '手动配置' }).click()
      await dialog.getByTitle('翡翠森林').click()
      await dialog.getByLabel('显示星环').check()
      await check('customize')
    })
  })
  test('空状态、五世界星图与列表', async ({ page, request }) => {
    test.setTimeout(60000)
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new', async base => {
      await page.clock.setFixedTime(new Date('2026-12-27T00:00:00Z'))
      const check = async name => {
        await page.evaluate(() => document.fonts.ready)
        await expect(page).toHaveScreenshot(name + '.png', { animations: 'disabled', maxDiffPixelRatio: 0.001 })
      }
      await page.goto(base)
      await expect(page.getByText('创建你的第一个世界')).toBeVisible()
      await check('empty')
      for (const [i, name] of ['苍穹界', '烬日荒原', '雾隐星海', '潮汐之境', '绯月庭'].entries()) {
        const id = '11111111-2222-4333-8444-' + String([6, 10, 11, 16, 17][i]).padStart(12, '0')
        expect((await request.post(base + 'api/worlds', { data: { id, name } })).status()).toBe(201)
      }
      await page.reload()
      await expect(page.getByRole('button', { name: /苍穹界/ })).toBeVisible()
      await expect(page.getByTitle('恢复动态')).toBeVisible()
      await check('atlas')
      await page.getByRole('button', { name: '列表', exact: true }).click()
      await expect(page.getByRole('region', { name: '世界列表' }).getByRole('button')).toHaveCount(5)
      await check('list')
    })
  })
})

test('创建外观可撤销，拒绝伪图，推荐不可用仍能定位并重启重读', async ({ page, request }) => {
  test.setTimeout(60000)
  await withService('new', async (base, cwd, restart) => {
    await page.goto(base)
    await page.getByRole('button', { name: '创建世界' }).first().click()
    const dialog = page.getByRole('dialog')
    const click = name => dialog.getByRole('button', { name, exact: true }).click()
    const seed = dialog.getByText(/SEED/)
    const original = await seed.innerText()
    await click('换一颗')
    expect(await seed.innerText()).not.toBe(original)
    await click('撤销上次调整')
    expect(await seed.innerText()).toBe(original)
    await dialog.getByLabel('世界名称').fill('潮之境')
    await click('AI 推荐')
    await click('根据构想推荐')
    await expect(dialog.getByRole('alert')).toContainText('推荐不可用')
    await click('手动配置')
    await dialog.getByTitle('翡翠森林').click()
    await dialog.getByLabel('显示星环').check()
    await click('自定义贴图')
    const input = dialog.locator('input[type=file]')
    const upload = buffer => input.setInputFiles({ name: 'map.png', mimeType: 'image/png', buffer })
    await upload(Buffer.from('<svg/>'))
    await expect(dialog.getByRole('alert')).toContainText('格式与内容')
    await upload(Buffer.alloc(8388609))
    await expect(dialog.getByRole('alert')).toContainText('8 MB')
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 16
      canvas.height = 8
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#3195bb'
      ctx.fillRect(0, 0, 8, 8)
      return canvas.toDataURL().split(',')[1]
    })
    await upload(Buffer.from(png, 'base64'))
    await expect(dialog.getByLabel('贴图经度')).toBeEnabled()
    await dialog.getByLabel('贴图经度').press('ArrowRight')
    await click('创建并定位')
    await expect(page.getByRole('complementary')).toContainText('潮之境')
    const worlds = async url => (await (await request.get(url + 'api/worlds')).json()).worlds
    const [world] = await worlds(base)
    expect(world.appearance).toMatchObject({ color: '#46d5b5', longitude: 1, cloud: 0, ring: true })
    expect(world.appearance.texture.length).toBe(384 * 192 * 4)
    const { id, name, appearance } = world
    expect((await request.post(base+'api/worlds',{data:{id,name,appearance}})).status()).toBe(201)
    expect((await request.post(base+'api/worlds',{data:{id,name,appearance:{...appearance, ring:false}}})).status()).toBe(409)
    const reopened = await restart()
    expect(await worlds(reopened)).toEqual([world])
    await page.goto(reopened)
    await expect(page.getByRole('button',{name:/潮之境/})).toBeVisible()
    await page.getByRole('button',{name:'列表',exact:true}).click()
    await expect(page.getByRole('region',{name:'世界列表'}).locator('canvas')).toBeVisible()
  })
})

test('反复开关预览释放 WebGL 上下文，失去三维时仍能创建', async ({ page }) => {
  test.setTimeout(60000)
  await withService('new',async base=>{
    await page.addInitScript(()=>{
      const seen = new WeakSet()
      const get = HTMLCanvasElement.prototype.getContext
      window.previewContexts = 0
      HTMLCanvasElement.prototype.getContext = function(kind,...args) {
        if(kind==='webgl2' && window.disableWebGL) return null
        const ctx = get.call(this,kind,...args)
        if(kind==='webgl2' && ctx && !seen.has(ctx)){
          seen.add(ctx)
          window.previewContexts++
          this.addEventListener('webglcontextlost',()=>{window.previewContexts--},{once:true})
        }
        return ctx
      }
    })
    await page.goto(base)
    const open = () => page.getByRole('button',{name:'创建世界'}).first().click()
    const dialog=page.getByRole('dialog')
    for(let i=0;i<3;i++){
      await open()
      await expect(dialog.locator('canvas')).toBeVisible()
      await expect.poll(()=>page.evaluate(()=>window.previewContexts)).toBe(1)
      await dialog.getByRole('button',{name:'关闭'}).click()
      await expect.poll(()=>page.evaluate(()=>window.previewContexts)).toBe(0)
    }
    await page.evaluate(()=>{window.disableWebGL=true})
    await open()
    await expect(dialog.getByText(/二维预览/)).toBeVisible()
    await dialog.getByLabel('世界名称').fill('微光')
    await dialog.getByRole('button',{name:'创建并定位'}).click()
    await expect(page.getByRole('region',{name:'世界列表'})).toContainText('微光')
  })
})
