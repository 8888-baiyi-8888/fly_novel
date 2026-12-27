import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: false,
  resolve: { tsconfigPaths: true },
  build: { manifest: true },
})
