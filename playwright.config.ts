import { defineConfig } from '@playwright/test'
import { demoUrl } from './e2e/urls.ts'
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 6000 },
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: demoUrl,
    channel:
      process.env.VIBEONE_BROWSER ??
      (process.platform === 'darwin' && !process.env.CI ? 'chrome' : undefined),
    locale: 'zh-CN',
    viewport: { width: 1440, height: 960 },
    screenshot: 'only-on-failure',
    reducedMotion: 'reduce',
  },
  webServer: {
    command: 'node --experimental-strip-types e2e/server.ts',
    url: demoUrl + '/healthz',
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
})
