import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { isBuiltin } from 'node:module'
import { posix as path, resolve } from 'node:path'
import { API } from 'typescript/unstable/sync'
import { SyntaxKind } from 'typescript/unstable/ast'
import { owner, sources, workspace } from './workspace.mjs'

// 沿用项目编译器解析语法树，覆盖类型导入、再导出和字面量动态加载。
export function imports(source) {
  const result = []
  function visit(node) {
    let literal = node.moduleSpecifier
    if (node.kind === SyntaxKind.CallExpression) {
      const callee = node.expression
      if (callee.kind === SyntaxKind.ImportKeyword || callee.text === 'require'
        || (callee.expression?.text === 'require' && callee.name?.text === 'resolve')) {
        literal = node.arguments[0]
      }
    }
    if (node.kind === SyntaxKind.ExternalModuleReference) literal = node.expression
    if (node.kind === SyntaxKind.ImportType) literal = node.argument?.literal
    if (literal && [SyntaxKind.StringLiteral, SyntaxKind.NoSubstitutionTemplateLiteral].includes(literal.kind)) {
      result.push(literal.text)
    }
    node.forEachChild(visit)
  }
  visit(source)
  return result
}

export function checkCycles(graph) {
  const visited = new Set()
  const stack = new Set()
  function visit(id) {
    if (stack.has(id)) throw new Error('循环依赖 ' + [...stack, id].join(' -> '))
    if (visited.has(id)) return
    stack.add(id)
    for (const target of graph.get(id) ?? []) visit(target)
    stack.delete(id)
    visited.add(id)
  }
  for (const id of graph.keys()) visit(id)
}

// 独立插件与其宿主分别判定。业务模块只能使用资料包，不能加载 Agents。
function layer(dir) {
  if (dir === 'apps/web-legacy') return 'web'
  if (dir.startsWith('packages/harness/plugins/')) return 'plugin'
  if (dir.startsWith('packages/agents/plugins/')) return 'material'
  if (dir.startsWith('packages/agents/prompts/')) return 'prompt'
  return dir.split('/').at(-1)
}

const allowed = {
  util: [], config: [], llm: ['util'], contracts: [],
  plugin: ['util', 'llm', 'plugin'],
  harness: ['plugin', 'util', 'llm'],
  material: ['plugin', 'material', 'util', 'llm'],
  prompt: ['plugin', 'llm', 'util'],
  'world-init': ['material', 'plugin', 'util', 'llm'],
  'story-workflow': ['harness', 'material', 'plugin', 'util', 'llm'],
  'novel-writing': ['world-init', 'story-workflow', 'material', 'plugin', 'llm', 'util'],
  agents: ['harness', 'material', 'plugin', 'prompt', 'world-init', 'story-workflow', 'novel-writing', 'config', 'llm', 'util'],
  workbench: ['contracts', 'agents', 'harness', 'material', 'plugin', 'world-init', 'story-workflow', 'novel-writing', 'config', 'llm', 'util'],
  web: ['contracts'],
  examples: ['material', 'plugin', 'story-workflow', 'world-init', 'agents', 'workbench', 'harness', 'llm', 'config'],
  cli: ['config', 'agents', 'harness', 'plugin', 'workbench', 'novel-writing', 'llm'],
  server: ['contracts', 'workbench', 'agents', 'config', 'novel-writing', 'llm', 'world-init'],
}


