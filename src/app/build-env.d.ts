// Build-time constant replaced by `define` (vite.config.ts: 'pwa',
// scripts/build-portable.mjs: 'portable', vitest.config.ts for tests).
// TECH_SPEC §1.2 v0.3: the only source of the distribution mode.
declare const __DISTRIBUTION__: import('./mode').DistributionMode;
