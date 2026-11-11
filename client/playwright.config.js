import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './test/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  reporter: 'list',
  outputDir: '/private/tmp/acl-advising-playwright',
  use: { baseURL: 'http://127.0.0.1:5175', channel: 'chrome', headless: true, viewport: { width: 1440, height: 1000 }, trace: 'retain-on-failure' },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5175 --strictPort',
    url: 'http://127.0.0.1:5175',
    reuseExistingServer: !process.env.CI,
    env: { VITE_USE_MOCKS: 'false', VITE_API_URL: 'http://127.0.0.1:4000/api' },
  },
})
