import { defineConfig } from '@playwright/test'

const virtual = process.env.OPENVOICEPAD_TEST_VIRTUAL === '1'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  fullyParallel: virtual,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    serviceWorkers: virtual ? 'block' : 'allow',
    launchOptions: {
      executablePath: process.env.OPENVOICEPAD_CHROMIUM_PATH,
      args: virtual
        ? [
            '--disable-crash-reporter',
            '--single-process',
            '--in-process-gpu',
            '--disable-gpu',
          ]
        : undefined,
    },
  },
  webServer: virtual
    ? undefined
    : {
        command: 'npm run preview -- --port 4173 --strictPort',
        url: 'http://127.0.0.1:4173',
        timeout: 10000,
        reuseExistingServer: !process.env.CI,
      },
})
