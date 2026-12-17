// Indonesian bank CSV export preset detector (FR-09: BCA, BSI, Mandiri).
// Pure header inspection with BOM/case/whitespace normalization.

export type BankPresetId = 'bca' | 'bsi' | 'mandiri';
export type BankAmountMode = 'single' | 'split';

export interface BankPresetColumns {
  date: string;
  description: string;
  amount?: string;
  debit?: string;
  credit?: string;
  balance?: string;
}

export interface BankPresetMatch {
  preset: BankPresetId;
  label: string;
  amountMode: BankAmountMode;
  columns: BankPresetColumns;
}

interface NormalizedHeader {
  clean: string;
  key: string;
}

function normalizeHeader(header: string): NormalizedHeader {
  const clean = header.replace(/^\uFEFF/, '').trim();
  const key = clean.replace(/\s+/g, ' ').toLowerCase();
  return { clean, key };
}

function findHeader(headers: readonly NormalizedHeader[], aliases: readonly string[]): string | undefined {
  for (const alias of aliases) {
    const found = headers.find((item) => item.key === alias);
    if (found !== undefined) return found.clean;
  }
  return undefined;
}

/**
 * Detects common Indonesian bank CSV statement exports (BCA, BSI, Mandiri) from their header row.
 * Returns null when headers do not match a known bank statement layout.
 */
export function detectBankCsvPreset(headers: readonly string[]): BankPresetMatch | null {
  if (headers.length === 0) return null;
  const normalized = headers.map(normalizeHeader);

  // Mandiri: Post Date, Remarks, Debit, Credit (+ optional Balance)
  const mandiriDate = findHeader(normalized, ['post date', 'posting date']);
  const mandiriDesc = findHeader(normalized, ['remarks']);
  const mandiriDebit = findHeader(normalized, ['debit']);
  const mandiriCredit = findHeader(normalized, ['credit']);
  if (
    mandiriDate !== undefined
    && mandiriDesc !== undefined
    && mandiriDebit !== undefined
    && mandiriCredit !== undefined
  ) {
    const balance = findHeader(normalized, ['balance', 'saldo']);
    const columns: BankPresetColumns = {
      date: mandiriDate,
      description: mandiriDesc,
      debit: mandiriDebit,
      credit: mandiriCredit,
      ...(balance === undefined ? {} : { balance }),
    };
    return {
      preset: 'mandiri',
      label: 'Mandiri',
      amountMode: 'split',
      columns,
    };
  }

  // BSI: Tanggal, Deskripsi, Debit, Kredit (+ optional Saldo)
  const bsiDate = findHeader(normalized, ['tanggal', 'tanggal transaksi', 'tgl']);
  const bsiDesc = findHeader(normalized, ['deskripsi']);
  const bsiDebit = findHeader(normalized, ['debit', 'debet']);
  const bsiCredit = findHeader(normalized, ['kredit']);
  if (
    bsiDate !== undefined
    && bsiDesc !== undefined
    && bsiDebit !== undefined
    && bsiCredit !== undefined
  ) {
    const balance = findHeader(normalized, ['saldo', 'balance']);
    const columns: BankPresetColumns = {
      date: bsiDate,
      description: bsiDesc,
      debit: bsiDebit,
      credit: bsiCredit,
      ...(balance === undefined ? {} : { balance }),
    };
    return {
      preset: 'bsi',
      label: 'BSI',
      amountMode: 'split',
      columns,
    };
  }

  // BCA: Tanggal, Keterangan, Jumlah (+ optional Saldo)
  const bcaDate = findHeader(normalized, ['tanggal', 'tanggal transaksi']);
  const bcaDesc = findHeader(normalized, ['keterangan']);
  const bcaAmount = findHeader(normalized, ['jumlah']);
  if (bcaDate !== undefined && bcaDesc !== undefined && bcaAmount !== undefined) {
    const balance = findHeader(normalized, ['saldo', 'balance']);
    const columns: BankPresetColumns = {
      date: bcaDate,
      description: bcaDesc,
      amount: bcaAmount,
      ...(balance === undefined ? {} : { balance }),
    };
    return {
      preset: 'bca',
      label: 'BCA',
      amountMode: 'single',
      columns,
    };
  }

  return null;
}