// 角色按领域和角色目录识别。注册表只读定义，运行入口才可启动装配。
function checkAgentImport(graph, file, spec, fail) {
  const root = 'packages/agents/src/'
  if (!file.startsWith(root) || file.includes('/tests/')) return
  if (spec === '@fly-novel/agents') fail('包内引用 Agents 根入口', spec)
  const from = file.slice(root.length)
  let to
  if (spec === '@fly-novel/agents/model') to = 'shared/model/call-llm.ts'
  else if (spec.startsWith('.')) to = path.join(path.dirname(from), spec).replace(/\.js$/, '.ts')
  else return
  const role = name => name.match(/^(world|story|writing)\/(?!shared\/)([^/]+)\//)?.[0]
  if (to === 'index.ts') fail('包内引用 Agents 根入口', spec)
  if (/^(?:(?:world|story|writing)\/)?shared\//.test(from)
    && (role(to) || to === 'bootstrap.ts' || to.startsWith('plugins/'))) fail('共享层反向依赖角色或装配', spec)
  if (role(from) && role(to) && role(from) !== role(to) && to !== role(to) + 'index.ts') {
    fail('跨角色引用内部实现', spec)
  }
  if ((from === 'bootstrap.ts' || from === 'plugins/index.ts') && role(to)
    && !/\/(preset|system-prompt|system-prompt-plugin|plugins)\.ts$/.test(to)) {
    fail('注册清单只能加载角色定义', spec)
  }
  if (!graph.has(from)) graph.set(from, new Set())
  graph.get(from).add(to)
}

// 只开放与扫描器一致的源码别名，避免编译器把合法名称重定向到其他工程。
export function checkWebPaths(dir) {
  const read = file => JSON.parse(readFileSync(path.join(dir, file), 'utf8'))
  const config = read('tsconfig.json')
  const check = read('tsconfig.check.json')
  const paths = { '@fly-novel/contracts': ['../../packages/contracts/src/index.ts'] }
  const legacy = dir.endsWith('web-legacy')
  if (!legacy) paths['@/*'] = ['./src/*']
  if (!isDeepStrictEqual(paths, check.compilerOptions.paths) || config.compilerOptions?.paths
    || config.compilerOptions?.baseUrl || check.compilerOptions.baseUrl
    || (legacy ? check.extends !== './tsconfig.json' || config.extends
      : config.extends !== './tsconfig.check.json' || check.extends)) throw new Error('未批准的 Web 别名 ' + dir)
}

function webImport(file, spec, fail) {
  if (/[\\%]/.test(spec) || spec.startsWith('/') || /^[A-Za-z]:/.test(spec)) fail('非法 Web 路径', spec)
  const source = spec.split(/[?#]/)[0]
  if (file.startsWith('apps/web/') && source.startsWith('@/')) {
    const target = path.join('apps/web/src', source.slice(2))
    if (!target.startsWith('apps/web/src/')) fail('别名越界', spec)
    return './' + path.relative(path.dirname(file), target)
  }
  if (!source.startsWith('.') && source.split('/').includes('..')) fail('非法包路径', spec)
  return source
}

export function checkDependencies(packages, files) {
  const byName = new Map(packages.map(pkg => [pkg.name, pkg]))
  const graph = new Map()
  const agents = new Map()
  for (const [file, specifiers] of files) {
    const pkg = owner(packages, file)
    if (!pkg) throw new Error('未登记工作区 ' + file)
    const test = file.includes('/tests/')
    const deps = { ...pkg.dependencies, ...pkg.peerDependencies, ...(test ? pkg.devDependencies : {}) }
    const fail = (reason, spec) => { throw new Error(file + ' ' + reason + ' ' + spec) }
    for (const raw of specifiers) {
      const spec = layer(pkg.dir) === 'web' ? webImport(file, raw, fail) : raw
      checkAgentImport(agents, file, spec, fail)
      if (spec.startsWith('.')) {
        const target = path.join(path.dirname(file), spec)
        if (owner(packages, target) !== pkg) fail('跨包相对路径', spec)
        if (layer(pkg.dir) === 'web') {
          if (!target.startsWith(pkg.dir + '/src/')) fail('引用源码根之外的文件', raw)
          const capability = target.match(/^apps\/web\/src\/capabilities\/[^/]+/)?.[0]
          if (capability && !file.startsWith(capability + '/') && target !== capability
            && !/^\/index(?:\.[jt]sx?)?$/.test(target.slice(capability.length))) fail('深导入能力内部实现', raw)
        }
        if (!test && target.includes('/tests/')) fail('生产代码引用测试', spec)
        continue
      }
      if (isBuiltin(spec)) {
        if (['web', 'contracts'].includes(layer(pkg.dir))) fail('不允许 Node 内置模块', spec)
        continue
      }
      const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
      if (name !== pkg.name && !Object.hasOwn(deps, name)) fail('缺少直接依赖', spec)
      if (!test && spec.includes('/testing/')) fail('生产代码引用测试入口', spec)
      const other = byName.get(name)
      if (!other) {
        if (name.startsWith('@fly-novel/')) fail('未登记工作区', spec)
        continue
      }
      if (!Object.hasOwn(other.exports ?? {}, '.' + spec.slice(name.length))) fail('未公开的包入口', spec)
      if (other === pkg) continue
      if (deps[name] !== 'workspace:*') fail('需要 workspace:*', spec)
      const permitted = allowed[layer(pkg.dir)]
      if (other.dir.startsWith('apps/') || other.dir === 'examples'
        || (permitted && !permitted.includes(layer(other.dir)))) fail('禁止的依赖方向', spec)
      if (!test) {
        if (!graph.has(pkg.name)) graph.set(pkg.name, new Set())
        graph.get(pkg.name).add(name)
      }
    }
  }
  checkCycles(agents)
  checkCycles(graph)
}

if (import.meta.main) {
  const api = new API()
  try {
    const packages = workspace()
    for (const dir of ['apps/web', 'apps/web-legacy']) checkWebPaths(dir)
    const projects = api.updateSnapshot({ openProjects: [resolve('tsconfig.json'), resolve('apps/web/tsconfig.check.json'), resolve('apps/web-legacy/tsconfig.check.json')] }).getProjects()
    const files = new Map()
    for (const file of sources()) {
      if (!/^(packages|apps|examples)\//.test(file) || !/\.tsx?$/.test(file)) continue
      const source = projects.map(project => project.program.getSourceFile(resolve(file))).find(Boolean)
      if (!source) throw new Error('未纳入类型检查 ' + file)
      files.set(file, imports(source))
    }
    checkDependencies(packages, files)
    console.log('已检查工作区源码及测试', files.size)
  } finally {
    api.close()
  }
}
