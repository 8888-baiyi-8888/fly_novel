import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

export default defineConfig({
  updateSnapshots: 'none',
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  outputDir: './.test-dist/playwright',
  use: {
    launchOptions: { args: ['--use-angle=swiftshader'] },
    channel: process.platform === 'win32' && existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
      ? 'chrome' : undefined,
  },
})
