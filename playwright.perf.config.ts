import { defineConfig } from '@playwright/test';

// T10 real-browser measurements (`npm run measure:browser`), kept out of `npm run test:e2e`:
// they write docs/release/browser-measurements.json. System Windows Chrome only.
export default defineConfig({
  testDir: 'tests/perf',
  testMatch: '*.measure.spec.ts',
  globalSetup: './tests/e2e/support/global-setup.ts',
  outputDir: 'test-results/perf',
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  timeout: 1_800_000,
  use: { headless: true, acceptDownloads: true, trace: 'off', channel: 'chrome' },
});
