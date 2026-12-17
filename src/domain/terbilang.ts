import { isRupiah } from './money';

// Indonesian Rupiah spelling (terbilang) for donation receipts (FR-07).
// Strictly integer Rupiah within ±MAX_RUPIAH (Rp1.000.000.000.000).

const SMALL: readonly string[] = [
  '',
  'satu',
  'dua',
  'tiga',
  'empat',
  'lima',
  'enam',
  'tujuh',
  'delapan',
  'sembilan',
  'sepuluh',
  'sebelas',
] as const;

function spellPositive(n: number): string {
  if (n < 12) {
    return SMALL[n] ?? '';
  }
  if (n < 20) {
    return `${spellPositive(n - 10)} belas`;
  }
  if (n < 100) {
    const tens = `${spellPositive(Math.floor(n / 10))} puluh`;
    const rem = n % 10;
    return rem === 0 ? tens : `${tens} ${spellPositive(rem)}`;
  }
  if (n < 200) {
    const rem = n - 100;
    return rem === 0 ? 'seratus' : `seratus ${spellPositive(rem)}`;
  }
  if (n < 1_000) {
    const hundreds = `${spellPositive(Math.floor(n / 100))} ratus`;
    const rem = n % 100;
    return rem === 0 ? hundreds : `${hundreds} ${spellPositive(rem)}`;
  }
  if (n < 2_000) {
    const rem = n - 1_000;
    return rem === 0 ? 'seribu' : `seribu ${spellPositive(rem)}`;
  }
  if (n < 1_000_000) {
    const thousands = `${spellPositive(Math.floor(n / 1_000))} ribu`;
    const rem = n % 1_000;
    return rem === 0 ? thousands : `${thousands} ${spellPositive(rem)}`;
  }
  if (n < 1_000_000_000) {
    const millions = `${spellPositive(Math.floor(n / 1_000_000))} juta`;
    const rem = n % 1_000_000;
    return rem === 0 ? millions : `${millions} ${spellPositive(rem)}`;
  }
  if (n < 1_000_000_000_000) {
    const billions = `${spellPositive(Math.floor(n / 1_000_000_000))} miliar`;
    const rem = n % 1_000_000_000;
    return rem === 0 ? billions : `${billions} ${spellPositive(rem)}`;
  }
  const trillions = `${spellPositive(Math.floor(n / 1_000_000_000_000))} triliun`;
  const rem = n % 1_000_000_000_000;
  return rem === 0 ? trillions : `${trillions} ${spellPositive(rem)}`;
}

function capitalizeFirst(text: string): string {
  if (text === '') return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Converts an integer Rupiah amount into standard Indonesian receipt wording.
 * Example: 1_120_000 -> "Satu juta seratus dua puluh ribu rupiah".
 */
export function rupiahTerbilang(amount: number): string {
  if (!isRupiah(amount)) {
    throw new RangeError(`amount is not a valid integer rupiah within cap: ${String(amount)}`);
  }
  if (amount === 0) {
    return 'Nol rupiah';
  }
  if (amount < 0) {
    return `Minus ${spellPositive(Math.abs(amount))} rupiah`;
  }
  return `${capitalizeFirst(spellPositive(amount))} rupiah`;
}
