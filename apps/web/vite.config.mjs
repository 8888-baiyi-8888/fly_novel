import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [{
    name: 'web-build-boundary',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      const file = id.replaceAll('\\', '/').split('?')[0]
      if (/\/apps\/web-legacy\//i.test(file) || /\/tests\/|\.(test|spec|manual)\./.test(file)) {
        this.error('禁止构建旧版或测试模块 ' + file)
      }
      return null
    },
  }],
  test: { include: ['**/tests/**/*.test.{ts,tsx}'] },
  publicDir: false,
  resolve: { tsconfigPaths: true },
  build: { manifest: true },
})
