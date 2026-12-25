import { t } from './i18n';
import { formatRupiahInput as grouped } from '../../domain/calculator';
import { parseRupiah as parseIdr, parseMoney, type Currency } from '../../domain/money';
import { fail, ok, type Result } from '../../domain/errors';

// One book per tab. Only the root workspace (or public route) selects its unit.
// Delayed network responses must never change this setting.
let selected: Currency = 'IDR';
export function selectCurrency(currency: Currency = 'IDR') { selected = currency; }
export function bookCurrency(): Currency { return selected; }
export function foreign() { return selected !== 'IDR'; }
export function unit() { return foreign() ? selected : 'Rp'; }
export function parseRupiah(text: string): Result<number> {
  if (!foreign()) return parseIdr(text);
  const amount = parseMoney(text, selected);
  return amount === null ? fail('VALIDATION_ERROR', t("Gunakan angka tanpa pemisah ribuan dan maksimal dua desimal.", "Use up to two decimals without thousands separators.")) : ok(amount);
}
export function formatRupiahInput(raw: string) {
  return foreign() ? (Number(raw)/100).toFixed(2) : grouped(raw);
}
