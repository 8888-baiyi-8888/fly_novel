import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadAssets } from '../src/web-assets.js'
import { reserveWriter } from '../src/writer.js'

test('按入口加载延迟分块、样式和图片，拒绝缺失、越界与错误类型', async t => {
  const base = await mkdtemp(join(tmpdir(), 'fly-assets-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  await assert.rejects(loadAssets('new', base), /build:web/)
  await assert.rejects(loadAssets('both', base), /--web/)
  const dist = join(base, 'web/dist')
  const write = (file: string, body = '') => writeFile(join(dist, file), body)
  await mkdir(join(dist, '.vite'), { recursive: true })
  await mkdir(join(dist, 'assets'))
  const file = 'assets/index-abcdefgh.js'
  const lazy = 'assets/lazy-abcdefgh.js'
  const css = 'assets/base-abcdefgh.css'
  const image = 'assets/star-abcdefgh.png'
  const save = (style: string) => write('.vite/manifest.json', JSON.stringify({
    'index.html': { isEntry: true, file, dynamicImports: ['lazy'] },
    lazy: { file: lazy, css: [style], assets: [image] },
  }))
  await write('index.html', '<script src="/' + file + '"></script>')
  for (const path of [file, lazy, css, 'assets/unused-abcdefgh.js']) await write(path)
  await save(css)
  await assert.rejects(loadAssets('new', base), /build:web/)
  await write(image)
  const lookup = await loadAssets('new', base)
  assert.equal(lookup('/' + image)?.contentType, 'image/png')
  assert.equal(lookup('/' + lazy)?.contentType, 'text/javascript')
  assert.equal(lookup('/' + css)?.contentType, 'text/css')
  assert.equal(lookup('/assets/unused-abcdefgh.js'), undefined)
  await write('index.html', '<script src="/' + file + '"></script><link rel="stylesheet" href="/' + file + '">')
  await assert.rejects(loadAssets('new', base), /build:web/)
  await write('index.html', '<script src="/' + file + '"></script>')
  for (const invalid of [image, '../index.html', 'assets/../' + css]) {
    await save(invalid)
    await assert.rejects(loadAssets('new', base), /build:web/)
  }
})

test('任一受管目录被占用即拒绝，失败后释放部分预留', async () => {
  const a = join(tmpdir(), 'fly-writer-' + process.pid)
  const b = a + '-other'
  const release = await reserveWriter([a])
  try {
    await assert.rejects(reserveWriter([b, a]), /独占/)
    const free = await reserveWriter([b])
    free()
  } finally { release() }
  const again = await reserveWriter([a])
  again()
})
