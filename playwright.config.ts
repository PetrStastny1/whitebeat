import { defineConfig, devices } from '@playwright/test'

const port = process.env.E2E_PORT ?? '49617'
const url = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: url,
    launchOptions: { executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`,
    url,
    reuseExistingServer: false,
  },
})
