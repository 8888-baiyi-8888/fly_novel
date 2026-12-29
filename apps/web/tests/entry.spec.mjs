import { expect, test } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('../../server/dist/index.js', import.meta.url))

async function start(cwd, web, config, port = '0') {
  const args = config ? ['--config', config]
    : ['--world-root', 'worlds', '--story-root', 'stories', '--novel-root', 'novels']
  const child = spawn(process.execPath, [entry, '--web', web, '--port', port, ...args],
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
    const restart = async (sameOrigin = false) => {
      const port = sameOrigin ? new URL(service.base).port : '0'
      await service.stop()
      service = await start(cwd, web, undefined, port)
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
    await expect(page.getByRole('heading',{level:1})).toHaveText('星落港')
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
  await switchRoots(request, tmpdir())
})

test('切根后撤下旧世界，拒绝旧窗口提交', async ({request,page})=>{
  const temp = fileURLToPath(new URL('../../../tmp/', import.meta.url))
  await mkdir(temp, { recursive:true })
  await switchRoots(request,temp,page)
})

async function switchRoots(request,temp,page) {
  const cwd = await realpath(await mkdtemp(join(temp, 'fly-switch-')))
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
    const worldId=crypto.randomUUID(),novelId=crypto.randomUUID(),chapterId=crypto.randomUUID()
    const books=first.base+'api/worlds/'+worldId+'/novels'
    const chapters=books+'/'+novelId+'/chapters'
    const write=(key,title)=>request.post(chapters,{headers:{'X-Fly-Workspace':key},data:{novelId,id:chapterId,title}})
    async function seed(key,name){
      const headers={'X-Fly-Workspace':key}
      const world=await request.post(first.base+'api/worlds',{headers,data:{id:worldId,name}})
      expect(world.status(),await world.text()).toBe(201)
      const book=await request.post(books,{headers,data:{id:novelId,title:name}})
      expect(book.status(),await book.text()).toBe(201)
      const chapter=await write(key,name)
      expect(chapter.status(),await chapter.text()).toBe(201)
    }
    // 系统临时目录只验证目录占用和交接。受管世界的资料根不能与系统临时写入区重叠。
    if (page) await seed(scope,'甲根作品')
    const change = () => request.post(first.base + 'api/settings/storage', {
      headers: { origin: new URL(first.base).origin }, data: { action: 'open', path: second.root },
    })
    expect((await change()).status()).toBe(409)
    expect((await (await request.get(first.base + 'api/settings/storage')).json()).root).toBe(first.root)
    if (page) {
      const response = await request.post(first.base+'api/worlds',{data:{name:'旧目录世界'}})
      expect(response.status(),await response.text()).toBe(201)
      const firstWorld = await response.json()
      await page.goto(first.base+'workbench?world='+firstWorld.id)
      await expect(page.locator('h1')).toHaveText('旧目录世界')
      await shelfBook(first.root,firstWorld.id,crypto.randomUUID(),'旧目录作品')
      await page.getByRole('navigation',{name:'工作空间'}).getByRole('link',{name:'小说'}).click()
      await expect(page.locator('main')).toContainText('旧目录作品')
      await page.getByRole('link',{name:'任务中心'}).click()
      await expect(page.getByRole('dialog')).toContainText('暂无运行中')
    }
    await second.close()
    expect((await change()).status()).toBe(200)
    expect((await (await request.get(first.base + 'api/settings/storage')).json()).root).toBe(second.root)
    if (page) {
      await expect(page.getByRole('alert')).toContainText('数据目录已切换',{timeout:12000})
      await expect(page.getByText('旧目录世界')).toHaveCount(0)
      await expect(page.getByText('旧目录作品')).toHaveCount(0)
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    const oldSwitch = await request.post(first.base+'api/settings/storage',{
      headers:{origin:new URL(first.base).origin,'X-Fly-Workspace':scope},data:{action:'open',path:first.root},
    })
    expect(oldSwitch.status()).toBe(409)
    expect((await (await request.get(first.base+'api/settings/storage')).json()).root).toBe(second.root)
    const stale = await request.post(first.base + 'api/worlds', { headers: { 'X-Fly-Workspace': scope }, data: { name: '旧窗口' } })
    expect(stale.status()).toBe(409)
    expect((await (await request.get(first.base + 'api/worlds')).json()).worlds).toEqual([])
    const otherScope=(await (await request.get(first.base+'api/workspace')).json()).scope
    expect(otherScope).not.toBe(scope)
    const read=async()=> (await (await request.get(chapters)).json()).chapters
    if (page) {
      await seed(otherScope,'乙根作品')
      const writing = first.base+'workbench?world='+worldId+'&page=writing&id='+novelId+'&item='+chapterId
      await page.goto(writing+'&scope='+scope)
      await expect(page.getByRole('alert')).toContainText('数据目录已切换')
      await page.goto(writing+'&scope='+otherScope)
      await expect(page.getByLabel('章节标题',{exact:true})).toHaveValue('乙根作品')
      await page.locator('.cm-content').pressSequentially('root-B')
      await expect(page.locator('main')).toContainText('本地已暂存')
      await page.evaluate(()=>{
        const put=IDBObjectStore.prototype.put
        IDBObjectStore.prototype.put=function(...args){
          if(!window.allow)throw new DOMException('quota','QuotaExceededError')
          return put.apply(this,args)
        }
      })
      await page.locator('.cm-content').pressSequentially('-more')
      await expect(page.locator('main')).toContainText('本地暂存失败')
      expect((await write(scope,'甲根作品')).status()).toBe(409)
      expect(await read()).toEqual([{id:chapterId,title:'乙根作品',number:1}])
    }
    const unlocked=await open('a')
    await unlocked.close()
    const back=await request.post(first.base+'api/settings/storage',{
      headers:{origin:new URL(first.base).origin,'X-Fly-Workspace':otherScope},data:{action:'open',path:first.root},
    })
    expect(back.status()).toBe(200)
    expect((await (await request.get(first.base+'api/workspace')).json()).scope).toBe(scope)
    if(page){
      await expect(page.getByRole('alert')).toContainText('数据目录已切换',{timeout:12000})
      await expect(page.locator('.cm-content')).toHaveCount(0)
      await expect(page.getByRole('dialog')).toContainText('原工作区已离开')
      await page.evaluate(()=>window.allow=true)
      await page.getByRole('button',{name:'重试暂存'}).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect((await drafts(page))[0].body).toBe('root-B-more')
      await page.goto(first.base+'workbench?world='+worldId+'&page=writing&id='+novelId+'&item='+chapterId+'&scope='+scope)
      await expect(page.getByLabel('章节标题',{exact:true})).toHaveValue('甲根作品')
      await expect(page.locator('.cm-content')).not.toContainText('root-B')
    }
    if (!page) return
    expect((await write(otherScope,'乙根作品')).status()).toBe(409)
    expect(await read()).toEqual([{id:chapterId,title:'甲根作品',number:1}])
    expect((await write(scope,'甲根作品')).status()).toBe(201)
    expect(await read()).toHaveLength(1)
  } finally {
    await Promise.all([...active].map(service => service.stop()))
    await rm(cwd, { recursive: true, force: true })
  }
}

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
  await expect(page.getByRole('heading',{level:1})).toHaveText('水镜')
 })
})

