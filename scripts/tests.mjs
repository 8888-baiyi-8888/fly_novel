import { globSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { posix as path, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { checkOutput, owner, slash, sources, workspace } from './workspace.mjs'

function run(args) {
  const child = spawnSync(process.execPath, args, { stdio: 'inherit' })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}

export function testPlan(files, packages) {
  const groups = new Map()
  const expected = []
  for (const file of files) {
    if (!file.split('/').includes('tests')) continue
    if (file.endsWith('.test.mjs') || file.endsWith('.test.cjs')) {
      expected.push(file)
      continue
    }
    if (!file.endsWith('.ts')) continue
    const dir = file.startsWith('src/') ? 'src' : owner(packages, file)?.dir ?? '.'
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir).push(file)
    if (file.endsWith('.test.ts')) {
      expected.push(path.join(output(dir), path.relative(dir, file).replace(/\.ts$/, '.js')))
    }
  }
  return { groups, expected }
}

const output = dir => path.join(dir === 'src' ? '.' : dir, '.test-dist')

export function verifyTests(expected, actual, filters = []) {
  const remaining = new Set(expected)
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
    if (dir === 'src') {
      run([tsc, '-p', 'tsconfig.test.json'])
      continue
    }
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

if (import.meta.main) {
  const [command, ...filters] = process.argv.slice(2)
  const packages = workspace()
  if (command === 'check-build') {
    for (const dir of ['dist', 'clients/web/dist', ...packages.map(pkg => pkg.dir + '/dist')]) checkOutput(dir)
  } else {
    const { groups, expected } = testPlan(sources(), packages)
    if (command === 'build') compile(groups, packages)
    const outputs = [...new Set([...groups.keys()].map(output))]
    const actual = outputs.flatMap(dir => globSync('**/tests/**/*.test.js', { cwd: dir })
      .map(file => path.join(dir, slash(file))))
    const files = verifyTests(expected, [...actual, ...expected.filter(file => !file.endsWith('.js'))], filters)
    if (command === 'run') run(['--conditions=fly-novel-test', '--test', ...(process.platform === 'win32' ? ['--test-concurrency=1'] : []), ...files])
    else if (command === 'build') console.log('已核对自动测试文件', files.length)
    else throw new Error('未知测试命令 ' + command)
  }
}
