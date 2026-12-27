import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  outputDir: './.test-dist/playwright',
  use: {
    channel: process.platform === 'win32' && existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
      ? 'chrome' : undefined,
  },
})
