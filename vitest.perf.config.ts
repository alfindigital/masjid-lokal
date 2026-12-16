import { defineConfig } from 'vitest/config';

// T10 measurement runs (`npm run measure:capacity`), kept out of `npm test`:
// they write docs/release/capacity-measurements.json and take longer.
export default defineConfig({
  define: { __DISTRIBUTION__: JSON.stringify('pwa') },
  test: {
    include: ['tests/perf/**/*.measure.test.ts'],
    environment: 'node',
  },
});