test.describe('首屏视觉基准', () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1,
    reducedMotion: 'reduce', locale: 'zh-CN' })
  test('书架视觉基准 · 全部作品与空态',async({page,request})=>{
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new',async base=>{
      const createdAt='2026-12-29T04:00:00Z'
      await page.clock.setFixedTime(new Date(createdAt))
      const worldId='071c3602-7ecf-4174-9715-a878ebfc811b'
      const {scope}=await (await request.get(base+'api/workspace')).json()
      const headers={'X-Fly-Workspace':scope}
      await page.route('**/api/worlds',route=>route.fulfill({headers,json:{worlds:[{id:worldId,name:'潮汐之境',managed:true}],issues:[]}}))
      const books=['北境来信','群星沉入海底','北境来信','雾港纪事','月光的另一面'].map((title,i)=>({
        id:i+'1111111-2222-4333-8444-00000000000'+i,worldId,title,createdAt,writable:i!==1,
        status:'existing',chapterCount:[3,12,16,7,26][i],source:i===3?'unavailable':'unlinked',
      }))
      let rows=books
      await page.route('**/novels',route=>route.fulfill({headers,json:rows}))
      for(const [size,width,height] of [['desktop',1280,720],['mobile',390,844]]){
        await page.setViewportSize({width,height})
        for(const state of ['books','empty']){
          rows=state==='books'?books:[]
          await page.goto(base+'workbench?world='+worldId+'&page=novels')
          await expect(page.locator('main')).toContainText(rows.length+' 部作品')
          await expect(page.locator('main li')).toHaveCount(rows.length)
          await page.evaluate(()=>document.fonts.ready)
          await expect(page).toHaveScreenshot('shelf-'+size+'-'+state+'.png',{animations:'disabled',maxDiffPixelRatio:0.001})
        }
      }
    })
  })
  test('建书视觉基准 · 弹窗与建书后入口',async({page,request})=>{
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new',async base=>{
      const createdAt='2026-12-29T04:00:00Z'
      await page.clock.setFixedTime(new Date(createdAt))
      const worldId='071c3602-7ecf-4174-9715-a878ebfc811b'
      const {scope}=await (await request.get(base+'api/workspace')).json()
      const headers={'X-Fly-Workspace':scope}
      await page.route('**/api/worlds',route=>route.fulfill({headers,json:{worlds:[{id:worldId,name:'潮汐之境',managed:true}],issues:[]}}))
      const book={id:'11111111-2222-4333-8444-000000000001',worldId,title:'北境来信',createdAt,writable:true,status:'existing',chapterCount:0,source:'unlinked'}
      await page.route('**/novels',route=>route.fulfill({headers,json:[book]}))
      await page.route('**/novels/'+book.id+'/chapters',route=>route.fulfill({headers,json:{id:book.id,worldId,writable:true,pending:false,chapters:[]}}))
      for(const [size,width,height] of [['desktop',1280,720],['mobile',390,844]]){
        await page.setViewportSize({width,height})
        const url=base+'workbench?world='+worldId+'&page='
        await page.goto(url+'novels')
        await page.locator('main').getByRole('button',{name:/新建小说/}).click()
        await expect(page.getByRole('dialog').getByRole('textbox')).toBeFocused()
        await page.evaluate(()=>document.fonts.ready)
        await expect(page).toHaveScreenshot('create-novel-'+size+'.png',{animations:'disabled'})
        await page.goto(url+'novel&id='+book.id)
        await expect(page.locator('main')).toContainText('暂无章节')
        await expect(page.getByRole('button',{name:'新建第一章'})).toBeEnabled()
        await expect(page.getByRole('complementary').getByRole('link',{name:'章节目录'})).toHaveAttribute('aria-current','page')
      }
    })
  })
  test('章节目录视觉基准 · 空态、目录、选中与新建章节',async({page,request})=>{
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new',async base=>{
      const createdAt='2026-12-29T04:00:00Z'
      await page.clock.setFixedTime(new Date(createdAt))
      const worldId='071c3602-7ecf-4174-9715-a878ebfc811b'
      const {scope}=await (await request.get(base+'api/workspace')).json()
      const headers={'X-Fly-Workspace':scope}
      const chapters=['潮声初起','天文台的来信','逆流的船','灯塔以北','消失的坐标','海底的月亮','风暴将至','候鸟归来','午夜航线','旧城的钟声','白昼流星','最后的渡口']
        .map((title,i)=>({id:'11111111-2222-4333-8444-'+String(i+1).padStart(12,'0'),title,number:i+1}))
      await page.route('**/api/worlds',route=>route.fulfill({headers,json:{worlds:[{id:worldId,name:'潮汐之境',managed:true}],issues:[]}}))
      const main=page.locator('main')
      const shot=name=>expect(page).toHaveScreenshot(name+'.png',{animations:'disabled'})
      for(const [size,width,height,id] of [['desktop',1280,720,'fcc34cce-2073-451b-bfa8-cd7da0070143'],['mobile',390,844,'a9e44429-cc7f-4547-a3fb-8fa062ac4550']]){
        await page.setViewportSize({width,height})
        let rows=[]
        const book={id,worldId,title:'灯塔以北',createdAt,writable:true,status:'existing',source:'unlinked'}
        await page.route('**/novels',route=>route.fulfill({headers,json:[{...book,chapterCount:rows.length}]}))
        await page.route('**/novels/'+id+'/chapters',route=>route.fulfill({headers,json:{id,worldId,writable:true,pending:false,chapters:rows}}))
        await page.goto(base+'workbench?world='+worldId+'&page=novel&id='+id)
        await expect(main.getByRole('button',{name:'新建第一章'})).toBeVisible()
        await page.evaluate(()=>document.fonts.ready)
        await shot('empty-directory-'+size)
        rows=chapters
        await page.reload()
        await expect(main.getByRole('option')).toHaveCount(rows.length)
        await shot('chapter-directory-'+size)
        await main.getByRole('option').nth(2).locator('span').click()
        await page.mouse.move(0,0)
        await expect(main.getByRole('option',{selected:true})).toContainText('逆流的船')
        await shot('chapter-selected-'+size)
        await main.getByRole('button',{name:'新建章节'}).click()
        const field=page.getByRole('dialog').getByLabel('章节标题')
        await expect(field).toBeFocused()
        await field.fill('黎明之前')
        await shot('chapter-dialog-'+size)
      }
    })
  })
  for(const [size,width,height] of [['desktop',1280,720],['mobile',390,844]]){
    test('写作工作台视觉基准 · '+size,async({page,request})=>{
      test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
      await withService('new',async base=>{
        await page.setViewportSize({width,height})
        await page.clock.setFixedTime(new Date('2026-12-29T04:00:00Z'))
        const worldId='7a5277a9-b701-4f4d-a39e-71dc872f5f7a'
        const novelId='1f51862b-e9e8-4e46-bc71-1f1aa981d6ac'
        const {scope}=await (await request.get(base+'api/workspace')).json()
        const headers={'X-Fly-Workspace':scope}
        const books='/'+worldId+'/novels'
        const book=books+'/'+novelId
        async function post(path,data,status=201){
          const response=await request.post(base+'api/worlds'+path,{headers,data})
          expect(response.status(),await response.text()).toBe(status)
        }
        await post('',{id:worldId,name:'潮汐星域'})
        await post(books,{id:novelId,title:'群星以北'})
        const titles=['灯塔收到的第一封信','潮声','潮声','未写完的航海日志','穿过极夜的最后一班渡轮与海面上那些尚未熄灭的微光','灯塔以北','归航']
        const chapters=titles.map((title,i)=>({id:'11111111-2222-4333-8444-00000000000'+i,novelId,title}))
        for(const chapter of chapters) await post(book+'/chapters',chapter)
        const bodies=[
          [
            '　　凌晨四点十七分，林遥从值班室的木椅上醒来。窗外还没有天亮，只有灯塔顶端的光束隔着起雾的玻璃，每十二秒扫过她的手背。',
            '　　桌上的收报机正在吐出一条窄窄的纸带。它已经坏了十一年，上次听见这声音，她还得踮起脚才能看清桌面。',
            '　　“你那里，天亮了吗？”',
            '　　纸带上只有这七个字。林遥把它翻过来，背面是一枚淡蓝色的圆印，像一滴落在纸上、还没来得及洇开的海水。',
            '　　她推开窗。整座港口都睡着了，停靠在防波堤边的船只随着潮汐轻轻碰撞。远处有人在收网，一盏小灯顺着水流缓缓向北。',
          ].join('\r\n\r\n'),
          '  \r\n　　第一次听见潮声，是在一枚贝壳里。  \r\n\r\n---\r\n\r\n**北岸** · 旧历七月\n\n',
          '　　潮水漫过石阶。林遥听见有人在雾里喊她的名字。',
        ]
        for(const [i,body] of bodies.entries()){
          await post(book+'/drafts/'+chapters[i].id,{...chapters[i],worldId,baseRevision:0,body,
            requestId:'22222222-2222-4333-8444-00000000000'+i},200)
        }
        const main=page.locator('main')
        const side=main.getByRole('region',{name:'轻量章节目录'})
        const tabs=page.getByRole('navigation',{name:'工作台标签'})
        async function shot(state){
          await page.mouse.move(0,0)
          await page.evaluate(()=>document.fonts.ready)
          await expect(page).toHaveScreenshot('writing-'+size+'-'+state+'.png',{animations:'disabled'})
        }
        async function toggle(){
          await main.getByRole('button',{name:/^(展开|收起)目录$/}).click()
        }
        await page.goto(base+'workbench?world='+worldId+'&scope='+scope+'&page=writing&id='+novelId+'&item='+chapters[0].id)
        await expect(main.locator('h1')).toHaveText(titles[0])
        expect(await main.locator('pre').textContent()).toBe(bodies[0])
        const desktop=size==='desktop'
        await expect(side).toBeVisible({visible:desktop})
        await shot(desktop?'directory':'collapsed')
        await toggle()
        await expect(side).toBeVisible({visible:!desktop})
        await shot(desktop?'collapsed':'directory')
        for(const number of [2,3]){
          if(!await side.isVisible()) await toggle()
          await side.getByRole('button',{name:'在新标签打开第 '+number+' 章',exact:true}).click()
          await expect(tabs.locator('a[aria-current=page]')).toContainText('第 '+number+' 章 · 潮声')
          await expect.poll(()=>main.locator('pre').textContent()).toBe(bodies[number-1])
        }
        await expect(tabs.locator('a[href*="page=writing"]')).toHaveCount(3)
        await shot('tabs')
        if(!await side.isVisible()) await toggle()
        await side.getByRole('button',{name:/^第 4 章/}).click()
        await expect(main.locator('h1')).toHaveText(titles[3])
        await expect(main.getByText('本章暂无正文')).toBeVisible()
        await expect(main.getByText('草稿修订 0')).toBeVisible()
        await shot('empty')
      })
    })
  }
  test('作品资料视觉基准 · 总览与编辑资料',async({page,request})=>{
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new',async base=>{
      const createdAt='2026-12-29T04:00:00Z'
      await page.clock.setFixedTime(new Date(createdAt))
      const worldId='071c3602-7ecf-4174-9715-a878ebfc811b'
      const {scope}=await (await request.get(base+'api/workspace')).json()
      const headers={'X-Fly-Workspace':scope}
      await page.route('**/api/worlds',route=>route.fulfill({headers,json:{worlds:[{id:worldId,name:'潮汐之境',managed:true}],issues:[]}}))
      const book={id:'18a93a8f-3e00-4d05-9cba-c7efc17f08d4',worldId,title:'群星沉入海底',createdAt,writable:true,status:'existing',chapterCount:0,source:'unlinked'}
      const novel={title:book.title,status:'existing',synopsis:'每逢退潮，海床上就会露出一座**倒悬的星城**。\n\n> 如果灯塔熄灭，就跟着海底的星光走。',chapters:[]}
      await page.route('**/novels',route=>route.fulfill({headers,json:[book]}))
      await page.route('**/novels/'+book.id,route=>route.fulfill({headers,json:{...book,novel,version:'a'.repeat(64),sources:{status:'unlinked'},availability:{manual:true,ai:false,blockers:['unlinked']}}}))
      for(const [size,width,height] of [['desktop',1280,720],['mobile',390,844]]){
        await page.setViewportSize({width,height})
        await page.goto(base+'workbench?world='+worldId+'&page=novel-overview&id='+book.id)
        const edit=page.getByRole('button',{name:'编辑资料'})
        await expect(edit).toBeVisible()
        await page.evaluate(()=>document.fonts.ready)
        await expect(page).toHaveScreenshot('novel-overview-'+size+'.png',{animations:'disabled'})
        await edit.click()
        await expect(page.getByLabel('小说名称')).toBeFocused()
        await expect(page).toHaveScreenshot('novel-edit-'+size+'.png',{animations:'disabled'})
      }
    })
  })
  test('设置视觉基准 · 模型与数据目录',async({page})=>{
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new',async base=>{
      await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
      const root='D:\\FlyNovel\\Library'
      await page.route('**/api/settings/storage',route=>route.fulfill({
        headers:{'X-Fly-Workspace':route.request().headers()['x-fly-workspace']},
        json:{editable:true,root,defaultTarget:null},
      }))
      await page.goto(base+'#settings')
      const dialog=page.getByRole('dialog',{name:'系统设置'})
      await expect(dialog.getByLabel('模型名称')).toBeVisible()
      await page.evaluate(()=>document.fonts.ready)
      const check=name=>expect(dialog).toHaveScreenshot(name+'.png',{animations:'disabled',maxDiffPixelRatio:0.001})
      await check('settings-model')
      await dialog.getByRole('button',{name:'数据存储'}).click()
      await expect(dialog.locator('output')).toHaveText(root)
      await check('settings-storage')
    })
  })
  test('任务中心视觉基准',async({page,request})=>{
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new',async base=>{
      await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
      const {scope}=await (await request.get(base+'api/workspace')).json()
      const headers={'X-Fly-Workspace':scope}
      const tasks=['waiting','failed'].map((status,i)=>({
        kind:'novel',status,worldName:'北境长城',title:'北门札记 · 章节创作（0/'+(i+1)+' 章）',
        href:'/workbench?world=test-world&scope='+scope+'&page=batch&id=book&item='+['3c82e874','58c126bb'][i],
      }))
      await page.route('**/api/tasks',route=>route.fulfill({headers,json:{tasks,issues:[]}}))
      await page.goto(base+'#tasks')
      const dialog=page.getByRole('dialog',{name:'任务中心'})
      await expect(dialog.getByText('失败',{exact:true})).toBeVisible()
      await page.evaluate(()=>document.fonts.ready)
      await expect(dialog).toHaveScreenshot('tasks.png',{animations:'disabled',maxDiffPixelRatio:0.001})
    })
  })
  test('演绎空间视觉基准 · 实例摘要',async({page,request})=>{
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new',async base=>{
      const createdAt='2026-12-28T12:00:00Z'
      await page.clock.setFixedTime(new Date(createdAt))
      const worldId='test-world'
      const id=n=>'11111111-2222-4333-8444-00000000000'+n
      const deliveryId=id(0)
      const {scope}=await (await request.get(base+'api/workspace')).json()
      const headers={'X-Fly-Workspace':scope}
      await page.route('**/api/worlds',route=>route.fulfill({headers,json:{worlds:[{id:worldId,name:'北境长城',deliveryId}],issues:[]}}))
      await page.route('**/story-runs',route=>route.fulfill({headers,json:['归途','城门交接'].map((name,i)=>({
        name,id:id(i+1),worldId,createdAt,deliveryId,status:'unplanned',completedCount:0,operation:{status:'failed'}
      }))}))
      await page.goto(base+'workbench?world='+worldId+'&page=stories')
      await expect(page.locator('main').getByText('城门交接')).toBeVisible()
      await page.evaluate(()=>document.fonts.ready)
      await expect(page).toHaveScreenshot('stories.png',{animations:'disabled',maxDiffPixelRatio:0.001})
    })
  })
  test('世界总览视觉基准 · 有构想与空白世界', async ({page,request})=>{
    test.skip(process.platform !== 'win32', '已验收基准使用 Windows 字体和 Chrome')
    await withService('new',async base=>{
      await page.clock.setFixedTime(new Date('2026-12-27T00:00:00Z'))
      const worlds=[
        { name:'苍穹界',idea:'灵气消退的第七百年，一名没有灵根的少年，\n在山门外捡到了一块会呼吸的石头。',appearance:{seed:423510,color:'#54baff',land:47,cloud:38,size:95,ring:true,angle:22,longitude:0} },
        { name:'潮汐之境',appearance:{seed:62353,color:'#56e6c1',land:56,cloud:42,size:100,ring:false,angle:0,longitude:0} },
      ]
      for (const [index,world] of worlds.entries()){
        const id='11111111-2222-4333-8444-00000000000'+index
        expect((await request.post(base+'api/worlds',{data:{id,...world}})).status()).toBe(201)
        await page.goto(base+'workbench?world='+id)
        await expect(page.locator('h1')).toHaveText(world.name)
        await page.evaluate(()=>document.fonts.ready)
        await expect(page).toHaveScreenshot(index?'overview-empty.png':'overview.png',{animations:'disabled',maxDiffPixelRatio:0.001})
      }
    })
  })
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

