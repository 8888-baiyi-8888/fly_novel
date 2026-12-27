import { globSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { posix as path, relative, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { checkOutput, owner, slash, sources, workspace } from './workspace.mjs'

function run(args, cwd) {
  const child = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}

export function testPlan(files, packages) {
  const groups = new Map()
  const expected = []
  const vitest = []
  const playwright = []
  for (const file of files) {
    const inTests = file.split('/').includes('tests')
    if (file.startsWith('apps/web/')) {
      if (inTests && /\.test\.tsx?$/.test(file)) vitest.push(file)
      else if (file.startsWith('apps/web/tests/') && file.endsWith('.spec.mjs')) playwright.push(file)
      else if (/\.(test|spec)\./.test(file)) throw new Error('未归属的 Web 测试 ' + file)
      continue
    }
    if (!inTests && !/\.(test|spec)\./.test(file)) continue
    if (!inTests || /\.spec\.|\.test\.(tsx|jsx?)$/.test(file)) throw new Error('未归属的测试 ' + file)
    if (file.endsWith('.test.mjs') || file.endsWith('.test.cjs')) {
      expected.push(file)
      continue
    }
    if (!file.endsWith('.ts')) continue
    const dir = owner(packages, file)?.dir ?? '.'
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir).push(file)
    if (file.endsWith('.test.ts')) {
      expected.push(path.join(output(dir), path.relative(dir, file).replace(/\.ts$/, '.js')))
    }
  }
  return { groups, expected, vitest, playwright }
}

const output = dir => path.join(dir, '.test-dist')

export function verifyTests(expected, actual, filters = []) {
  const remaining = new Set(expected)
  if (remaining.size !== expected.length) throw new Error('重复登记测试')
  for (const file of actual) {
    if (!remaining.delete(file)) throw new Error('多余或重复收集 ' + file)
  }
  if (remaining.size) throw new Error('未收集 ' + [...remaining].join(', '))
  const selected = actual.filter(file => !filters.length || filters.some(value => file.includes(value)))
  if (!selected.length) throw new Error('没有匹配的测试 ' + filters.join(', '))
  return selected.sort()
}

function compile(groups, packages) {
  // 共享夹具仅在测试条件下导出。先生成其测试声明，供其余包的测试编译使用。
  const fixtures = new Set(packages.filter(pkg => Object.values(pkg.exports ?? {}).some(
    entry => entry?.['fly-novel-test']?.startsWith('./.test-dist/'),
  )).map(pkg => pkg.dir))
  const tsc = resolve(createRequire(import.meta.url).resolve('typescript/package.json'), '../bin/tsc')
  for (const dir of new Set([...groups.keys()].map(output))) {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
  }
  for (const [dir, files] of [...groups].sort(([a], [b]) => Number(fixtures.has(b)) - Number(fixtures.has(a)))) {
    // 只将归本包所有的测试和夹具作为根文件，跨包依赖从正式入口加载。
    const outDir = output(dir)
    const config = path.join(outDir, 'tsconfig.test.json')
    writeFileSync(config, JSON.stringify({
      extends: resolve('tsconfig.json'),
      compilerOptions: {
        rootDir: resolve(dir), outDir: resolve(outDir), paths: {},
        customConditions: ['fly-novel-test'], noEmit: false, declaration: fixtures.has(dir), noEmitOnError: true,
      },
      include: [], files: files.map(file => resolve(file)),
    }))
    run([tsc, '-p', config])
  }
}

const web = 'apps/web'
const webRequire = createRequire(resolve(web, 'package.json'))

function list(args) {
  const result = spawnSync(process.execPath, args, { cwd: web, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr + result.stdout)
  return JSON.parse(result.stdout)
}

function webSuites(vitest, playwright) {
  const unit = resolve(webRequire.resolve('vitest/package.json'), '../vitest.mjs')
  const browser = webRequire.resolve('@playwright/test/cli')
  const components = list([unit, 'list', '--filesOnly', '--json']).map(item => slash(relative('.', item.file)))
  const pages = list([browser, 'test', '--list', '--reporter=json']).suites.map(item => path.join(web, 'tests', slash(item.file)))
  return [
    { name: 'Vitest', files: verifyTests(vitest, components), args: [unit, 'run'] },
    { name: 'Playwright', files: verifyTests(playwright, pages), args: [browser, 'test'] },
  ]
}

if (import.meta.main) {
  const [command, ...filters] = process.argv.slice(2)
  const packages = workspace()
  if (command === 'check-build') {
    for (const dir of packages.map(pkg => pkg.dir + '/dist')) checkOutput(dir)
  } else {
    const { groups, expected, vitest, playwright } = testPlan(sources(), packages)
    if (command === 'build') compile(groups, packages)
    const outputs = [...new Set([...groups.keys()].map(output))]
    const actual = outputs.flatMap(dir => globSync('**/tests/**/*.test.js', { cwd: dir })
      .map(file => path.join(dir, slash(file))))
    const node = verifyTests(expected, [...actual, ...expected.filter(file => !file.endsWith('.js'))])
    const suites = [{ name: 'Node', files: node, args: ['--conditions=fly-novel-test', '--test',
      ...(process.platform === 'win32' ? ['--test-concurrency=1'] : [])] }]
    if (packages.some(pkg => pkg.dir === web)) suites.push(...webSuites(vitest, playwright))
    const all = suites.flatMap(suite => suite.files)
    const selected = new Set(verifyTests([...expected, ...vitest, ...playwright], all, filters))
    if (!['build', 'run'].includes(command)) throw new Error('未知测试命令 ' + command)
    for (const suite of suites) {
      const files = suite.files.filter(file => selected.has(file))
      console.log(suite.name, '测试文件', files.length, '/', suite.files.length)
      if (command === 'build' || !files.length) continue
      if (suite.name === 'Node') run([...suite.args, ...files])
      else {
        const paths = files.map(file => path.relative(web, file))
        // Playwright 将路径参数解释为正则，避免聚焦执行匹配同名后缀。
        const args = suite.name === 'Playwright'
          ? paths.map(file => file.split('/').map(part => RegExp.escape(part)).join('[/\\\\]') + '$')
          : paths
        run([...suite.args, ...args], web)
      }
    }
  }
}
