import { describe, expect, test } from 'vitest';
import { resolveMode, type DistributionMode } from '../../src/app/mode';

// TECH_SPEC §1.2 (v0.3, DL-003): the mode comes from the build constant
// __DISTRIBUTION__, never from the URL protocol. The protocol only raises a
// mismatch warning: portable served over http(s), or a PWA build off http(s).
describe('resolveMode', () => {
  test('portable build on file: has no mismatch', () => {
    expect(resolveMode('portable', 'file:')).toEqual({ mode: 'portable', mismatch: false });
  });

  test('portable build on content: (Android file manager) has no mismatch', () => {
    expect(resolveMode('portable', 'content:')).toEqual({ mode: 'portable', mismatch: false });
  });

  test('portable build served over http: stays portable and reports a mismatch', () => {
    expect(resolveMode('portable', 'http:')).toEqual({ mode: 'portable', mismatch: true });
  });

  test('portable build served over https: stays portable and reports a mismatch', () => {
    expect(resolveMode('portable', 'https:')).toEqual({ mode: 'portable', mismatch: true });
  });

  test('pwa build on https: has no mismatch', () => {
    expect(resolveMode('pwa', 'https:')).toEqual({ mode: 'pwa', mismatch: false });
  });

  test('pwa build on http: (local preview) has no mismatch', () => {
    expect(resolveMode('pwa', 'http:')).toEqual({ mode: 'pwa', mismatch: false });
  });

  test('pwa build opened from file: stays pwa and reports a mismatch', () => {
    expect(resolveMode('pwa', 'file:')).toEqual({ mode: 'pwa', mismatch: true });
  });

  test('protocol without trailing colon is not treated as served', () => {
    expect(resolveMode('portable', 'https')).toEqual({ mode: 'portable', mismatch: false });
  });

  test.each<[DistributionMode, string]>([
    ['portable', 'file:'],
    ['portable', 'content:'],
    ['portable', 'http:'],
    ['portable', 'https:'],
    ['portable', 'blob:'],
    ['portable', ''],
    ['pwa', 'file:'],
    ['pwa', 'content:'],
    ['pwa', 'http:'],
    ['pwa', 'https:'],
    ['pwa', 'blob:'],
    ['pwa', ''],
  ])('mode always equals the build (%s on "%s")', (build, protocol) => {
    expect(resolveMode(build, protocol).mode).toBe(build);
  });
});