test('总览深链优先，刷新、历史、标签、跨世界与复制窗口隔离',async({page,request})=>{
  test.setTimeout(90000)
  await withService('new',async base=>{
    const create=async name=>(await (await request.post(base+'api/worlds',{data:{name}})).json()).id
    const a=await create('雾岛'), b=await create('星港')
    const path=base+'workbench?world='+a
    await page.setViewportSize({width:1180,height:620})
    await page.goto(path)
    const shell=page.locator('[data-workbench-id]')
    const heading=name=>expect(page.locator('h1')).toHaveText(name)
    const tabs=page.getByRole('navigation',{name:'工作台标签'})
    const space=name=>page.getByRole('navigation',{name:'工作空间'}).getByRole('link',{name,exact:true}).click()
    const sidebar=page.getByRole('complementary')
    await heading('雾岛')
    const identity=await shell.getAttribute('data-workbench-id')
    expect(identity).toBeTruthy()
    const main=page.locator('main')
    await main.getByRole('link',{name:'进入小说作品'}).focus()
    const scroll=await main.evaluate(el=>el.scrollTop)
    expect(scroll).toBeGreaterThan(0)
    await sidebar.getByText('版本记录').click()
    await heading('版本记录')
    await page.goBack()
    await heading('雾岛')
    await expect(main.getByRole('link',{name:'进入小说作品'})).toBeFocused()
    expect(await main.evaluate(el=>el.scrollTop)).toBe(scroll)
    await page.goForward()
    await heading('版本记录')
    await space('小说')
    await heading('全部作品')
    await expect(sidebar).not.toContainText('版本记录')
    await space('演绎')
    await heading('演绎总览')
    await space('世界')
    await heading('版本记录')
    await page.reload()
    await heading('版本记录')
    await expect(shell).toHaveAttribute('data-workbench-id',identity)
    await expect(tabs.getByRole('link')).toHaveCount(2)
    await page.getByLabel('切换世界').selectOption(b)
    await heading('星港')
    await expect(tabs.getByRole('link')).toHaveCount(1)
    await page.getByLabel('切换世界').selectOption(a)
    await heading('版本记录')
    await page.goto(path+'&page=resources')
    await heading('资料索引')
    await expect(tabs.getByRole('link')).toHaveCount(3)
    const popupEvent=page.waitForEvent('popup')
    await page.evaluate(()=>window.open(location.href,'_blank'))
    const popup=await popupEvent
    await expect(popup.locator('h1')).toHaveText('资料索引')
    await expect(popup.locator('[data-workbench-id]')).not.toHaveAttribute('data-workbench-id',identity)
    await expect(popup.getByRole('navigation',{name:'工作台标签'})).not.toContainText('版本记录')
    await popup.close()
    await tabs.getByLabel('关闭资料索引').click()
    await heading('版本记录')
    await sidebar.getByText('资料索引').click()
    await heading('资料索引')
    for(const [name,title] of [['任务中心','任务中心'],['设置','系统设置']]){
      const trigger=page.getByRole('link',{name,exact:true})
      await trigger.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog',{name:title})).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
    }
    await heading('资料索引')
    await page.goto(path+'&page=novel&id='+b)
    await expect(page.getByRole('alert')).toContainText('目标不存在')
    await page.goto(path+'&world='+b)
    await expect(page.getByRole('alert')).toContainText('无效')
    await page.goto(base+'workbench?world=missing')
    await expect(page.getByRole('alert')).toContainText('找不到')
    await page.getByRole('link',{name:'返回星图'}).click()
    await expect(page.getByRole('heading',{name:/世界星图/})).toBeVisible()
  })
})

test('总览区分空态与局部失败，重试后补录构想并重读',async({page,request})=>{
  await withService('new',async base=>{
    const {id}=await (await request.post(base+'api/worlds',{data:{name:'潮汐'}})).json()
    await page.route('**/story-runs',route=>route.fulfill({status:503}),{times:1})
    await page.goto(base+'workbench?world='+id)
    await expect(page.getByText('故事演绎暂时不可读')).toBeVisible()
    await expect(page.getByText('暂无小说作品')).toBeVisible()
    await page.getByText('重试',{exact:true}).click()
    await expect(page.getByText('暂无故事演绎')).toBeVisible()
    await page.getByText('补充构想',{exact:true}).click()
    await page.getByLabel('世界构想',{exact:true}).fill('退潮后浮现第二片大陆。')
    await page.getByText('确认保存').click()
    await expect(page.getByText('退潮后浮现第二片大陆。')).toBeVisible()
    await page.reload()
    await expect(page.getByText('退潮后浮现第二片大陆。')).toBeVisible()
    await expect(page.getByText('补充构想',{exact:true})).toHaveCount(0)
  })
})

test('入口按空间独立恢复，选择器可点击，失效对象退回本空间且清理旧标签',async({page,request})=>{
  test.setTimeout(60000)
  await withService('new',async base=>{
    const create=async name=>(await (await request.post(base+'api/worlds',{data:{name}})).json()).id
    const world=await create('雾港'), other=await create('远山')
    const {scope}=await (await request.get(base+'api/workspace')).json()
    const headers={'X-Fly-Workspace':scope}
    const url=base+'workbench?world='+world
    const id=n=>'11111111-2222-4333-8444-'+String(n).padStart(12,'0')
    const runs=[1,2,3,4].map(n=>({id:id(n),name:'北门'+n,worldId:world,deliveryId:id(8),createdAt:'2026-12-27T00:00:00Z',status:'paused',completedCount:n}))
    const books=[{id:id(5),worldId:world,writable:true,source:'unlinked',title:'城墙之外',status:'existing',chapterCount:2},{id:id(6),worldId:world,status:'unavailable',chapterCount:0}]
    await page.route('**/novels/'+id(5)+'/chapters',route=>route.fulfill({headers,json:{
      id:id(5),worldId:world,writable:true,pending:false,chapters:[1,2].map(number=>({id:id(10+number),title:'旅行',number})),
    }}))
    // 仅替换隔离世界的对象接口，保留服务的世界列表、目录校验和正式入口。
    for(const [path,rows] of [['story-runs',runs],['novels',books]]){
      const prefix=base+'api/worlds/'+world+'/'+path
      await page.route(prefix,route=>route.fulfill({headers,json:rows}))
      await page.route(prefix+'/*',route=>{
        const row=rows.find(x=>route.request().url().endsWith('/'+x.id))
        if(!row)return route.fulfill({headers,status:404})
        return route.fulfill({headers,json:path==='novels'?{id:row.id,worldId:world}:{run:row}})
      })
    }
    const main=page.locator('main')
    const tabs=page.getByRole('navigation',{name:'工作台标签'})
    const side=page.getByRole('complementary')
    const space=name=>page.getByRole('navigation',{name:'工作空间'}).getByRole('link',{name,exact:true}).click()
    const heading=name=>expect(page.locator('h1')).toHaveText(name)
    await page.goto(url+'&page=stories')
    await heading('演绎总览')
    await expect(main.getByText('已暂停')).toHaveCount(3)
    const picker=page.getByLabel('切换演绎')
    await expect(picker).toHaveCSS('opacity','1')
    await picker.click()
    await page.keyboard.press('Escape')
    await picker.selectOption(id(4))
    await heading('故事演绎')
    await expect(main).toContainText('北门4')
    await picker.selectOption(id(2))
    await expect(main).toContainText('北门2')
    await expect(tabs.getByRole('link')).toHaveCount(3)
    await space('小说')
    await heading('全部作品')
    await expect(main).toContainText('2 章')
    await expect(main).toContainText('暂时不可读取')
    await expect(side).not.toContainText('北门')
    await expect(page.getByLabel('切换作品').locator('option')).toHaveCount(2)
    await main.getByRole('link',{name:/城墙之外/}).click()
    await heading('章节目录')
    await page.reload()
    await expect(page.getByLabel('切换作品')).toHaveValue(id(5))
    await space('演绎')
    await expect(picker).toHaveValue(id(2))
    await page.getByLabel('切换世界').selectOption(other)
    await heading('远山')
    await space('演绎')
    await expect(main).toContainText('暂无故事演绎')
    await expect(tabs.getByRole('link')).toHaveCount(1)
    await page.getByLabel('切换世界').selectOption(world)
    await expect(picker).toHaveValue(id(2))
    await page.goto(url+'&page=story&id='+id(4))
    await expect(picker).toHaveValue(id(4))
    runs.pop()
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('目标不存在')
    await page.getByText('返回所属空间').click()
    await heading('演绎总览')
    await expect(tabs).not.toContainText('北门4')
    await expect(tabs.getByRole('link')).toHaveCount(2)
    await space('小说')
    await heading('章节目录')
    await expect(tabs).toContainText('城墙之外')
  })
})

test('两空间读取失败不报零，重试显示真实空态，跨世界直达拒绝后可返回',async({page,request})=>{
  await withService('new',async base=>{
    const {id}=await (await request.post(base+'api/worlds',{data:{name:'空岛'}})).json()
    for(const [path,home,object,empty] of [['story-runs','stories','story','暂无故事演绎'],['novels','novels','novel','暂无小说作品']]){
      await page.route('**/'+path,r=>r.fulfill({status:503}),{times:1})
      const url=base+'workbench?world='+id+'&page='
      await page.goto(url+home)
      await expect(page.getByRole('alert')).toContainText('摘要暂时不可读')
      await expect(page.locator('main')).not.toContainText(empty)
      await page.getByText('重新读取').click()
      await expect(page.locator('main')).toContainText(empty)
      await page.goto(url+object+'&id='+id)
      await expect(page.getByRole('alert')).toBeVisible()
      await page.getByText('返回所属空间').click()
      await expect(page.locator('main')).toContainText(empty)
    }
  })
})

async function withTasks(page,request,run){
  await withService('new',async base=>{
    const create=async name=>(await (await request.post(base+'api/worlds',{data:{name}})).json()).id
    const a=await create('南岛'), b=await create('北境')
    const {scope}=await (await request.get(base+'api/workspace')).json()
    const headers={'X-Fly-Workspace':scope}
    const at=world=>'/workbench?world='+world+'&scope='+scope
    const open=()=>page.getByRole('link',{name:'任务中心'}).click()
    const dialog=page.getByRole('dialog')
    let failed=false
    const tasks=[
      {kind:'world',status:'running',worldName:'北境',title:'世界初始化',href:at(b)+'&page=initialization'},
      {kind:'story',status:'failed',worldName:'北境',title:'失效演绎',href:at(b)+'&page=story&id=missing'},
    ]
    await page.route('**/api/tasks',route=>{
      expect(route.request().headers()['x-fly-workspace']).toBe(scope)
      return failed?route.fulfill({status:503,headers}):route.fulfill({headers,json:{tasks,issues:['部分来源不可读']}})
    })
    // 任务投影使用夹具，目标仍经真实服务核对。分开等待服务响应和页面渲染。
    async function locate(){
      const [response]=await Promise.all([
        page.waitForResponse(base+'api/worlds/'+b+'/initialization',{timeout:15000}),
        dialog.getByText('运行中').click(),
      ])
      expect(response.status()).toBe(200)
      expect(response.headers()['x-fly-workspace']).toBe(scope)
      expect((await response.json()).world.id).toBe(b)
      await expect(page.locator('h1')).toHaveText('初始化工作台')
      await expect(page).toHaveURL(base.slice(0,-1)+tasks[0].href)
      await expect(page.getByLabel('切换世界')).toHaveValue(b)
    }
    await run({base,a,b,at,dialog,open,locate,setFailed:value=>{ failed=value }})
  })
}

test('任务刷新和返回恢复星图，失效目标退回，读取异常不报空',async({page,request})=>{
  await withTasks(page,request,async({base,b,at,dialog,open,locate,setFailed})=>{
    await page.goto(base)
    await page.getByRole('button',{name:'列表',exact:true}).click()
    await page.getByLabel('搜索世界').fill('南岛')
    await open()
    await expect(dialog).toContainText('部分来源')
    setFailed(true)
    const refresh=()=>page.getByRole('button',{name:'刷新任务'}).click()
    await refresh()
    await expect(dialog.getByRole('alert')).toContainText('读取失败')
    await expect(dialog).not.toContainText('暂无')
    setFailed(false)
    await refresh()
    await expect(dialog.getByRole('alert')).toContainText('部分来源')
    await locate()
    await page.reload()
    await page.getByRole('button',{name:'返回任务中心'}).click()
    await dialog.getByText('失效演绎').click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('link',{name:'返回所属空间'})).toHaveAttribute('href',at(b)+'&page=stories')
    await page.getByRole('button',{name:'返回任务中心'}).click()
    await page.keyboard.press('Escape')
    await expect(page.getByLabel('搜索世界')).toHaveValue('南岛')
    await expect(page.getByRole('region',{name:'世界列表'})).toBeVisible()
  })
})

test('各空间任务跨世界定位后返回原页面',async({page,request})=>{
  test.setTimeout(90000)
  await withTasks(page,request,async({base,a,at,open,dialog,locate})=>{
    for(const suffix of ['','&page=stories','&page=novels']){
      const url=base.slice(0,-1)+at(a)+suffix
      await page.goto(url)
      await open()
      await locate()
      await page.goBack()
      await dialog.getByRole('button',{name:'关闭任务中心'}).click()
      await expect(page).toHaveURL(url)
      await expect(page.getByLabel('切换世界')).toHaveValue(a,{timeout:15000})
    }
  })
})

test('停止批次仅从历史进入，重试后过滤其他批次并核对目标',async({page,request})=>{
  await withService('new',async base=>{
    const {scope}=await (await request.get(base+'api/workspace')).json()
    const headers={'X-Fly-Workspace':scope}
    const {id:worldId}=await (await request.post(base+'api/worlds',{data:{name:'测试世界'}})).json()
    const id=crypto.randomUUID(), batch={id:crypto.randomUUID(),status:'cancelled',chapterCount:3}
    await page.route('**/novels',route=>route.fulfill({headers,json:[{id,worldId,writable:true,source:'linked',title:'归航',chapterCount:0,status:'existing'}]}))
    await page.route('**/novels/'+id,route=>route.fulfill({headers,json:{id,worldId}}))
    let first=true
    await page.route('**/batches',route=>{
      if(first){first=false;return route.fulfill({headers,status:503})}
      return route.fulfill({headers,json:{batches:[batch,{...batch,id:crypto.randomUUID(),status:'failed'}]}})
    })
    await page.route('**/batches/'+batch.id,route=>route.fulfill({headers,json:{batch}}))
    await page.goto(base+'#tasks')
    const dialog=page.getByRole('dialog')
    await expect(dialog).toContainText('暂无运行中')
    await dialog.getByText('停止批次历史').click()
    await expect(dialog.getByRole('alert')).toContainText('读取失败')
    await dialog.getByText('重试').click()
    await dialog.getByText('已停止',{exact:true}).click()
    await expect(page.getByText(/已定位作品/)).toContainText(batch.id)
    await page.goBack()
    await expect(dialog).toContainText(batch.id)
  })
})

