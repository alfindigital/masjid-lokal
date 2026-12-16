import { describe, expect, test } from 'vitest';
import { BACKUP_MAX_BYTES } from '../../src/domain/limits';
import type { Dataset } from '../../src/domain/model';
import { isTrustedDataset } from '../../src/domain/trusted';
import { backupFileName, decodeBackup, encodeBackup } from '../../src/features/backup/codec';
import { goldenBook, testUuid, unwrap } from '../fixtures/book';
import { APP_VERSION_FIXTURE, EXPORTED_AT, persisted, richBook } from '../fixtures/backup';
import { WIDE_NOTE, bulkBook } from '../fixtures/bulk';

// TECH_SPEC §2.2/§4, FR-08/FR-09, SECURITY §4: the backup is compact UTF-8 JSON
// of a strict, versioned envelope. The size cap is checked before parsing,
// newer versions are refused without interpretation, and nothing is coerced
// or repaired. Each failure mode has its own test (A07).

function encoded(data: Dataset = persisted(richBook(), 9)): string {
  return unwrap(encodeBackup(data, APP_VERSION_FIXTURE, EXPORTED_AT));
}

/** The encoded backup as a mutable plain object, to build malformed files. */
function envelopeOf(data: Dataset = persisted(richBook(), 9)): Record<string, unknown> {
  return JSON.parse(encoded(data)) as Record<string, unknown>;
}

function datasetOf(envelope: Record<string, unknown>): Record<string, unknown> {
  return envelope.dataset as Record<string, unknown>;
}

function entriesOf(envelope: Record<string, unknown>): Record<string, unknown>[] {
  return datasetOf(envelope).entries as Record<string, unknown>[];
}

