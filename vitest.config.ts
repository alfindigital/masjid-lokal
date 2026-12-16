import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Tests need a value for the build constant (TECH_SPEC §1.2 v0.3); mode tests pass the build explicitly.
  define: { __DISTRIBUTION__: JSON.stringify('pwa') },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
  },
});