test('设置按供应商增改删除，保护未提交密钥并区分失败与只读目录',async({page,request})=>{
  test.setTimeout(60000)
  await withService('new',async(base,cwd,restart)=>{
    await page.goto(base)
    const settings=page.getByRole('dialog',{name:'系统设置'})
    const click=name=>settings.getByRole('button',{name,exact:true}).click()
    const field=name=>settings.getByLabel(name,{exact:true})
    await page.getByRole('link',{name:'设置'}).click()
    await field('接口地址').fill('https://example.invalid/v1')
    await field('模型名称').fill('isolated-model')
    await field('凭据引用').fill('isolated-ref')
    const key='test-only-'+crypto.randomUUID()
    await field('API Key').fill(key)
    const providers=settings.getByRole('combobox',{name:'供应商'})
    page.once('dialog',d=>d.dismiss())
    await providers.selectOption('qwen')
    await expect(providers).toHaveValue('deepseek')
    page.once('dialog',d=>d.dismiss())
    await click('数据存储')
    await expect(field('API Key')).toHaveValue(key)
    page.once('dialog',d=>d.dismiss())
    await page.keyboard.press('Escape')
    await expect(field('API Key')).toHaveValue(key)
    await field('接口地址').fill('https://example.invalid/v1?bad')
    await click('保存配置')
    await expect(settings.getByRole('alert')).toContainText('baseURL')
    await expect(field('API Key')).toHaveValue(key)
    await field('接口地址').fill('https://example.invalid/v1')
    await click('保存配置')
    await expect(settings).toContainText('配置已保存')
    await expect(field('API Key')).toHaveValue('')
    const endpoint='api/settings/model-credentials'
    expect(await (await request.get(base+endpoint)).text()).not.toContain(key)
    await field('模型名称').fill('revised')
    await click('保存配置')
    await expect(settings).toContainText('配置已保存')
    await page.goto(await restart()+'#settings')
    await expect(field('模型名称')).toHaveValue('revised')
    await expect(settings.getByRole('combobox',{name:'供应商'}).locator('option:checked')).toContainText('已配置')
    page.once('dialog',d=>d.dismiss())
    await click('删除配置')
    await expect(field('模型名称')).toHaveValue('revised')
    page.once('dialog',d=>d.accept())
    await click('删除配置')
    await expect(settings).toContainText('配置已删除')
    await click('数据存储')
    await expect(settings).toContainText('不能切换目录')
    await page.route('**/'+endpoint,r=>r.fulfill({status:500,json:{error:'模型配置不可读'}}),{times:1})
    await page.reload()
    await expect(settings.getByRole('alert')).toContainText('不可读')
    await click('重试')
    await expect(field('模型名称')).toHaveValue('')
  })
})

test('设置在三个空间原路返回，取消切换保留路径，迁移再打开并重启读取',async({page,request})=>{
  test.setTimeout(90000)
  page.setDefaultTimeout(12000)
  const temp=fileURLToPath(new URL('../../../tmp/',import.meta.url))
  await mkdir(temp,{recursive:true})
  const cwd=await realpath(await mkdtemp(join(temp,'fly-settings-')))
  const root=join(cwd,'first'),target=join(cwd,'second'),config=join(cwd,'config.json')
  await mkdir(root)
  await writeFile(join(root,'fly-novel.json'),JSON.stringify({formatVersion:1}))
  await writeFile(config,'{}')
  await writeFile(config+'.storage.json',JSON.stringify({formatVersion:1,root}))
  let service=await start(cwd,'new',config)
  try {
    const {base}=service
    const created=await request.post(base+'api/worlds',{data:{name:'南岛'}})
    expect(created.status(),await created.text()).toBe(201)
    const {id}=await created.json()
    const {scope}=await (await request.get(base+'api/workspace')).json()
    const open=()=>page.getByRole('link',{name:'设置'}).click()
    const dialog=page.getByRole('dialog',{name:'系统设置'})
    const click=name=>dialog.getByRole('button',{name,exact:true}).click()
    const path=dialog.getByLabel('目标目录')
    for(const suffix of ['','&page=stories','&page=novels']){
      const url=base+'workbench?world='+id+'&scope='+scope+suffix
      await page.goto(url)
      await open()
      await click('数据存储')
      await expect(dialog.locator('output')).toHaveText(root)
      await click('关闭设置')
      await expect(page).toHaveURL(url)
      await expect(page.getByLabel('切换世界')).toHaveValue(id)
    }
    await open()
    await click('数据存储')
    await path.fill(join(root,'inside'))
    await click('检查目录')
    await expect(dialog.getByRole('alert')).toContainText('相互包含')
    await path.fill(target)
    await click('检查目录')
    page.once('dialog',d=>d.dismiss())
    await click('迁移并切换')
    await expect(path).toHaveValue(target)
    page.once('dialog',d=>d.accept())
    await click('迁移并切换')
    await expect(page).toHaveURL(base,{timeout:15000})
    expect((await (await request.get(base+'api/workspace')).json()).scope).not.toBe(scope)
    expect((await (await request.get(base+'api/worlds')).json()).worlds[0].id).toBe(id)
    await open()
    await click('数据存储')
    await expect(dialog.locator('output')).toHaveText(target)
    await path.fill(root)
    await click('检查目录')
    page.once('dialog',d=>d.accept())
    await click('打开已有目录')
    await expect(page).toHaveURL(base,{timeout:15000})
    await service.stop()
    service=await start(cwd,'new',config)
    expect((await (await request.get(service.base+'api/settings/storage')).json()).root).toBe(root)
    expect((await (await request.get(service.base+'api/workspace')).json()).scope).toBe(scope)
  }finally{
    await service.stop()
    await rm(cwd,{recursive:true,force:true})
  }
})

test('设置丢弃切根后迟到的检查结果，返回时只读新目录',async({page,request})=>{
  const cwd=await realpath(await mkdtemp(join(tmpdir(),'fly-settings-stale-')))
  const root=join(cwd,'a'),target=join(cwd,'b'),config=join(cwd,'config.json')
  for(const path of [root,target]){
    await mkdir(path)
    await writeFile(join(path,'fly-novel.json'),JSON.stringify({formatVersion:1}))
  }
  await writeFile(config,'{}')
  await writeFile(config+'.storage.json',JSON.stringify({formatVersion:1,root}))
  const service=await start(cwd,'new',config)
  const gate=Promise.withResolvers()
  const ready=Promise.withResolvers()
  try{
    const {base}=service
    await page.goto(base+'#settings')
    const dialog=page.getByRole('dialog',{name:'系统设置'})
    await dialog.getByText('数据存储').click()
    await dialog.getByLabel('目标目录').fill(target)
    await page.route('**/api/settings/storage',async route=>{
      const response=await route.fetch()
      ready.resolve()
      await gate.promise
      await route.fulfill({response})
    },{times:1})
    await dialog.getByText('检查目录').click()
    await ready.promise
    const change=await request.post(base+'api/settings/storage',{
      headers:{origin:new URL(base).origin},data:{action:'open',path:target},
    })
    expect(change.status()).toBe(200)
    await expect(dialog.getByRole('alert')).toContainText('数据目录已切换',{timeout:12000})
    gate.resolve()
    await expect(dialog.getByText('正在处理，请稍候…')).toHaveCount(0)
    await expect(dialog.getByText('打开已有目录')).toHaveCount(0)
    page.once('dialog',d=>d.accept())
    await dialog.getByLabel('关闭设置').click()
    await page.getByRole('link',{name:'设置'}).click()
    await dialog.getByText('数据存储').click()
    await expect(dialog.locator('output')).toHaveText(target)
  }finally{
    gate.resolve()
    await service.stop()
    await rm(cwd,{recursive:true,force:true})
  }
})

async function shelfBook(root,worldId,id,title,source=null){
  const dir=join(root,'novels',id)
  await mkdir(join(dir,'chapters'),{recursive:true})
  await writeFile(join(dir,'novel.json'),JSON.stringify({formatVersion:1,title,cover:null}))
  await writeFile(join(dir,'synopsis.md'),'')
  await writeFile(join(dir,'contents.json'),JSON.stringify({formatVersion:2,chapters:[]}))
  await writeFile(join(dir,'web-novel.json'),JSON.stringify({formatVersion:2,id,worldId,source,createdAt:new Date().toISOString()}))
}

