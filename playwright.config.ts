import { defineConfig } from '@playwright/test';

// E2E tests run against the real built Worker + Static Assets + local Miniflare D1
// served on http://localhost:<ephemeral-port>, using system-installed Chrome.
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  timeout: 60_000,
  use: {
    headless: true,
    acceptDownloads: true,
    trace: 'off',
  },
  projects: [{ name: 'windows-chrome', use: { channel: 'chrome' } }],
});
