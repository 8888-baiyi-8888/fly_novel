import { existsSync, globSync, readFileSync } from 'node:fs'
import { posix as path } from 'node:path'
import { parse } from 'yaml'

const read = file => readFileSync(file, 'utf8').trimStart()
export const slash = file => file.replaceAll('\\', '/')

export function workspace() {
  const manifests = parse(read('pnpm-workspace.yaml')).packages.map(pattern => pattern + '/package.json')
  const packages = globSync(manifests).map(slash).map(file => ({
    dir: path.dirname(file), ...JSON.parse(read(file)),
  })).sort((a, b) => b.dir.length - a.dir.length)
  const names = new Set()
  for (const pkg of packages) {
    if (names.has(pkg.name)) throw new Error('重复包名 ' + pkg.name)
    names.add(pkg.name)
  }
  return packages
}

export function owner(packages, file) {
  return packages.find(pkg => file.startsWith(pkg.dir + '/'))
}

// 仅扫描受管理的源码、测试与工程脚本。
export function sources() {
  return globSync(['packages', 'apps', 'examples', 'tests', 'scripts']
    .map(root => root + '/**/*.{ts,tsx,js,jsx,mjs,cjs}'), {
    exclude: ['**/node_modules/**', '**/dist/**', '**/.test-dist/**', '**/coverage/**'],
  }).map(slash)
}

export function checkOutput(dir) {
  if (!existsSync(dir)) return
  for (const file of globSync('**/*', { cwd: dir }).map(slash)) {
    if (file.split('/').includes('tests') || /\.(test|spec|manual)\./.test(file)) {
      throw new Error('正式产物包含测试文件 ' + path.join(dir, file))
    }
  }
}