test('作品书架使用真实目录，支持同名、键盘、窄屏、定位恢复及异常隔离',async({page,request})=>{
  test.setTimeout(90000)
  await withService('new',async(base,root,restart)=>{
    const create=async name=>(await (await request.post(base+'api/worlds',{data:{name}})).json()).id
    const world=await create('潮汐之境'), other=await create('初星')
    await page.setViewportSize({width:1280,height:720})
    const at='workbench?world='+world
    const main=page.locator('main')
    const space=name=>page.getByRole('navigation',{name:'工作空间'}).getByRole('link',{name,exact:true}).click()
    const picker=page.getByLabel('切换作品')
    await page.goto(base+at)
    await space('小说')
    await expect(main).toContainText('无需初始化世界')
    await expect(main.getByRole('button',{name:/新建小说/})).toBeEnabled()
    const ids=[1,2,3,4,5,6].map(n=>'11111111-2222-4333-8444-00000000000'+n)
    await shelfBook(root,world,ids[0],'两次归航')
    await page.reload()
    const cards=main.getByRole('listitem')
    await expect(cards).toHaveCount(1)
    const art=card=>card.locator('svg[viewBox="0 0 200 266"]').evaluate(el=>el.innerHTML)
    const first=await art(cards.first())
    for(const [i,title] of ['两次归航','山间','第四部','潮汐'].entries()){
      await shelfBook(root,world,ids[i+1],title,i===1?{storyRunId:crypto.randomUUID(),deliveryId:crypto.randomUUID()}:null)
    }
    await shelfBook(root,other,ids[5],'另一个世界')
    const bad=join(root,'novels',crypto.randomUUID())
    await mkdir(bad)
    await writeFile(join(bad,'web-novel.json'),Buffer.from([255]))
    await page.reload()
    await expect(cards).toHaveCount(5)
    await expect(main).toContainText('5 部作品')
    await expect(main).toContainText('关联失效')
    await expect(main).toContainText('未关联素材')
    await expect(main).not.toContainText('另一个世界')
    expect(await art(cards.first())).toBe(first)
    expect(await art(cards.nth(1))).not.toBe(first)
    const names=await picker.locator('option').allTextContents()
    expect(new Set(names).size).toBe(6)
    const worldName=page.locator('header label span:nth-child(2)')
    expect(await worldName.evaluate(el=>el.clientWidth>=el.scrollWidth)).toBe(true)
    await expect(page.getByLabel('切换世界')).toHaveAttribute('title','潮汐之境')
    await expect(main).not.toContainText('小说空间')
    expect(names[1]).toMatch(/^两次归航 · /)
    expect(names[1]).not.toContain('11111111')
    await expect(cards.first().locator('strong')).toHaveText(names[1])
    await expect(page.getByRole('complementary')).toContainText(names[1])
    expect(names[3]).toBe('山间')
    expect((await (await request.get(base+'api/tasks')).json()).issues).toEqual([])
    const link=cards.nth(1).getByRole('link')
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(picker).toHaveValue(ids[1])
    await expect(picker).toHaveAttribute('title',names[2])
    await expect(main).toContainText('小说空间')
    await page.goBack()
    await expect(link).toBeFocused()
    await page.goForward()
    await expect(picker).toHaveValue(ids[1])
    await picker.selectOption(ids[4])
    await expect(main.getByRole('heading',{name:'潮汐'})).toBeVisible()
    await page.reload()
    await expect(picker).toHaveValue(ids[4])
    await space('世界')
    await space('小说')
    await expect(picker).toHaveValue(ids[4])
    await space('世界')
    await writeFile(join(root,'novels',ids[4],'contents.json'),'{')
    await space('小说')
    await expect(main.getByRole('heading',{name:'全部作品'})).toBeVisible()
    await expect(cards).toHaveCount(5)
    await expect(cards.last()).toContainText('暂时不可读取')
    await expect(cards.last().getByRole('link')).toHaveCount(0)
    await expect(page.getByRole('navigation',{name:'工作台标签'})).not.toContainText('潮汐')
    await page.setViewportSize({width:360,height:780})
    expect(await main.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    await cards.first().getByRole('link').click()
    await expect(picker).toHaveValue(ids[0])
    await main.getByRole('link',{name:'全部作品'}).click()
    await expect(cards).toHaveCount(5)
    await page.goto(base+'workbench?world='+other+'&page=novel&id='+ids[0])
    await expect(page.getByRole('alert')).toBeVisible()
    const next=await restart()
    await page.goto(next+at+'&page=novels')
    await expect(cards).toHaveCount(5)
    expect(await art(cards.first())).toBe(first)
  })
})

test('手动建书 HTTP 校验名称、世界和数据根，重复请求在重启后仍只对应一本书',async({request})=>{
  await withService('new',async(base,root,restart)=>{
    const createWorld=async name=>(await (await request.post(base+'api/worlds',{data:{name}})).json()).id
    const world=await createWorld('山海'),other=await createWorld('荒原')
    const {scope}=await (await request.get(base+'api/workspace')).json()
    const path=id=>'api/worlds/'+id+'/novels'
    const post=(data,worldId=world,key=scope)=>request.post(base+path(worldId),{
      data,headers:key?{'X-Fly-Workspace':key}:{}
    })
    const id=crypto.randomUUID(),title='月'.repeat(48)
    for(const invalid of ['', ' 　',title+'亮','两行\n名称'])expect((await post({id,title:invalid})).status()).toBe(400)
    expect((await post({id,title,source:null})).status()).toBe(400)
    expect((await post({title})).status()).toBe(400)
    expect((await post({id,title},world,'')).status()).toBe(409)
    expect((await post({id,title},world,'other')).status()).toBe(409)
    expect((await post({id,title},crypto.randomUUID())).status()).toBe(404)
    expect((await post({storyRunId:crypto.randomUUID(),deliveryId:crypto.randomUUID(),confirm:true})).status()).toBe(409)
    const list=async()=> (await request.get(base+path(world))).json()
    expect(await list()).toEqual([])
    const input={id,title}
    const responses=await Promise.all([post(input),post(input),post(input)])
    for(const r of responses){
      expect(r.status()).toBe(201)
      expect(await r.json()).toEqual({id,worldId:world})
    }
    expect((await post(input,other)).status()).toBe(409)
    expect((await post({id,title:'修改'})).status()).toBe(409)
    expect((await request.get(base+path(other)+'/'+id)).status()).toBe(404)
    const before=await list()
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({id,worldId:world,title,source:'unlinked',chapterCount:0})
    base=await restart()
    expect((await post(input)).status()).toBe(201)
    expect(await list()).toEqual(before)
    const detail=await (await request.get(base+path(world)+'/'+id)).json()
    expect(detail.novel).toEqual({title,status:'existing',synopsis:'',chapters:[]})
    expect(detail.availability).toEqual({manual:true,ai:false,blockers:['unlinked']})
    expect((await (await request.get(base+'api/tasks')).json()).tasks).toEqual([])
  })
})

test('作品资料 HTTP 拒绝错根、跨世界和过时版本，重启后保留 Markdown',async({request})=>{
  await withService('new',async(base,root,restart)=>{
    const world=async name=>(await (await request.post(base+'api/worlds',{data:{name}})).json()).id
    const owner=await world('山海'),other=await world('另一世界')
    const {scope}=await (await request.get(base+'api/workspace')).json()
    const headers={'X-Fly-Workspace':scope}
    const id=crypto.randomUUID()
    const url=w=>base+'api/worlds/'+w+'/novels'
    await request.post(url(owner),{headers,data:{id,title:'原名'}})
    const read=async()=> (await request.get(url(owner)+'/'+id)).json()
    const {version}=await read()
    const data={action:'save-profile',version,title:'新名',synopsis:'  **星光**  \r\n\r\n原稿\n'}
    const save=(body=data,w=owner,key=scope)=>request.post(url(w)+'/'+id,{headers:{'X-Fly-Workspace':key},data:body})
    expect((await save(data,owner,'old')).status()).toBe(409)
    expect((await save(data,other)).status()).toBe(404)
    expect((await save({...data,title:'   '})).status()).toBe(400)
    expect((await save({...data,title:'字'.repeat(49)})).status()).toBe(400)
    expect((await save()).status()).toBe(200)
    expect((await save({...data,title:'冲突'})).status()).toBe(409)
    base=await restart()
    const updated=await read()
    expect(updated.novel).toMatchObject({title:data.title,synopsis:data.synopsis})
    expect(updated.version).not.toBe(version)
    expect((await save()).status()).toBe(200)
    expect((await save({...data,version:updated.version,synopsis:''})).status()).toBe(200)
    expect((await read()).novel.synopsis).toBe('')
  })
})

test('新建小说弹窗支持键盘、同名、丢失回执重试，创建后打开真实空目录',async({page,request})=>{
  test.setTimeout(90000)
  await withService('new',async(base,root,restart)=>{
    const world=(await (await request.post(base+'api/worlds',{data:{name:'白夜群岛'}})).json()).id
    const path=base+'api/worlds/'+world+'/novels'
    const list=async()=> (await request.get(path)).json()
    const open=page.getByRole('button',{name:'新建小说',exact:true})
    const dialog=page.getByRole('dialog',{name:'新建小说'})
    const field=dialog.getByRole('textbox',{name:'小说名称'})
    const submit=dialog.getByRole('button',{name:'创建小说'})
    const main=page.locator('main')
    const picker=page.getByLabel('切换作品')
    await page.goto(base+'workbench?world='+world+'&page=novels')
    await open.focus()
    await page.keyboard.press('Enter')
    await expect(field).toBeFocused()
    await expect(dialog).toContainText('白夜群岛')
    await expect(dialog).toContainText('创建后可随时补充简介和创作素材')
    await expect(submit).toBeDisabled()
    await field.fill(' 　 ')
    await expect(dialog.getByRole('alert')).toContainText('请输入')
    await expect(submit).toBeDisabled()
    await field.fill('长'.repeat(49))
    await expect(submit).toBeDisabled()
    await field.fill('长'.repeat(48))
    await expect(submit).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()
    await open.click()
    await expect(field).toHaveValue('')
    await dialog.getByRole('button',{name:'取消'}).click()
    await expect(open).toBeFocused()
    expect(await list()).toEqual([])
    const ids=[]
    let release
    const wait=new Promise(resolve=>{release=resolve})
    await page.route(path,async route=>{
      if(route.request().method()!=='POST')return route.continue()
      const data=route.request().postDataJSON()
      ids.push(data.id)
      if(ids.length===1){
        const response=await route.fetch()
        expect(response.status()).toBe(201)
        await wait
        return route.abort('failed')
      }
      await route.continue()
    })
    await open.click()
    await field.fill(' 北风之书 ')
    await submit.dblclick()
    await expect.poll(()=>ids.length).toBe(1)
    await expect(dialog.getByRole('button',{name:/创建中/})).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    release()
    await expect(dialog.getByRole('alert')).toContainText('重试')
    await expect(field).toHaveValue(' 北风之书 ')
    await field.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(main.getByRole('heading',{name:'章节目录'})).toBeVisible()
    await expect(main).toContainText('暂无章节')
    expect(ids).toEqual([ids[0],ids[0]])
    await expect(picker).toHaveValue(ids[0])
    await expect(page.getByRole('complementary').getByRole('link',{name:'北风之书'})).toBeVisible()
    await expect(page.getByRole('complementary').getByRole('link',{name:'章节目录'})).toHaveAttribute('aria-current','page')
    await expect(page.getByRole('navigation',{name:'工作台标签'})).toContainText('北风之书')
    expect(await list()).toHaveLength(1)
    await main.getByRole('link',{name:'全部作品'}).click()
    await expect(main).toContainText('1 部作品')
    await page.setViewportSize({width:360,height:780})
    await open.click()
    await expect(field).toBeFocused()
    await field.fill('北风之书')
    await expect(dialog.getByRole('status')).toContainText('仍可继续创建')
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth)).toBe(true)
    await submit.click()
    await expect(main).toContainText('暂无章节')
    expect(ids[2]).not.toBe(ids[0])
    await expect(picker).toHaveValue(ids[2])
    const books=await list()
    expect(books.map(row=>row.title)).toEqual(['北风之书','北风之书'])
    await page.reload()
    await expect(main).toContainText('暂无章节')
    const next=await restart()
    await page.goto(next+'workbench?world='+world+'&page=novel&id='+ids[2])
    await expect(main).toContainText('暂无章节')
    await main.getByRole('link',{name:'全部作品'}).click()
    await expect(main).toContainText('2 部作品')
  })
})

test('离开建书所在世界后丢弃迟到的成功响应',async({page,request})=>{
  await withService('new',async base=>{
    const create=async name=>(await (await request.post(base+'api/worlds',{data:{name}})).json()).id
    const a=await create('春城'), b=await create('冬港')
    const at=id=>base+'workbench?world='+id+'&page=novels'
    await page.goto(at(b))
    await expect(page.locator('main')).toContainText('冬港')
    await page.getByLabel('切换世界').selectOption(a)
    await page.getByRole('navigation',{name:'工作空间'}).getByRole('link',{name:'小说'}).click()
    await expect(page.locator('main')).toContainText('春城')
    const path=base+'api/worlds/'+a+'/novels'
    let release, saved
    const hold=new Promise(resolve=>{release=resolve})
    const published=new Promise(resolve=>{saved=resolve})
    await page.route(path,async route=>{
      if(route.request().method()!=='POST')return route.continue()
      const response=await route.fetch()
      saved()
      await hold
      await route.fulfill({response})
    })
    await page.getByRole('button',{name:'新建小说'}).click()
    await page.getByRole('textbox',{name:'小说名称'}).fill('旧世界作品')
    await page.getByRole('button',{name:'创建小说'}).click()
    await published
    await page.goBack()
    await expect(page.locator('h1')).toHaveText('春城')
    await page.getByLabel('切换世界').selectOption(b)
    await expect(page.locator('main')).toContainText('冬港')
    release()
    expect(await (await request.get(path)).json()).toHaveLength(1)
    await expect(page.getByLabel('切换世界')).toHaveValue(b)
    await expect(page.locator('main')).not.toContainText('旧世界作品')
  })
})

test('作品总览保护未保存修改、失败重试，同名更名同步导航并安全渲染 Markdown',async({page,request})=>{
  await withService('new',async base=>{
    const world=(await (await request.post(base+'api/worlds',{data:{name:'北境'}})).json()).id
    const {scope}=await (await request.get(base+'api/workspace')).json()
    const headers={'X-Fly-Workspace':scope}
    const endpoint=base+'api/worlds/'+world+'/novels'
    const id=crypto.randomUUID()
    for(const book of [{id,title:'原作'},{id:crypto.randomUUID(),title:'新作'}])
      expect((await request.post(endpoint,{headers,data:book})).status()).toBe(201)
    const main=page.locator('main'), side=page.getByRole('complementary')
    await page.goto(base+'workbench?world='+world+'&page=novel&id='+id)
    await side.getByRole('link',{name:'作品总览'}).click()
    await expect(main).toContainText('暂未填写简介')
    await expect(main).toContainText('可手动创作')
    await expect(main).toContainText('未关联素材')
    await expect(side.getByRole('link',{name:'作品总览'})).toHaveAttribute('aria-current','page')
    const edit=main.getByRole('button',{name:'编辑资料'})
    await edit.click()
    const dialog=page.getByRole('dialog',{name:'编辑资料'})
    const title=dialog.getByLabel('小说名称'),text=dialog.getByLabel('小说简介')
    const save=dialog.getByRole('button',{name:'保存修改'})
    await expect(title).toBeFocused()
    await expect(dialog.getByRole('status')).toHaveCount(0)
    await expect(save).toBeDisabled()
    await title.fill('  ')
    await expect(save).toBeDisabled()
    await title.fill('新作')
    await expect(dialog.getByRole('status')).toContainText('同名')
    const raw='  **星河**  \n\n> 北境\n\n<script>window.injected=1</script>\n\n[危险](javascript:alert(1))\n\n![远端](https://example.invalid/data.png)\n'
    await text.fill(raw)
    page.once('dialog',d=>d.dismiss())
    await text.press('Escape')
    await expect(text).toHaveValue(raw)
    page.once('dialog',d=>d.dismiss())
    await page.goBack()
    await expect(dialog).toBeVisible()
    await page.route(endpoint+'/'+id,route=>route.fulfill({status:500,headers,json:{error:'模拟写入失败'}}),{times:1})
    await save.click()
    await expect(dialog.getByRole('alert')).toContainText('模拟写入失败')
    await expect(text).toHaveValue(raw)
    await save.click()
    await expect(dialog).toHaveCount(0)
    await expect(main.locator('h1')).toHaveText('新作')
    await expect(main.locator('article strong')).toHaveText('星河')
    await expect(main.locator('article blockquote')).toContainText('北境')
    await expect(main.locator('article script,article img,article a')).toHaveCount(0)
    await expect(side).toContainText('新作 ·')
    await expect(page.getByLabel('切换作品').locator('option:checked')).toContainText('新作 ·')
    const tabs=page.getByRole('navigation',{name:'工作台标签'})
    await expect(tabs).not.toContainText('原作')
    await expect(tabs).toContainText('总览 · 新作')
    await page.reload()
    await page.setViewportSize({width:360,height:780})
    await edit.click()
    await expect(text).toHaveValue(raw)
    const second=await page.context().newPage()
    await second.goto(page.url())
    await second.getByRole('button',{name:'编辑资料'}).click()
    await second.getByLabel('小说简介').fill('另一窗口的新稿')
    await second.getByRole('button',{name:'保存修改'}).click()
    await expect(second.locator('article')).toContainText('另一窗口的新稿')
    await second.close()
    await text.fill('未提交的草稿')
    await save.click()
    await expect(dialog.getByRole('alert')).toContainText('其他窗口')
    await expect(text).toHaveValue('未提交的草稿')
    page.once('dialog',d=>d.accept())
    await dialog.getByRole('button',{name:'取消'}).click()
    await page.reload()
    await edit.click()
    await expect(text).toHaveValue('另一窗口的新稿')
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    await text.fill('')
    await save.click()
    await expect(main).toContainText('暂未填写简介')
    await side.getByRole('link',{name:'章节目录'}).click()
    await expect(main).toContainText('暂无章节')
    await page.goBack()
    await expect(edit).toBeVisible()
    await page.goForward()
    await expect(main).toContainText('暂无章节')
    await main.getByRole('link',{name:'全部作品'}).click()
    await expect(main.getByRole('link',{name:/新作/})).toHaveCount(2)
    expect((await (await request.get(endpoint+'/'+id)).json()).novel).toMatchObject({title:'新作',synopsis:''})
  })
})

