import { describe, expect, test } from 'vitest';
import { detectBankCsvPreset } from '../../src/domain/bank-presets';

describe('detectBankCsvPreset (FR-09 Indonesian bank CSV presets)', () => {
  test('detects BCA export headers (Tanggal, Keterangan, Jumlah)', () => {
    expect(detectBankCsvPreset(['Tanggal', 'Keterangan', 'Jumlah'])).toEqual({
      preset: 'bca',
      label: 'BCA',
      amountMode: 'single',
      columns: {
        date: 'Tanggal',
        description: 'Keterangan',
        amount: 'Jumlah',
      },
    });

    expect(detectBankCsvPreset(['Tanggal', 'Keterangan', 'Cabang', 'Jumlah', 'Saldo'])).toEqual({
      preset: 'bca',
      label: 'BCA',
      amountMode: 'single',
      columns: {
        date: 'Tanggal',
        description: 'Keterangan',
        amount: 'Jumlah',
        balance: 'Saldo',
      },
    });
  });

  test('detects BSI export headers (Tanggal, Deskripsi, Debit, Kredit)', () => {
    expect(detectBankCsvPreset(['Tanggal', 'Deskripsi', 'Debit', 'Kredit'])).toEqual({
      preset: 'bsi',
      label: 'BSI',
      amountMode: 'split',
      columns: {
        date: 'Tanggal',
        description: 'Deskripsi',
        debit: 'Debit',
        credit: 'Kredit',
      },
    });

    expect(detectBankCsvPreset(['No', 'Tanggal', 'Deskripsi', 'Debit', 'Kredit', 'Saldo'])).toEqual({
      preset: 'bsi',
      label: 'BSI',
      amountMode: 'split',
      columns: {
        date: 'Tanggal',
        description: 'Deskripsi',
        debit: 'Debit',
        credit: 'Kredit',
        balance: 'Saldo',
      },
    });
  });

  test('detects Mandiri export headers (Post Date, Remarks, Debit, Credit)', () => {
    expect(detectBankCsvPreset(['Post Date', 'Remarks', 'Debit', 'Credit'])).toEqual({
      preset: 'mandiri',
      label: 'Mandiri',
      amountMode: 'split',
      columns: {
        date: 'Post Date',
        description: 'Remarks',
        debit: 'Debit',
        credit: 'Credit',
      },
    });

    expect(detectBankCsvPreset(['Account No', 'Post Date', 'Remarks', 'Debit', 'Credit', 'Balance'])).toEqual({
      preset: 'mandiri',
      label: 'Mandiri',
      amountMode: 'split',
      columns: {
        date: 'Post Date',
        description: 'Remarks',
        debit: 'Debit',
        credit: 'Credit',
        balance: 'Balance',
      },
    });
  });

  test('normalizes case, outer whitespace, and UTF-8 BOM', () => {
    expect(detectBankCsvPreset(['\uFEFF post date ', 'REMARKS', 'debit', 'CREDIT'])).toEqual({
      preset: 'mandiri',
      label: 'Mandiri',
      amountMode: 'split',
      columns: {
        date: 'post date',
        description: 'REMARKS',
        debit: 'debit',
        credit: 'CREDIT',
      },
    });
  });

  test('returns null for generic Masjid Lokal headers, incomplete headers, or empty list', () => {
    expect(detectBankCsvPreset(['date', 'kind', 'amount', 'fund', 'account', 'category'])).toBeNull();
    expect(detectBankCsvPreset(['Tanggal', 'Keterangan'])).toBeNull();
    expect(detectBankCsvPreset(['Tanggal', 'Deskripsi', 'Debit'])).toBeNull();
    expect(detectBankCsvPreset([])).toBeNull();
  });
});
