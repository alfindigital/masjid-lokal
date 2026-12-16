import { describe, expect, test } from 'vitest';
import { isUtcTimestamp, isUuidV4 } from '../../src/domain/validate';
import { randomUuid, resolveDeps } from '../../src/storage/deps';

// TECH_SPEC §2.1: ids are lowercase UUID v4 from secure random; the repository
// clock produces canonical UTC timestamps accepted by the dataset validator.

describe('repository default deps', () => {
  test('randomUuid always yields a lowercase UUID v4 the validator accepts', () => {
    for (let i = 0; i < 500; i += 1) expect(isUuidV4(randomUuid())).toBe(true);
  });

  test('randomUuid does not repeat', () => {
    const ids = new Set(Array.from({ length: 500 }, () => randomUuid()));
    expect(ids.size).toBe(500);
  });

  test('the default clock yields canonical UTC timestamps', () => {
    expect(isUtcTimestamp(resolveDeps().now())).toBe(true);
  });

  test('injected deps replace the defaults', () => {
    const deps = resolveDeps({ now: () => '2026-10-23T00:00:00.000Z', uuid: () => 'fixed' });
    expect([deps.now(), deps.uuid()]).toEqual(['2026-10-23T00:00:00.000Z', 'fixed']);
  });
});