test('空章 HTTP 按作品并发追加和幂等重试，重启后身份与真实章序不变',async({request})=>{
  await withService('new',async(base,root,restart)=>{
    const create=async name=>(await (await request.post(base+'api/worlds',{data:{name}})).json()).id
    const world=await create('初星'),other=await create('远山')
    const {scope}=await (await request.get(base+'api/workspace')).json()
    const headers={'X-Fly-Workspace':scope}
    const books=(w=world)=>base+'api/worlds/'+w+'/novels'
    const novelId=crypto.randomUUID(),second=crypto.randomUUID()
    for(const id of [novelId,second])expect((await request.post(books(),{headers,data:{id,title:'归航'}})).status()).toBe(201)
    const url=(id=novelId,w=world)=>books(w)+'/'+id+'/chapters'
    const list=async()=> (await request.get(url(),{headers})).json()
    const data={id:crypto.randomUUID(),novelId,title:'雪'.repeat(65)}
    const post=(input=data,path=url(),key=scope)=>request.post(path,{data:input,headers:{'X-Fly-Workspace':key}})
    for(const title of ['','　 ',data.title+'多','分\n行'])expect((await post({...data,title})).status()).toBe(400)
    expect((await post(data,url(),'old')).status()).toBe(409)
    expect((await post(data,url(second))).status()).toBe(400)
    expect((await post(data,url(novelId,other))).status()).toBe(404)
    expect((await list()).chapters).toEqual([])
    const inputs=[data,data,...Array.from({length:5},()=>({...data,id:crypto.randomUUID()}))]
    const replies=await Promise.all(inputs.map(input=>post(input)))
    for(const reply of replies)expect(reply.status()).toBe(201)
    expect(await replies[0].json()).toEqual(await replies[1].json())
    const before=await list()
    expect(before.chapters.map(c=>c.number)).toEqual([1,2,3,4,5,6])
    expect(new Set(before.chapters.map(c=>c.id))).toEqual(new Set(inputs.map(c=>c.id)))
    expect((await post({...data,title:'变更'})).status()).toBe(409)
    base=await restart()
    expect((await post()).status()).toBe(201)
    expect(await list()).toEqual(before)
    const item=url()+'/'+data.id
    expect((await request.get(url(second)+'/'+data.id)).status()).toBe(404)
    const chapter=await (await request.get(item)).json()
    expect(chapter).toMatchObject({id:data.id,body:'',evaluation:null})
    expect((await request.post(item,{headers,data:{action:'evaluate',version:chapter.version}})).status()).toBe(409)
    expect((await (await request.get(base+'api/tasks')).json()).tasks).toEqual([])
    expect((await (await request.get(books())).json()).find(b=>b.id===novelId).chapterCount).toBe(6)
  })
})

test('未初始化世界从建书到空章，重试丢失响应只写一次，数量和定位同步',async({page,request})=>{
  test.setTimeout(60000)
  await withService('new',async base=>{
    const world=(await (await request.post(base+'api/worlds',{data:{name:'星海'}})).json()).id
    const main=page.locator('main')
    await page.goto(base+'workbench?world='+world+'&page=novels')
    await main.getByRole('button',{name:'新建小说'}).click()
    await page.getByLabel('小说名称').fill('潮声')
    await page.getByRole('button',{name:'创建小说'}).click()
    const first=main.getByRole('button',{name:'新建第一章'})
    await first.click()
    const field=page.getByRole('dialog').getByLabel('章节标题')
    const submit=page.getByRole('button',{name:'仅创建'})
    await expect(field).toBeFocused()
    await expect(submit).toBeDisabled()
    await field.press('Escape')
    await expect(first).toBeFocused()
    await first.click()
    await field.fill('　 ')
    await expect(submit).toBeDisabled()
    await field.fill('章'.repeat(66))
    await expect(submit).toBeDisabled()
    await field.fill('归来')
    const ids=[]
    await page.route('**/chapters',async route=>{
      if(route.request().method()!=='POST')return route.continue()
      ids.push(route.request().postDataJSON().id)
      if(ids.length===1){
        expect((await route.fetch()).status()).toBe(201)
        return route.abort('failed')
      }
      await route.continue()
    })
    await submit.dblclick()
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
    await expect(field).toHaveValue('归来')
    expect(ids).toHaveLength(1)
    await field.press('Enter')
    const selected=main.getByRole('option',{selected:true})
    await expect(selected).toHaveText('第 1 章归来')
    expect(ids).toEqual([ids[0],ids[0]])
    await page.setViewportSize({width:360,height:780})
    await main.getByLabel('搜索章节标题').fill('不存在')
    await expect(main).toContainText('没有匹配的章节')
    await main.getByRole('button',{name:/正序/}).click()
    await main.getByRole('button',{name:'新建章节'}).click()
    await expect(page.getByRole('dialog')).toContainText('预计为第 2 章')
    await field.fill('归来')
    await submit.click()
    await expect(selected).toHaveText('第 2 章归来')
    await expect(main.getByRole('option').first()).toHaveAttribute('aria-selected','true')
    await expect(main.getByLabel('搜索章节标题')).toHaveValue('')
    expect(ids[2]).not.toBe(ids[0])
    await page.getByRole('complementary').getByRole('link',{name:'作品总览'}).click()
    await expect(main).toContainText('2 章')
    await main.getByRole('link',{name:/章节目录/}).click()
    await expect(selected).toHaveText('第 2 章归来')
    await main.getByRole('link',{name:'全部作品'}).click()
    await expect(main.getByRole('listitem')).toContainText('2 章')
  })
})

async function directoryFixture(root,worldId,id,title,count){
 const dir=join(root,'novels',id)
 await mkdir(dir,{recursive:true})
 await mkdir(join(dir,'chapters'))
 const names=['潮声初起','天文台的来信','逆流的船','灯塔以北','消失的坐标','海底的月亮','风暴将至','候鸟归来','午夜航线','旧城的钟声','白昼流星','最后的渡口']
 const chapters=Array.from({length:count},(_,i)=>{
   const id=crypto.randomUUID()
   return {id,title:names[i%names.length]+(i>=names.length?' · '+(1+Math.floor(i/names.length)):''),path:'chapters/'+id+'.md',reportPath:null}
 })
 for(let i=0;i<count;i+=32)await Promise.all(chapters.slice(i,i+32).map(row=>writeFile(join(dir,row.path),'',{flag:'wx'})))
 await writeFile(join(dir,'novel.json'),JSON.stringify({formatVersion:1,title,cover:null}))
 await writeFile(join(dir,'synopsis.md'),'')
 await writeFile(join(dir,'contents.json'),JSON.stringify({formatVersion:2,chapters}))
 await writeFile(join(dir,'web-novel.json'),JSON.stringify({formatVersion:2,id,worldId,source:null,createdAt:new Date().toISOString()}))
 return chapters
}

test('千章目录一次查询，检索保留章号、首末定位、键盘与跨作品恢复并追加',async({page,request})=>{
  test.setTimeout(90000)
  await withService('new',async(base,root)=>{
    const world=(await (await request.post(base+'api/worlds',{data:{name:'星海'}})).json()).id
    const id=crypto.randomUUID(),second=crypto.randomUUID()
    const chapters=await directoryFixture(root,world,id,'千章',1000)
    await shelfBook(root,world,second,'另一本')
    const calls=[]
    page.on('request',r=>{if(r.url().includes('/novels/'))calls.push(r.url())})
    const url=base+'workbench?world='+world+'&page=novel&id='+id
    const main=page.locator('main')
    const rows=main.getByRole('option')
    const selected=main.getByRole('option',{selected:true})
    const box=main.getByRole('listbox')
    const search=main.getByLabel('搜索章节标题')
    const timings={}
    async function time(name,run){const start=performance.now();await run();timings[name]=Math.round(performance.now()-start)}
    await time('加载',async()=>{await page.goto(url);await main.locator('[role=option]').nth(999).waitFor({state:'attached'})})
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('/'+id+'/chapters')
    await time('搜索',async()=>{await search.fill('潮声');await expect(main.locator('[role=option]')).toHaveCount(84)})
    await expect(rows.nth(1)).toContainText('第 13 章')
    await search.fill('')
    await time('倒序',async()=>{await main.getByRole('button',{name:/正序/}).click();await expect(main.locator('[role=option]').first()).toContainText('第 1000 章')})
    await main.getByLabel('章号',{exact:true}).fill('786')
    await time('定位',async()=>{await main.getByRole('button',{name:'定位'}).click();await expect(main.locator('[aria-selected=true]')).toContainText('第 786 章')})
    await expect(selected).toBeInViewport()
    await box.press('ArrowDown')
    await expect(selected).toContainText('第 785 章')
    await expect(page).toHaveURL(new RegExp(chapters[784].id))
    expect(calls).toHaveLength(1)
    const scroll=await box.evaluate(el=>el.scrollTop)
    expect(scroll).toBeGreaterThan(0)
    await page.reload()
    await expect(selected).toContainText('第 785 章')
    await expect.poll(()=>box.evaluate(el=>el.scrollTop)).toBe(scroll)
    await page.getByLabel('切换作品').selectOption(second)
    await expect(main).toContainText('暂无章节')
    await page.getByLabel('切换作品').selectOption(id)
    await expect(selected).toContainText('第 785 章')
    await expect(selected).toBeInViewport()
    const spaces=page.getByRole('navigation',{name:'工作空间'})
    await spaces.getByRole('link',{name:'世界',exact:true}).click()
    await expect(main.locator('h1')).toHaveText('星海')
    await spaces.getByRole('link',{name:'小说',exact:true}).click()
    await expect(selected).toContainText('第 785 章')
    await page.setViewportSize({width:390,height:844})
    await main.getByRole('button',{name:'首章'}).click()
    await expect(selected).toContainText('第 1 章')
    await expect(selected).toBeInViewport()
    await main.getByRole('button',{name:'末章'}).click()
    await expect(selected).toContainText('第 1000 章')
    await expect(selected).toBeInViewport()
    expect(await main.evaluate(el=>el.scrollWidth===el.clientWidth)).toBe(true)
    await main.getByRole('button',{name:'新建章节'}).click()
    await page.getByRole('dialog').getByLabel('章节标题').fill('星路尽头')
    await time('追加',async()=>{await page.getByRole('button',{name:'仅创建'}).click();await expect(main.locator('[aria-selected=true]')).toContainText('第 1001 章',{timeout:20000})})
    await expect(selected).toBeInViewport()
    console.log('千章 Chrome 端到端耗时 ms',timings)
  })
})

