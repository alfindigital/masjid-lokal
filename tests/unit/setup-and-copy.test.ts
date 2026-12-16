import { describe, expect, test } from 'vitest';
import { emptySetup, setupDraftDirty, setupToForm, type SetupDraft } from '../../src/features/book/setup-draft';
import { errorCopy } from '../../src/ui/error-copy';

// Book setup parsing (FR-01: opening may be zero or negative with confirmation)
// and the DESIGN_SPEC §6 copy for save failures.

const draft = (overrides: Partial<SetupDraft> = {}): SetupDraft => ({
  name: 'Masjid Uji', startDate: '2026-10-01', timeZone: 'Asia/Jakarta', opening: '1.000.000', negative: false, ...overrides,
});

describe('setupToForm', () => {
  test('parses a positive opening', () => {
    expect(setupToForm(draft())).toEqual({ ok: true, value: { name: 'Masjid Uji', startDate: '2026-10-01', timeZone: 'Asia/Jakarta', openingAmount: 1_000_000 } });
  });

  test('zero is a valid opening', () => {
    expect(setupToForm(draft({ opening: '0' }))).toMatchObject({ ok: true, value: { openingAmount: 0 } });
  });

  test('the minus flag makes the opening negative', () => {
    expect(setupToForm(draft({ opening: '50.000', negative: true }))).toMatchObject({ ok: true, value: { openingAmount: -50_000 } });
  });

  test('an empty name is rejected on field name', () => {
    expect(setupToForm(draft({ name: ' ' }))).toMatchObject({ ok: false, error: { fields: { name: 'Wajib diisi.' } } });
  });

  test('an empty start date is rejected on field startDate', () => {
    expect(setupToForm(draft({ startDate: '' }))).toMatchObject({ ok: false, error: { fields: { startDate: 'Wajib diisi.' } } });
  });

  test('an empty opening is rejected on field opening', () => {
    expect(setupToForm(draft({ opening: '' }))).toMatchObject({ ok: false, error: { fields: { opening: 'Wajib diisi; isi 0 bila belum ada saldo.' } } });
  });

  test('a malformed opening is rejected on field opening', () => {
    const result = setupToForm(draft({ opening: '-5' }));
    expect(!result.ok && result.error.fields?.opening).toContain('Nominal harus berupa angka rupiah');
  });

  test('reports every field problem at once', () => {
    const result = setupToForm(draft({ name: '', startDate: '', opening: '' }));
    expect(!result.ok && Object.keys(result.error.fields ?? {})).toEqual(['name', 'startDate', 'opening']);
  });
});

describe('errorCopy (DESIGN_SPEC §6)', () => {
  test('stale revision uses the reload copy', () => {
    expect(errorCopy({ code: 'STALE_REVISION', message: 'x' })).toBe('Buku berubah di tab lain. Salin catatan ini, lalu muat ulang.');
  });

  test('quota uses the device copy', () => {
    expect(errorCopy({ code: 'STORAGE_FAILED', message: 'x', fields: { storage: 'quota' } }))
      .toBe('Perangkat tidak dapat menyimpan perubahan. Catatanmu masih di formulir. Coba simpan cadangan atau kosongkan ruang perangkat.');
  });

  test('another storage failure says the form is kept', () => {
    expect(errorCopy({ code: 'STORAGE_FAILED', message: 'x', fields: { storage: 'unavailable' } })).toContain('Catatanmu masih di formulir.');
  });

  test('other errors keep the domain message', () => {
    expect(errorCopy({ code: 'VALIDATION_ERROR', message: 'Tanggal tidak valid.' })).toBe('Tanggal tidak valid.');
  });
});

// T09: the setup shell is an editorDirty source (beforeunload, update gate).
describe('setupDraftDirty', () => {
  test('the untouched form is clean', () => {
    expect(setupDraftDirty(emptySetup())).toBe(false);
  });
  test.each([
    ['name', { name: 'Masjid' }],
    ['start date', { startDate: '2026-10-01' }],
    ['opening', { opening: '5' }],
    ['minus flag', { negative: true }],
    ['time zone', { timeZone: 'Asia/Jayapura' as const }],
  ])('typing the %s makes it dirty', (_label, patch) => {
    expect(setupDraftDirty({ ...emptySetup(), ...patch })).toBe(true);
  });
  test('only spaces in the name stay clean', () => {
    expect(setupDraftDirty({ ...emptySetup(), name: '   ' })).toBe(false);
  });
});
