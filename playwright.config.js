import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './test/browser',
  fullyParallel: true,
  use: {
    baseURL: 'http://127.0.0.1:8097',
    // Full Chromium, not the default headless shell: the shell aborts a cross-site
    // navigation in a new tab when the response arrives quickly, and the tab hangs.
    channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm build && node serve.mjs 8097',
    url: 'http://127.0.0.1:8097',
    reuseExistingServer: false,
  },
})