test('空白世界的手动创作全链路，同源重启后恢复资料、章节身份与目录位置',async({page,request})=>{
  test.setTimeout(90000)
  await withService('new',async(base,root,restart)=>{
    const get=async path=>{
      const response=await request.get(base+'api/'+path)
      expect(response.status()).toBe(200)
      return response.json()
    }
    expect((await get('settings/model-credentials')).providers.every(p=>p.status!=='configured')).toBe(true)
    const dialog=page.getByRole('dialog'),main=page.locator('main')
    const side=name=>page.getByRole('complementary').getByRole('link',{name,exact:true}).click()
    const space=name=>page.getByRole('navigation',{name:'工作空间'}).getByRole('link',{name,exact:true}).click()
    await page.goto(base)
    await page.getByRole('button',{name:'创建世界'}).first().click()
    await dialog.getByLabel('世界名称').fill('静海')
    await dialog.getByRole('button',{name:'创建并定位'}).click()
    await expect(page.getByRole('complementary')).toContainText('未初始化')
    await page.getByRole('link',{name:'进入世界'}).click()
    await space('小说')
    const world=(await get('worlds')).worlds[0]
    expect(world.deliveryId).toBeUndefined()
    const path='worlds/'+world.id
    expect(await get(path+'/story-runs')).toEqual([])
    await main.getByRole('button',{name:'新建小说'}).click()
    await dialog.getByLabel('小说名称').fill('初稿')
    await dialog.getByRole('button',{name:'创建小说'}).click()
    await expect(main).toContainText('暂无章节')
    const novelId=await page.getByLabel('切换作品').inputValue()
    const title='雨落之前', synopsis='**夜航**  \n\n> 海上升起了月亮。\n'
    await side('作品总览')
    await main.getByRole('button',{name:'编辑资料'}).click()
    await dialog.getByLabel('小说名称').fill(title)
    await dialog.getByLabel('小说简介').fill(synopsis)
    await dialog.getByRole('button',{name:'保存修改'}).click()
    await expect(main.locator('h1')).toHaveText(title)
    await expect(main.locator('article strong')).toHaveText('夜航')
    await side('章节目录')
    const ids=[]
    const selected=main.getByRole('option',{selected:true})
    for(const chapter of ['归来','渡口','归来']){
      await main.getByRole('button',{name:ids.length?'新建章节':'新建第一章'}).click()
      await dialog.getByLabel('章节标题').fill(chapter)
      await dialog.getByRole('button',{name:'仅创建'}).click()
      await expect(selected).toHaveText('第 '+(ids.length+1)+' 章'+chapter)
      await expect(page).toHaveURL(/&item=[\da-f-]+$/)
      ids.push(new URL(page.url()).searchParams.get('item'))
    }
    expect(new Set(ids).size).toBe(3)
    const folder=join(root,'novels',novelId)
    const json=async name=>JSON.parse(await readFile(join(folder,name),'utf8'))
    expect(await json('web-novel.json')).toMatchObject({id:novelId,worldId:world.id,source:null})
    const contents=await json('contents.json')
    expect(contents.chapters.map(c=>c.id)).toEqual(ids)
    expect(await readdir(join(folder,'chapters'))).toHaveLength(3)
    for(const row of contents.chapters){
      expect(row.reportPath).toBeNull()
      expect(await readFile(join(folder,row.path))).toHaveLength(0)
    }
    await side('作品总览')
    await expect(main).toContainText('3 章')
    await side('全部作品')
    await expect(main.getByRole('listitem')).toContainText(title)
    await expect(main.getByRole('listitem')).toContainText('3 章')
    await main.getByRole('link',{name:/雨落之前/}).click()
    await expect(selected).toContainText('第 3 章')
    await main.getByRole('button',{name:/正序/}).click()
    await main.getByLabel('搜索章节标题').fill('归')
    await expect(main.getByRole('option')).toHaveCount(2)
    await space('世界')
    await expect(main.locator('h1')).toHaveText('静海')
    await space('小说')
    await expect(selected).toContainText('第 3 章')
    await page.reload()
    await expect(selected).toContainText('第 3 章')
    expect(await restart(true)).toBe(base)
    await page.reload()
    await expect(page.getByLabel('切换作品')).toHaveValue(novelId)
    await expect(main.getByLabel('搜索章节标题')).toHaveValue('归')
    await expect(main.getByRole('option').first()).toHaveAttribute('aria-selected','true')
    await expect(selected).toContainText('第 3 章')
    const detail=await get(path+'/novels/'+novelId)
    expect(detail.novel).toMatchObject({title,synopsis})
    expect(detail.novel.chapters.map(c=>c.id)).toEqual(ids)
    expect(detail.novel.chapters.map(c=>c.number)).toEqual([1,2,3])
    expect(detail.availability.manual).toBe(true)
    expect(detail.availability.ai).toBe(false)
    expect(await json('contents.json')).toEqual(contents)
    expect(await get('tasks')).toMatchObject({tasks:[],issues:[]})
  })
})

test('写作工作台读取原文、切章、标签去重与关闭、建章和返回目录',async({page,request})=>{
 test.setTimeout(90000)
 await withService('new',async(base,root)=>{
  const world=(await (await request.post(base+'api/worlds',{data:{name:'远海'}})).json()).id
  const id=crypto.randomUUID()
  const chapters=await directoryFixture(root,world,id,'潮汐',1000)
  const {scope}=await (await request.get(base+'api/workspace')).json()
  const path=base+'api/worlds/'+world+'/novels/'+id+'/drafts/'
  const body='  \r\n潮声。\n\n---\r\n\r\n　　**夜**  \n'
  for(const [index,text] of [[0,body],[1,'另一章']]){
   const data={worldId:world,novelId:id,id:chapters[index].id,requestId:crypto.randomUUID(),title:'同名',body:text,baseRevision:0}
   expect((await request.post(path+data.id,{headers:{'X-Fly-Workspace':scope},data})).status()).toBe(200)
  }
  const url=base+'workbench?world='+world+'&page=novel&id='+id
  const requests=[]
  page.on('request',r=>{if(r.url().startsWith(path))requests.push(r.method())})
  await page.goto(url)
  const main=page.locator('main'),tabs=page.getByRole('navigation',{name:'工作台标签'})
  const search=main.getByLabel('搜索章节标题')
  await search.fill('同名')
  await main.getByRole('button',{name:/正序/}).click()
  await main.getByRole('option').last().locator('strong').click()
  const pre=main.locator('.cm-content')
  const lines=()=>pre.locator('.cm-line').evaluateAll(rows=>rows.map(r=>r.textContent).join('\n'))
  await expect(pre).toBeVisible()
  expect(await lines()).toBe(body.replaceAll('\r\n','\n'))
  expect(requests).toEqual(['GET'])
  const side=main.getByRole('region',{name:'轻量章节目录'})
  const open=n=>side.getByRole('button',{name:new RegExp('^第 '+n+' 章')}).click()
  const extra=n=>side.getByRole('button',{name:'在新标签打开第 '+n+' 章',exact:true}).click()
  const writing=tabs.locator('a[href*="page=writing"]')
  await expect(side.locator('[data-current]')).toHaveCount(1000)
  await search.fill('同名')
  await side.getByRole('button',{name:/正序/}).click()
  await extra(2)
  await expect(pre).toHaveText('另一章')
  await extra(1)
  await expect(writing).toHaveCount(2)
  await expect(search).toHaveValue('同名')
  await expect(side.getByRole('button',{name:/倒序/})).toBeVisible()
  await writing.filter({hasText:'第 2 章'}).click()
  await expect(pre).toHaveText('另一章')
  await expect(side.locator('[aria-current=page]')).toContainText('第 2 章')
  await tabs.getByRole('button',{name:/关闭第 2 章/}).click()
  await expect.poll(lines).toBe(body.replaceAll('\r\n','\n'))
  await expect(writing).toHaveCount(1)
  await main.getByRole('button',{name:'收起目录'}).click()
  await expect(side).toBeHidden()
  await main.getByRole('button',{name:'展开目录'}).click()
  await side.getByLabel('章号',{exact:true}).fill('986')
  await side.getByRole('button',{name:'定位'}).click()
  await expect(side.locator('[data-located=true]')).toBeInViewport()
  await open(986)
  await expect(main).toContainText('本章暂无正文')
  await expect(writing).toHaveCount(1)
  await side.getByText('完整章节目录').click()
  await expect(search).toHaveValue('同名')
  await expect(main.getByRole('option',{selected:true})).toContainText('第 1 章')
  await expect(main.getByRole('button',{name:/倒序/})).toBeVisible()
  await page.getByRole('complementary').getByText('作品总览').click()
  await main.getByText('继续写作').click()
  await expect(page).toHaveURL(new RegExp(chapters[985].id))
  await page.reload()
  await expect(side.locator('[aria-current=page]')).toContainText('第 986 章')
  const spaces=page.getByRole('navigation',{name:'工作空间'})
  await spaces.getByText('世界').click()
  await expect(main.locator('h1')).toHaveText('远海')
  await spaces.getByText('小说').click()
  await expect(side.locator('[aria-current=page]')).toContainText('第 986 章')
  for(const action of ['仅创建','创建并写作']){
   await side.getByText('新建章节').click()
   await page.getByRole('dialog').getByLabel('章节标题').fill('归帆')
   await page.getByRole('dialog').getByText(action).click()
   await expect(side.locator('[data-located=true]')).toContainText(action==='仅创建'?'第 1001 章':'第 1002 章')
   await expect(side.locator('[aria-current=page]')).toContainText(action==='仅创建'?'第 986 章':'第 1002 章')
  }
  await expect(main.getByLabel('章节标题',{exact:true})).toHaveValue('归帆')
  expect(requests.every(method=>method==='GET')).toBeTruthy()
 })
})

test('写作工作台拒绝迟到稿件，支持重试、失效返回和完整目录滚动恢复',async({page,request})=>{
 await withService('new',async(base,root)=>{
  const world=(await (await request.post(base+'api/worlds',{data:{name:'远海'}})).json()).id
  const id=crypto.randomUUID()
  const rows=await directoryFixture(root,world,id,'航线',65)
  const url=base+'workbench?world='+world+'&page=novel&id='+id
  await page.goto(url)
  const main=page.locator('main')
  await main.getByRole('button',{name:'末章'}).click()
  const list=main.getByRole('listbox')
  const offset=await list.evaluate(el=>el.scrollTop)
  expect(offset).toBeGreaterThan(0)
  await main.getByRole('option',{selected:true}).locator('strong').click()
  await expect(main.getByLabel('章节标题',{exact:true})).toHaveValue(rows[64].title)
  const path=base+'api/worlds/'+world+'/novels/'+id+'/drafts/'
  let release
  const wait=new Promise(resolve=>{release=resolve})
  await page.route(path+rows[0].id,async route=>{
    const response=await route.fetch()
    await wait
    await route.fulfill({response})
  })
  const side=main.getByRole('region',{name:'轻量章节目录'})
  const open=n=>side.getByRole('button',{name:new RegExp('^第 '+n+' 章')}).click()
  try{
   await open(1)
   await expect(main).toContainText('正在读取稿件')
   await open(2)
   await expect(main.getByLabel('章节标题',{exact:true})).toHaveValue(rows[1].title)
  }finally{release()}
  await expect(main.getByLabel('章节标题',{exact:true})).toHaveValue(rows[1].title)
  await page.route(path+rows[2].id,route=>route.abort(),{times:1})
  await open(3)
  await expect(main.getByRole('alert')).toContainText('读取失败')
  await expect(main.locator('pre')).toHaveCount(0)
  await main.getByText('重新读取').click()
  await expect(main.getByLabel('章节标题',{exact:true})).toHaveValue(rows[2].title)
  await side.getByText('完整章节目录').click()
  await expect(main.getByRole('option',{selected:true})).toContainText('第 65 章')
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBe(offset)
  await page.goto(url.replace('page=novel','page=writing')+'&item='+crypto.randomUUID())
  await expect(main.getByRole('alert')).toContainText('未找到指定章节')
  await main.getByText('返回章节目录').click()
  await main.getByText('新建章节').click()
  await page.getByRole('dialog').getByLabel('章节标题').fill('新航道')
  await page.getByRole('dialog').getByText('创建并写作').click()
  await expect(main.getByLabel('章节标题',{exact:true})).toHaveValue('新航道')
  await expect(main).toContainText('本章暂无正文')
  const pending=join(root,'novels',id,'chapters','.pending.json')
  await writeFile(pending,JSON.stringify({formatVersion:3,operation:'revise',number:1,entry:rows[0]}),{flag:'wx'})
  await page.goto(url.replace('page=novel','page=writing')+'&item='+rows[0].id)
  await expect(main.getByText(/章节写入中或有待核查/)).toBeVisible()
  await expect(main.getByText(/章节正在保存或存在待核查/)).toBeVisible()
  await expect(side.getByText('新建章节')).toHaveCount(0)
  await expect(main.locator('pre')).toHaveCount(0)
 })
})