/** A copy of `value` without `key`. */
function without(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

const code = (text: string) => {
  const result = decodeBackup(text);
  return result.ok ? 'ok' : result.error.code;
};

describe('encodeBackup (FR-08)', () => {
  test('backup preserves every dataset field', () => {
    const data = goldenBook();
    const text = encodeBackup(data, '0.1.0', '2026-10-23T10:00:00.000Z');
    expect(text.ok).toBe(true);
    if (!text.ok) throw new Error(text.error.code);
    const decoded = decodeBackup(text.value);
    expect(decoded.ok && decoded.value.dataset).toEqual(data);
  });

  test('round trip keeps private notes, reasons, adjustments, archived masters and audit events', () => {
    const data = persisted(richBook(), 9);
    const decoded = unwrap(decodeBackup(encoded(data)));
    expect(decoded.dataset).toEqual(data);
    expect(decoded.dataset.entries.some((entry) => entry.privateNote.includes('Titipan Pak RT'))).toBe(true);
    expect(decoded.dataset.entries.some((entry) => entry.kind === 'adjustment')).toBe(true);
    expect(decoded.dataset.funds.some((fund) => fund.archived)).toBe(true);
    expect(new Set(decoded.dataset.auditEvents.map((event) => event.action))).toEqual(
      new Set(['create_book', 'post', 'correct', 'adjust_opening', 'add_master', 'archive_master']),
    );
  });

  test('the envelope names format, schema version 1, app version and export time', () => {
    const decoded = unwrap(decodeBackup(encoded()));
    expect(decoded).toMatchObject({ format: 'masjid-lokal', schemaVersion: 1, appVersion: APP_VERSION_FIXTURE, exportedAt: EXPORTED_AT });
  });

  test('the file is compact JSON, so the T02 byte budget (compact dataset + 1 KiB) holds', () => {
    const data = persisted(richBook(), 9);
    const text = encoded(data);
    expect(text).not.toMatch(/\n\s/);
    expect(text).toBe(JSON.stringify({ format: 'masjid-lokal', schemaVersion: 1, appVersion: APP_VERSION_FIXTURE, exportedAt: EXPORTED_AT, dataset: data }));
    expect(new TextEncoder().encode(text).byteLength - new TextEncoder().encode(JSON.stringify(data)).byteLength).toBeLessThan(1024);
  });

  test('an invalid dataset is never written to a file', () => {
    const broken = { ...goldenBook(), funds: [] };
    expect(encodeBackup(broken, APP_VERSION_FIXTURE, EXPORTED_AT).ok).toBe(false);
  });

  test('a non-canonical export time is refused', () => {
    expect(encodeBackup(goldenBook(), APP_VERSION_FIXTURE, '2026-10-23 10:00')).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an empty app version is refused', () => {
    expect(encodeBackup(goldenBook(), '', EXPORTED_AT)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a dataset whose file would exceed 20 MiB is refused with LIMIT_EXCEEDED', () => {
    const huge = bulkBook(9_500, WIDE_NOTE);
    const result = encodeBackup(huge, APP_VERSION_FIXTURE, EXPORTED_AT);
    expect(result).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    // TECH_SPEC §4: the export message points to archive + move to a new book, not the decode wording.
    expect(result.ok ? '' : result.error.message).toBe(
      'Buku ini terlalu besar untuk satu file cadangan (lebih dari 20 MiB), jadi file tidak dibuat. Buku aktif tidak diubah. Cetak rekap laporan, lalu pindah ke buku baru dengan saldo awal dari saldo akhir; buku lama tetap tersimpan di perangkat ini.',
    );
    const decoded = decodeBackup('{'.repeat(BACKUP_MAX_BYTES + 1));
    expect(decoded.ok ? '' : decoded.error.message).not.toBe(result.ok ? '' : result.error.message);
  }, 60_000);
});

describe('decodeBackup: size before parse (TECH_SPEC §4)', () => {
  test('a valid backup padded to exactly 20 MiB is accepted', () => {
    const text = encoded();
    const padded = text + ' '.repeat(BACKUP_MAX_BYTES - new TextEncoder().encode(text).byteLength);
    expect(code(padded)).toBe('ok');
  });

  test('one byte over 20 MiB is refused with LIMIT_EXCEEDED', () => {
    const text = encoded();
    const padded = text + ' '.repeat(BACKUP_MAX_BYTES - new TextEncoder().encode(text).byteLength + 1);
    expect(code(padded)).toBe('LIMIT_EXCEEDED');
  });

  test('oversize text that is not even JSON is refused for its size, proving no parse happened', () => {
    expect(code('{'.repeat(BACKUP_MAX_BYTES + 1))).toBe('LIMIT_EXCEEDED');
  });

  test('size is measured in UTF-8 bytes, not characters', () => {
    const chars = Math.floor(BACKUP_MAX_BYTES / 2) + 1;
    const text = `"${'é'.repeat(chars)}"`;
    expect(text.length).toBeLessThan(BACKUP_MAX_BYTES);
    expect(code(text)).toBe('LIMIT_EXCEEDED');
  });
});

describe('decodeBackup: format and version', () => {
  test('a newer backup version is rejected without interpretation', () => {
    const text = JSON.stringify({ format: 'masjid-lokal', schemaVersion: 99, dataset: goldenBook() });
    expect(decodeBackup(text)).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_VERSION' } });
  });

  test('a newer version with fields unknown to v1 is still UNSUPPORTED_VERSION, not a schema error', () => {
    const text = JSON.stringify({ format: 'masjid-lokal', schemaVersion: 2, books: [], encryption: { kind: 'x' } });
    expect(code(text)).toBe('UNSUPPORTED_VERSION');
  });

  test('a schema version written as text is not version 1', () => {
    expect(code(JSON.stringify({ ...envelopeOf(), schemaVersion: '1' }))).toBe('INVALID_BACKUP');
  });

  test('a missing schema version is invalid', () => {
    const rest = without(envelopeOf(), 'schemaVersion');
    expect(code(JSON.stringify(rest))).toBe('INVALID_BACKUP');
  });

  test('another app format is invalid', () => {
    expect(code(JSON.stringify({ ...envelopeOf(), format: 'kas-lain' }))).toBe('INVALID_BACKUP');
  });

  test('text that is not JSON is invalid', () => {
    expect(code('{"format":"masjid-lokal",')).toBe('INVALID_BACKUP');
  });

  test('a JSON array or null is not an envelope', () => {
    expect(code('[]')).toBe('INVALID_BACKUP');
    expect(code('null')).toBe('INVALID_BACKUP');
  });

  test('a byte order mark is not silently stripped', () => {
    expect(code(String.fromCharCode(0xfeff) + encoded())).toBe('INVALID_BACKUP');
  });
});

describe('decodeBackup: strict envelope', () => {
  test('an unknown envelope field is refused in version 1', () => {
    expect(code(JSON.stringify({ ...envelopeOf(), checksum: 'abc' }))).toBe('INVALID_BACKUP');
  });

  test('a __proto__ key is refused, not merged into the envelope', () => {
    const text = encoded().replace(/^\{/, '{"__proto__":{"polluted":true},');
    expect(code(text)).toBe('INVALID_BACKUP');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('a missing app version is refused', () => {
    const rest = without(envelopeOf(), 'appVersion');
    expect(code(JSON.stringify(rest))).toBe('INVALID_BACKUP');
  });

  test('a non-canonical export time is refused', () => {
    expect(code(JSON.stringify({ ...envelopeOf(), exportedAt: '23/10/2026' }))).toBe('INVALID_BACKUP');
  });

  test('a missing dataset is refused', () => {
    const rest = without(envelopeOf(), 'dataset');
    expect(code(JSON.stringify(rest))).toBe('INVALID_BACKUP');
  });
});

describe('decodeBackup: dataset validation (no coercion, no repair)', () => {
  test('an unknown dataset field is refused', () => {
    const envelope = envelopeOf();
    datasetOf(envelope).attachments = [];
    expect(code(JSON.stringify(envelope))).toBe('INVALID_BACKUP');
  });

  test('an id that is not a UUID v4 is refused and the field is named', () => {
    const envelope = envelopeOf();
    (datasetOf(envelope).funds as Record<string, unknown>[])[0] = { id: 'dana-1', name: 'Operasional', archived: false };
    const result = decodeBackup(JSON.stringify(envelope));
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(Object.keys(result.ok ? {} : result.error.fields ?? {})).toContain('dataset.funds[0].id');
  });

  test('a posting that references a missing fund is refused', () => {
    const envelope = envelopeOf();
    const posting = (entriesOf(envelope)[1]?.postings as Record<string, unknown>[])[0];
    if (posting === undefined) throw new Error('fixture has no posting');
    posting.fundId = testUuid(0xdead);
    expect(code(JSON.stringify(envelope))).toBe('INVALID_BACKUP');
  });

  test('a reversal of a missing entry is refused', () => {
    const envelope = envelopeOf();
    const reversal = entriesOf(envelope).find((entry) => entry.kind === 'reversal');
    if (reversal === undefined) throw new Error('fixture has no reversal');
    reversal.reversalOf = testUuid(0xbeef);
    expect(code(JSON.stringify(envelope))).toBe('INVALID_BACKUP');
  });

  test('duplicate entry ids are refused', () => {
    const envelope = envelopeOf();
    const entries = entriesOf(envelope);
    const second = entries[2];
    if (second === undefined || entries[1] === undefined) throw new Error('fixture too small');
    second.id = entries[1].id;
    expect(code(JSON.stringify(envelope))).toBe('INVALID_BACKUP');
  });

  test('money written as text is not coerced to a number', () => {
    const envelope = envelopeOf();
    const posting = (entriesOf(envelope)[1]?.postings as Record<string, unknown>[])[0];
    if (posting === undefined) throw new Error('fixture has no posting');
    posting.amount = '200000';
    expect(code(JSON.stringify(envelope))).toBe('INVALID_BACKUP');
  });

  test('a fractional amount is refused', () => {
    const envelope = envelopeOf();
    const posting = (entriesOf(envelope)[1]?.postings as Record<string, unknown>[])[0];
    if (posting === undefined) throw new Error('fixture has no posting');
    posting.amount = 200000.5;
    expect(code(JSON.stringify(envelope))).toBe('INVALID_BACKUP');
  });

  test('an amount beyond the safe integer range is refused', () => {
    const text = encoded().replace('"amount":200000', '"amount":9007199254740993');
    expect(text).toContain('9007199254740993');
    expect(code(text)).toBe('INVALID_BACKUP');
  });

  test('a calendar-invalid date is refused', () => {
    const envelope = envelopeOf();
    const entry = entriesOf(envelope)[1];
    if (entry === undefined) throw new Error('fixture too small');
    entry.date = '2026-02-30';
    expect(code(JSON.stringify(envelope))).toBe('INVALID_BACKUP');
  });

  test('an unbalanced transfer (ledger invariant) is refused', () => {
    const envelope = envelopeOf();
    const transfer = entriesOf(envelope).find((entry) => entry.kind === 'transfer');
    const postings = transfer?.postings as Record<string, unknown>[] | undefined;
    if (postings?.[1] === undefined) throw new Error('fixture has no transfer');
    postings[1].amount = 1;
    expect(code(JSON.stringify(envelope))).toBe('INVALID_BACKUP');
  });

  test('the decoded dataset is deep-frozen and trusted; a second decode is a distinct object (F2)', () => {
    const text = encoded();
    const first = unwrap(decodeBackup(text));
    expect(isTrustedDataset(first.dataset)).toBe(true);
    expect(() => { first.dataset.book.name = 'Diubah'; }).toThrow(TypeError);
    const second = unwrap(decodeBackup(text)).dataset;
    expect(second).not.toBe(first.dataset);
    expect(second.book.name).toBe('Masjid Contoh');
  });
});

describe('backupFileName', () => {
  test('names book, book version and export date without unsafe characters', () => {
    const data = persisted({ ...goldenBook(), book: { ...goldenBook().book, name: 'Masjid Al-Ikhlas / RT 05' } }, 12);
    expect(backupFileName(data, EXPORTED_AT)).toBe('cadangan-masjid-al-ikhlas-rt-05-versi-12-2026-10-23.json');
  });

  test('a name without letters or digits still gives a usable file name', () => {
    const data = persisted({ ...goldenBook(), book: { ...goldenBook().book, name: '***' } }, 1);
    expect(backupFileName(data, EXPORTED_AT)).toBe('cadangan-buku-versi-1-2026-10-23.json');
  });
});
