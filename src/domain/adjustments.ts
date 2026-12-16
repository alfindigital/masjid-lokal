import { append, auditFor, duplicateCommand, finalize, priorCommand } from './command-support';
import { fail, ok, type Result } from './errors';
import { MAX_RUPIAH } from './limits';
import type { AdjustOpeningInput, Dataset, Entry, Id } from './model';
import { isMeaningfulReason } from './primitives';

// Opening correction rule (TECH_SPEC §2.4, A02): an opening is never edited or
// reversed. The operator states the correct signed amount for the cell; the
// domain appends an adjustment of delta = correctOpeningAmount − (opening +
// every earlier adjustment of that opening), dated book.startDate. A zero
// delta is rejected. Reports show adjustments separately, never as cashflow.

/** Opening amount plus its adjustments that appear before `stopAt` (all when null). */
function openingTotal(data: Dataset, opening: Entry, stopAt: Id | null): number {
  let total = opening.postings[0]?.amount ?? 0;
  for (const entry of data.entries) {
    if (entry.id === stopAt) break;
    if (entry.kind === 'adjustment' && entry.adjustmentOf === opening.id) total += entry.postings[0]?.amount ?? 0;
  }
  return total;
}

function findOpening(data: Dataset, openingId: Id): Result<Entry> {
  const opening = data.entries.find((entry) => entry.id === openingId);
  if (opening === undefined) return fail('INVALID_REFERENCE', 'Saldo awal tidak ditemukan.', { openingId: 'Tidak ditemukan.' });
  if (opening.kind !== 'opening') return fail('VALIDATION_ERROR', 'Koreksi ini hanya untuk saldo awal.', { openingId: 'Bukan saldo awal.' });
  return ok(opening);
}

function checkAmount(value: number): Result<null> {
  if (!Number.isSafeInteger(value)) {
    return fail('VALIDATION_ERROR', 'Nilai awal yang benar harus bilangan bulat rupiah.', { correctOpeningAmount: 'Harus bilangan bulat.' });
  }
  if (Math.abs(value) > MAX_RUPIAH) {
    return fail('LIMIT_EXCEEDED', 'Nilai melebihi batas Rp1.000.000.000.000.', { correctOpeningAmount: 'Melebihi batas.' });
  }
  return ok(null);
}

function adjustmentEntry(data: Dataset, opening: Entry, input: AdjustOpeningInput, delta: number): Entry {
  const [posting] = opening.postings;
  return {
    id: input.id, commandId: input.commandId, kind: 'adjustment', date: data.book.startDate, categoryId: null,
    publicNote: '', privateNote: '',
    postings: [{ fundId: posting?.fundId ?? '', accountId: posting?.accountId ?? '', amount: delta }],
    reversalOf: null, replacesId: null, adjustmentOf: opening.id, reason: input.reason, createdAt: input.at,
  };
}

export function adjustOpening(data: Dataset, input: AdjustOpeningInput): Result<Dataset> {
  const found = findOpening(data, input.openingId);
  if (!found.ok) return found;
  const amount = checkAmount(input.correctOpeningAmount);
  if (!amount.ok) return amount;
  const stored = data.auditEvents.find((event) => event.commandId === input.commandId);
  const delta = input.correctOpeningAmount - openingTotal(data, found.value, stored?.entryIds[0] ?? null);
  const entry = adjustmentEntry(data, found.value, input, delta);
  const audit = auditFor('adjust_opening', entry.id, input.at, [entry], input.reason, input.commandId);
  const prior = priorCommand(data, input.commandId, audit, [entry]);
  if (prior === 'same') return ok(data);
  if (prior === 'conflict') return duplicateCommand();
  if (delta === 0) {
    return fail('VALIDATION_ERROR', 'Nilai awal sudah sesuai; tidak ada selisih untuk dikoreksi.', { correctOpeningAmount: 'Selisih nol.' });
  }
  if (!isMeaningfulReason(input.reason)) {
    return fail('VALIDATION_ERROR', 'Alasan koreksi saldo awal wajib diisi.', { reason: 'Alasan wajib diisi.' });
  }
  return finalize(append(data, [entry], audit), new Map([[data.entries.length, '']]), 'write');
}
