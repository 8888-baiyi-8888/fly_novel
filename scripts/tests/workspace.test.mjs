import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { checkOutput } from '../workspace.mjs'
import { API } from 'typescript/unstable/sync'
import { checkDependencies, checkWebPaths, imports } from '../check-dependencies.mjs'
import { testPlan, verifyTests } from '../tests.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fly-workspace-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return (file, content = '') => {
    const full = join(root, file)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
    return root
  }
}

test('分级编译与聚焦发现覆盖包根、嵌套插件、深层模块和根端到端用例', t => {
  const put = fixture(t)
  const root = put('pnpm-workspace.yaml', 'packages: [packages/*, packages/*/plugins/*]')
  put('tsconfig.json', JSON.stringify({ compilerOptions: { module: 'NodeNext', types: [] } }))
  put('packages/a/package.json', '{"name":"a"}')
  put('packages/a/plugins/b/package.json', '{"name":"b"}')
  const dirs = ['packages/a', 'packages/a/plugins/b', 'packages/a/src/world', 'packages/a/src/world/creator', '.']
  dirs.forEach((dir, i) => put(dir + '/tests/sample' + i + '.test.ts', 'console.log("file-' + i + '")'))
  put('packages/a/tests/fixture.ts')
  put('packages/a/tests/network.manual.ts', 'throw Error()')
  const run = (...args) => {
    const env = { ...process.env }
    delete env.NODE_TEST_CONTEXT
    const child = spawnSync(process.execPath, [resolve('scripts/tests.mjs'), ...args], { cwd: root, encoding: 'utf8', env })
    assert.equal(child.status, 0, child.stdout + child.stderr)
    return child.stdout
  }
  run('build')
  const all = run('run')
  dirs.forEach((_, i) => assert.equal(all.split('file-' + i).length, 2, all))
  const focused = run('run', 'sample3')
  assert.match(focused, /file-3/)
  assert.doesNotMatch(focused, /file-[0124]/)
})

test('漏收、重复收集和正式产物污染均能定位', t => {
  assert.throws(() => verifyTests(['a', 'b'], ['a']), /未收集 b/)
  assert.throws(() => verifyTests(['a'], ['a', 'a']), /重复收集 a/)
  const put = fixture(t)
  const root = put('dist/src/tests/fixture.js.map')
  assert.throws(() => checkOutput(join(root, 'dist')), /包含测试文件/)
  checkOutput(join(root, 'empty'))
})

test('独立插件按自己的清单检查方向、显式入口、跨包相对路径、直接依赖及环', () => {
  const pkg = dir => ({ dir: 'packages/' + dir, name: dir.split('/').at(-1), exports: { '.': {} } })
  const a = pkg('harness/plugins/a')
  const b = pkg('harness/plugins/b')
  const host = pkg('harness')
  const all = [a, b, host]
  const check = (...specs) => checkDependencies(all, [[a.dir + '/index.ts', specs]])
  assert.throws(() => check('b'), /缺少直接依赖/)
  assert.throws(() => check('../b/index.js'), /跨包相对路径/)
  a.dependencies = { b: 'workspace:*', harness: 'workspace:*' }
  check('b')
  assert.throws(() => check('b/testing/records'), /生产代码引用测试入口/)
  assert.throws(() => check('b/private'), /未公开/)
  assert.throws(() => check('harness'), /禁止的依赖方向/)
  b.dependencies = { a: 'workspace:*' }
  assert.throws(() => checkDependencies(all, [[a.dir + '/index.ts', ['b']], [b.dir + '/index.ts', ['a']]]), /循环依赖/)
})

test('领域装配拒绝共享层回读、跨角色内部引用、注册运行入口与文件环', () => {
  const pkg = { name: '@fly-novel/agents', dir: 'packages/agents' }
  const run = (...edges) => checkDependencies([pkg], edges.map(([file, spec]) => [pkg.dir + '/src/' + file, [spec]]))
  const runtime = 'story/scene-director/runtime.ts'
  run([runtime, '../character/index.js'])
  assert.throws(() => run([runtime, '../character/runtime.js']), /跨角色/)
  assert.throws(() => run(['story/shared/output.ts', '../character/index.js']), /共享层/)
  assert.throws(() => run(['shared/model/a.ts', '../../bootstrap.js']), /共享层/)
  assert.throws(() => run([runtime, '@fly-novel/agents']), /根入口/)
  assert.throws(() => run(['bootstrap.ts', './story/character/index.js']), /注册清单/)
  assert.throws(() => run([runtime, '../../bootstrap.js'], ['bootstrap.ts', './story/scene-director/preset.js'],
    ['story/scene-director/preset.ts', './runtime.js']), /循环依赖/)
})

test('TSX 类型、动态与别名引用遵守新版源码和公开入口边界', t => {
  const put = fixture(t)
  const root = put('tsconfig.json', '{"compilerOptions":{"jsx":"react-jsx","types":[]}}')
  put('tsconfig.check.json', '{"compilerOptions":{"paths":{"@/*":["../web-legacy/src/*"]}}}')
  assert.throws(() => checkWebPaths(root), /未批准/)
  const file = 'apps/web/src/app/page.tsx'
  put(file, `import type { X } from '@/../../web-legacy/src/app'
    export const view = <div onClick={() => import('@/capabilities/editor/private')} />`)
  const api = new API()
  try {
    const [project] = api.updateSnapshot({ openProjects: [join(root, 'tsconfig.json')] }).getProjects()
    const specs = imports(project.program.getSourceFile(join(root, file)))
    assert.equal(specs.length, 2)
    const packages = ['apps/web', 'apps/web-legacy'].map(dir => ({ dir, name: '@fly-novel/' + dir.slice(5) }))
    const check = (spec, from = file) => checkDependencies(packages, [[from, [spec]]])
    check('@/capabilities/editor')
    check('@/capabilities/editor/index.ts')
    assert.throws(() => check(specs[0]), /别名越界/)
    assert.throws(() => check(specs[1]), /深导入/)
    assert.throws(() => check('../../../web-legacy/src/app?raw'), /跨包/)
    assert.throws(() => check('../../web/src/app', 'apps/web-legacy/src/app.ts'), /跨包/)
    assert.throws(() => check('@/app/tests/helper'), /引用测试/)
    assert.throws(() => check('node:fs'), /内置模块/)
  } finally { api.close() }
})

test('三类测试独立归属，拒绝重复登记和未归属文件', () => {
  const files = ['scripts/tests/root.test.mjs', 'apps/web/src/app/tests/view.test.tsx', 'apps/web/tests/page.spec.mjs']
  const plan = testPlan(files, [])
  assert.deepEqual(plan.expected, [files[0]])
  assert.deepEqual(plan.vitest, [files[1]])
  assert.deepEqual(plan.playwright, [files[2]])
  assert.throws(() => testPlan(['apps/web/src/missed.test.tsx'], []), /未归属/)
  assert.throws(() => testPlan(['apps/server/tests/unowned.test.js'], []), /未归属/)
  assert.throws(() => testPlan(['apps/server/src/missed.test.ts'], []), /未归属/)
  assert.throws(() => verifyTests(files.concat(files[0]), files), /重复登记/)
})