test('写作工作台只读绑定展示真实正文且无建章操作',async({page,request})=>{
 const temp=fileURLToPath(new URL('../../../tmp/',import.meta.url))
 const cwd=await realpath(await mkdtemp(join(temp,'fly-writing-')))
 const root=join(cwd,'data'),config=join(cwd,'config.json')
 const worldId=crypto.randomUUID(),id=crypto.randomUUID()
 try{
  await mkdir(root)
  await writeFile(join(root,'fly-novel.json'),JSON.stringify({formatVersion:1}))
  const [chapter]=await directoryFixture(cwd,worldId,id,'只读航线',1)
  const novelDirectory=join(cwd,'novels',id)
  await writeFile(join(novelDirectory,chapter.path),'只读原稿')
  await writeFile(config,JSON.stringify({novels:[{id,worldId,novelDirectory,storyRunDirectory:'absent',worldDeliveryPath:'none'}]}))
  await writeFile(config+'.storage.json',JSON.stringify({formatVersion:1,root}))
  const service=await start(cwd,'new',config)
  try{
   expect((await request.post(service.base+'api/worlds',{data:{id:worldId,name:'海'}})).status()).toBe(201)
   await page.goto(service.base+'workbench?world='+worldId+'&page=writing&id='+id+'&item='+chapter.id)
   await expect(page.locator('pre')).toHaveText('只读原稿')
   await expect(page.locator('main')).toContainText('只读作品')
   await expect(page.getByRole('button',{name:'新建章节'})).toHaveCount(0)
  }finally{await service.stop()}
 }finally{await rm(cwd,{recursive:true,force:true})}
})

async function localFixture(request,base,root,body=''){
 const world=(await (await request.post(base+'api/worlds',{data:{name:'晨星'}})).json()).id
 const id=crypto.randomUUID()
 const rows=await directoryFixture(root,world,id,'灯塔',3)
 const {scope}=await (await request.get(base+'api/workspace')).json()
 const url=base+'workbench?world='+world+'&scope='+scope+'&page=writing&id='+id+'&item='
 const path=base+'api/worlds/'+world+'/novels/'+id+'/drafts/'
 const headers={'X-Fly-Workspace':scope}
 async function write(index,body,baseRevision=0){
  const data={worldId:world,novelId:id,id:rows[index].id,requestId:crypto.randomUUID(),title:'归帆',body,baseRevision}
  expect((await request.post(path+data.id,{headers,data})).status()).toBe(200)
 }
 await write(0,body)
 await write(1,'')
 return {url:url+rows[0].id,write,read:async()=> (await request.get(path+rows[0].id,{headers})).json()}
}
const drafts=page=>page.evaluate(async()=>new Promise((resolve,reject)=>{
 const db=indexedDB.open('fly.local-drafts')
 db.onerror=()=>reject(db.error)
 db.onsuccess=()=>{
  const r=db.result.transaction('drafts').objectStore('drafts').getAll()
  r.onsuccess=()=>{resolve(r.result);db.result.close()}
  r.onerror=()=>reject(r.error)
 }
}))
test('本地稿件原文、模式、组合输入、排版、专注及服务端修订变化',async({page,request})=>{
 await withService('new',async(base,root)=>{
  const raw='\ufeff　\t北岸🌕  \r\n---\r\n\r\n## 晨雾\n\n**潮声** 与 *雨*\r\n> 信\n\n- 灯塔\n\n尾  \r'
  const {url,read,write}=await localFixture(request,base,root,raw)
  const server=await read()
  expect(server.body).toBe(raw)
  await page.goto(url)
  const cm=page.locator('.cm-content')
  const button=name=>page.getByRole('button',{name,exact:true})
  await expect(cm.locator('.cm-strong')).toBeVisible()
  await button('即时渲染').click()
  await expect(cm.locator('.cm-strong')).toHaveCount(0)
  await button('排版设置').click()
  await page.getByLabel('字号',{exact:true}).press('ArrowRight')
  await button('完成').click()
  await expect(page.locator('.cm-scroller')).toHaveCSS('font-size','19px')
  expect(await drafts(page)).toEqual([])
  const title=page.getByLabel('章节标题',{exact:true})
  await title.fill('')
  await expect(page.getByRole('alert')).toContainText('请输入章节标题')
  await page.keyboard.press('Control+s')
  await expect.poll(async()=> (await drafts(page))[0]?.title).toBe('')
  expect((await drafts(page))[0].body).toBe(raw)
  await title.fill('风'.repeat(66))
  await expect(page.getByRole('alert')).toContainText('65')
  await title.fill('海上')
  await cm.press('Control+Home')
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition',{text:'chao',selectionStart:4,selectionEnd:4})
  await cdp.send('Input.insertText',{text:'潮'})
  await button('原文模式').click()
  await button('撤销').click()
  await expect(cm.locator('.cm-line').first()).not.toContainText('潮')
  await button('重做').click()
  await expect(cm.locator('.cm-line').first()).toContainText('潮')
  await button('专注模式').click()
  await expect(page.getByRole('navigation',{name:'工作台标签'})).toBeHidden()
  await button('查找与替换').click()
  await expect(page.locator('.cm-search')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button('退出专注模式')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button('专注模式')).toBeVisible()
  await expect.poll(async()=> (await drafts(page))[0]?.body).toBe('潮'+raw)
  expect(await read()).toEqual(server)
  await page.reload()
  await expect(title).toHaveValue('海上')
  await expect(page.locator('.cm-scroller')).toHaveCSS('font-size','19px')
  await page.setViewportSize({width:390,height:844})
  await expect(button('专注模式')).toBeInViewport()
  expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBeTruthy()
  await write(0,'后来',server.revision)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('服务端稿件已发生变化')
  await expect(cm).toHaveCount(0)
  await expect(page.locator('main')).toContainText('后来')
  await page.locator('details summary').click()
  expect(await page.locator('details pre').textContent()).toBe('潮'+raw)
 })
})
test('本地稿件空章、同名多标签切换独立撤销、关闭重开、双窗口和离线取回',async({page,request,context})=>{
 await withService('new',async(base,root)=>{
  const {url}=await localFixture(request,base,root)
  const cm=page.locator('.cm-content')
  const tabs=page.getByRole('navigation',{name:'工作台标签'})
  await page.goto(url)
  await cm.pressSequentially('first')
  await page.getByLabel('在新标签打开第 2 章').click()
  await expect(cm).not.toContainText('first')
  await cm.pressSequentially('second')
  await tabs.getByText(/第 1 章/).click()
  await expect(cm).toContainText('first')
  await cm.press('Control+z')
  await expect(cm).not.toContainText('first')
  await cm.press('Control+y')
  await expect(cm).toContainText('first')
  await tabs.getByText(/第 2 章/).click()
  await expect(cm).toContainText('second')
  await cm.press('Control+z')
  await expect(cm).not.toContainText('second')
  await tabs.getByLabel(/关闭第 2 章/).click()
  await expect(cm).toContainText('first')
  await page.reload()
  await expect(cm).toContainText('first')
  const other=await context.newPage()
  await other.goto(url)
  await expect(other.locator('.cm-content')).toContainText('first')
  await other.locator('.cm-content').pressSequentially('other')
  await expect(other.locator('main')).toContainText('本地已暂存')
  await other.close()
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('多个未同步副本')
  await expect(page.locator('details')).toHaveCount(2)
  await page.route('**/api/**',r=>r.abort())
  await page.reload()
  await expect(page.locator('details')).toHaveCount(2)
  expect((await page.locator('details pre').allTextContents()).sort()).toEqual(['first','otherfirst'])
 })
})

test('本地稿件配额、事务中止和数据库不可用时保留内存并拦截离开',async({page,request})=>{
 await withService('new',async(base,root)=>{
  const {url}=await localFixture(request,base,root)
  await page.addInitScript(()=>{
   window.fail='unavailable'
   const open=IDBFactory.prototype.open
   IDBFactory.prototype.open=function(...args){
    if(window.fail==='unavailable')throw new DOMException('blocked','SecurityError')
    return open.apply(this,args)
   }
   const put=IDBObjectStore.prototype.put
   IDBObjectStore.prototype.put=function(...args){
    if(window.fail==='quota')throw new DOMException('quota','QuotaExceededError')
    const result=put.apply(this,args)
    if(window.fail==='abort')this.transaction.abort()
    return result
   }
  })
  await page.goto(url)
  const cm=page.locator('.cm-content')
  await cm.pressSequentially('safe')
  await expect(page.getByRole('alert')).toContainText('仍在内存')
  await page.evaluate(()=>window.fail='quota')
  await page.getByText('完整章节目录').click()
  await expect(page.getByRole('alert')).toContainText('空间不足')
  await page.getByLabel(/关闭第 1 章/).click()
  await expect(cm).toContainText('safe')
  await page.evaluate(()=>window.fail='abort')
  await page.getByRole('button',{name:'重试暂存'}).click()
  await expect(page.getByRole('alert')).toContainText('本地存储不可用')
  expect(await drafts(page)).toEqual([])
  const ready=page.waitForEvent('download')
  await page.getByText('导出正文').click()
  expect(await readFile(await (await ready).path(),'utf8')).toBe('safe')
  await page.evaluate(()=>window.fail='')
  await page.getByRole('button',{name:'重试暂存'}).click()
  await expect(page.locator('main')).toContainText('本地已暂存')
  expect((await drafts(page))[0].body).toBe('safe')
  await page.getByText('完整章节目录').click()
  await expect(cm).toHaveCount(0)
 })
})
test('本地稿件长文连续输入、迟到暂存回执及服务端原稿不变',async({page,request})=>{
 await withService('new',async(base,root)=>{
  const raw=('　　黎明前的海港。'.repeat(10)+'\r\n').repeat(2200)
  const {url,read}=await localFixture(request,base,root,raw)
  const server=await read()
  await page.goto(url)
  const cm=page.locator('.cm-content')
  await expect(cm).toBeVisible()
  await page.evaluate(()=>{
    const on=IDBTransaction.prototype.addEventListener
    window.hold=true
    window.acks=[]
    IDBTransaction.prototype.addEventListener=function(event,f,...rest){
      if(event==='complete'&&this.mode==='readwrite'){
       return on.call(this,event,e=>{if(window.hold)window.acks.push(()=>f.call(this,e));else f.call(this,e)},...rest)
      }
      return on.call(this,event,f,...rest)
    }
  })
  await cm.press('Control+Home')
  const start=Date.now()
  await page.keyboard.insertText('潮')
  const edit=Date.now()
  await page.keyboard.press('Control+s')
  await page.waitForFunction(()=>window.acks.length)
  console.log('长文字符',raw.length,'单次插入 ms',edit-start,'快捷暂存到事务完成含轮询 ms',Date.now()-edit)
  await page.keyboard.insertText('汐')
  await page.evaluate(()=>window.acks.shift()())
  await page.waitForFunction(()=>window.acks.length)
  await expect(page.locator('main')).toContainText('正在暂存')
  await page.evaluate(()=>{window.hold=false;window.acks.shift()()})
  await expect(page.locator('main')).toContainText('本地已暂存')
  expect((await drafts(page))[0].body).toBe('潮汐'+raw)
  await cm.pressSequentially('abcdefghijklmno',{delay:180})
  const during=(await drafts(page))[0].body
  expect(during).not.toBe('潮汐'+raw)
  await expect(page.locator('main')).toContainText('本地已暂存')
  expect((await drafts(page))[0].body).toBe('潮汐abcdefghijklmno'+raw)
  expect(await read()).toEqual(server)
 })
})
test('本地稿件查找替换、选区、粘贴和不可信 Markdown 安全边界',async({page,request})=>{
 await withService('new',async(base,root)=>{
  const raw='**海岛**\r\n\r\n![灯](https://example.org/a.jpg)\n\n<img src="https://example.org/a.png" onerror="window.bad=true">'
  const {url}=await localFixture(request,base,root,raw)
  const requests=[]
  await page.route('https://example.org/**',r=>{requests.push(r.request().url());return r.abort()})
  await page.goto(url)
  const cm=page.locator('.cm-content')
  await expect(cm.locator('.cm-strong')).toBeVisible()
  await cm.press('Control+Home')
  await cm.press('ArrowRight')
  await expect(cm.locator('.cm-formatting-inline-visible').first()).toBeVisible()
  await cm.press('Control+End')
  await expect(cm.locator('.cm-formatting-inline-visible')).toHaveCount(0)
  await cm.press('Control+f')
  await page.getByLabel('查找',{exact:true}).fill('海岛')
  await page.getByLabel('替换为',{exact:true}).fill('归帆')
  await page.getByText('全部替换',{exact:true}).click()
  await page.keyboard.press('Escape')
  await expect(cm).toContainText('归帆')
  await cm.press('Control+End')
  await cm.press('Shift+ArrowLeft')
  await page.getByLabel('专注模式',{exact:true}).click()
  await page.keyboard.press('Escape')
  await cm.evaluate(el=>{
    const clipboardData=new DataTransfer()
    clipboardData.setData('text/plain','>\r\n  甲\r乙\n')
    el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}))
  })
  await expect(page.locator('main')).toContainText('本地已暂存')
  expect((await drafts(page))[0].body).toBe(raw.replace('海岛','归帆')+'\r\n  甲\r乙\n')
  expect(requests).toEqual([])
  expect(await page.evaluate(()=>window.bad)).toBeUndefined()
 })
})
