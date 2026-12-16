import { describe, expect, test } from 'vitest';
import {
  isCommandId, isLocalDate, isMeaningfulReason, isUtcTimestamp, isUuidV4, textLength,
} from '../../src/domain/primitives';

// TECH_SPEC §2.1 and §4: calendar-valid business dates, UTC ISO metadata,
// UUID v4 entity ids, interactive/import command ids, character limits.
describe('isLocalDate calendar validity (TECH_SPEC §4)', () => {
  test('a real date is accepted', () => {
    expect(isLocalDate('2026-10-01')).toBe(true);
  });

  test('29 February is accepted only in leap years', () => {
    expect(isLocalDate('2028-02-29')).toBe(true);
    expect(isLocalDate('2026-02-29')).toBe(false);
    expect(isLocalDate('2000-02-29')).toBe(true);
    expect(isLocalDate('2100-02-29')).toBe(false);
  });

  test.each(['2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-10-00'])(
    'impossible calendar date %s is rejected even though it matches the pattern',
    (text) => {
      expect(isLocalDate(text)).toBe(false);
    },
  );

  test.each(['2026-1-01', '26-10-01', '2026/10/01', '2026-10-01T00:00', ' 2026-10-01', ''])(
    'malformed %s is rejected',
    (text) => {
      expect(isLocalDate(text)).toBe(false);
    },
  );
});

describe('isUtcTimestamp metadata format (TECH_SPEC §2.1)', () => {
  test('toISOString output is accepted', () => {
    expect(isUtcTimestamp('2026-10-17T03:04:05.006Z')).toBe(true);
  });

  test.each(['2026-10-17T03:04:05Z', '2026-10-17T03:04:05.006+07:00', '2026-02-30T00:00:00.000Z', '2026-10-17'])(
    'non-canonical or impossible %s is rejected so ordering stays lexical',
    (text) => {
      expect(isUtcTimestamp(text)).toBe(false);
    },
  );
});

describe('ids (TECH_SPEC §2.1)', () => {
  test('lowercase UUID v4 is an entity id', () => {
    expect(isUuidV4('00000000-0000-4000-8000-000000000001')).toBe(true);
  });

  test.each([
    ['00000000-0000-1000-8000-000000000001', 'version 1'],
    ['00000000-0000-4000-c000-000000000001', 'wrong variant'],
    ['00000000-0000-4000-8000-00000000000A', 'uppercase would alias a lowercase id'],
    ['operational', 'label'],
  ])('%s is not an entity id (%s)', (text) => {
    expect(isUuidV4(text)).toBe(false);
  });

  test('command id is a UUID v4 or csv:<sha256>:<row> within 96 characters', () => {
    const hex = 'a'.repeat(64);
    expect(isCommandId('00000000-0000-4000-8000-000000000001')).toBe(true);
    expect(isCommandId(`csv:${hex}:12`)).toBe(true);
    expect(isCommandId(`csv:${hex}:0`)).toBe(false);
    expect(isCommandId(`csv:${'a'.repeat(63)}:1`)).toBe(false);
    expect(isCommandId(`csv:${hex}:${'9'.repeat(30)}`)).toBe(false);
    expect(isCommandId('retry-1')).toBe(false);
  });
});

describe('text rules (TECH_SPEC §4)', () => {
  test('length counts characters, not UTF-16 units', () => {
    expect(textLength('😀a')).toBe(2);
  });

  test('a reason needs at least one meaningful character', () => {
    expect(isMeaningfulReason('setor kas ke bank')).toBe(true);
    expect(isMeaningfulReason('   ')).toBe(false);
    expect(isMeaningfulReason('...')).toBe(false);
    expect(isMeaningfulReason('')).toBe(false);
  });
});
