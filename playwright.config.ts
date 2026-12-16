import { defineConfig } from '@playwright/test';

// Browsers are the system-installed Windows Chrome and Edge (the portable
// targets in TECH_SPEC §1.2). Playwright-managed browser downloads are not used.
export default defineConfig({
  testDir: 'tests/e2e',
  // M1: refuse stale or missing build outputs (scripts/lib/build-stamp.mjs).
  globalSetup: './tests/e2e/support/global-setup.ts',
  outputDir: 'test-results',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 2,
  reporter: [['list']],
  timeout: 30_000,
  use: {
    headless: true,
    acceptDownloads: true,
    trace: 'off',
  },
  projects: [
    { name: 'windows-chrome', use: { channel: 'chrome' } },
    { name: 'windows-edge', use: { channel: 'msedge' } },
  ],
});
