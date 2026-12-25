import { checkCandidateBytes, checkIntakeQuota } from './capacity';
import {
  activeTargetIssues, append, auditFor, duplicateCommand, entryFromPost, finalize, isCommandUsed, priorCommand,
} from './command-support';
import { fail, failIssues, ok, type Result } from './errors';
import type { CorrectInput, CreateBookInput, Dataset, Entry, OpeningInput, PostInput } from './model';
import { isMeaningfulReason } from './primitives';
import { validateDataset } from './validate';

// Ledger commands (TECH_SPEC §3.2). Each returns a fully validated new Dataset
// or an error, never mutates its input, and never changes `revision`.
// Retrying an identical command returns the same `data` object.

const CORRECTABLE: readonly Entry['kind'][] = ['income', 'expense', 'transfer'];

/** New book with masters and a create_book audit event; revision 0 (FR-01). */
export function createDataset(input: CreateBookInput): Result<Dataset> {
  const created = validateDataset({
    book: { ...input.book, currency: input.book.currency ?? 'IDR' },
    revision: 0,
    funds: input.funds, accounts: input.accounts, categories: input.categories,
    entries: [],
    auditEvents: [auditFor('create_book', input.book.id, input.book.createdAt, [], '', input.commandId)],
  });
  if (!created.ok) return created;
  const bytes = checkCandidateBytes(created.value, 'write');
  return bytes.ok ? created : bytes;
}

/** Opening balance for one fund/account cell, dated on book.startDate; may be zero or negative. */
export function postOpening(data: Dataset, input: OpeningInput): Result<Dataset> {
  const entry: Entry = {
    id: input.id, commandId: input.commandId, kind: 'opening', date: data.book.startDate, categoryId: null,
    publicNote: '', privateNote: '', postings: [{ fundId: input.fundId, accountId: input.accountId, amount: input.amount }],
    reversalOf: null, replacesId: null, adjustmentOf: null, reason: null, createdAt: input.createdAt,
  };
  const audit = auditFor('post', entry.id, entry.createdAt, [entry], '', entry.commandId);
  const prior = priorCommand(data, input.commandId, audit, [entry]);
  if (prior === 'same') return ok(data);
  if (prior === 'conflict') return duplicateCommand();
  const inactive = activeTargetIssues(data, entry, '');
  if (inactive.length > 0) return failIssues(inactive);
  return finalize(append(data, [entry], audit), new Map([[data.entries.length, '']]), 'write');
}

/** Income/expense (one posting) or transfer (two inverse postings, internal reason); counts toward the intake quota. */
export function postEntry(data: Dataset, input: PostInput): Result<Dataset> {
  const entry = entryFromPost(input, null);
  const audit = auditFor('post', entry.id, entry.createdAt, [entry], entry.reason ?? '', entry.commandId);
  const prior = priorCommand(data, input.commandId, audit, [entry]);
  if (prior === 'same') return ok(data);
  if (prior === 'conflict') return duplicateCommand();
  const inactive = activeTargetIssues(data, entry, '');
  if (inactive.length > 0) return failIssues(inactive);
  const quota = checkIntakeQuota(data);
  if (!quota.ok) return quota;
  return finalize(append(data, [entry], audit), new Map([[data.entries.length, '']]), 'intake');
}

function reversalOf(target: Entry, input: CorrectInput): Entry {
  return {
    id: input.reversalId, commandId: input.commandId, kind: 'reversal', date: target.date, categoryId: null,
    publicNote: '', privateNote: '',
    postings: target.postings.map((posting) => ({ ...posting, amount: 0 - posting.amount })),
    reversalOf: target.id, replacesId: null, adjustmentOf: null, reason: input.reason, createdAt: input.at,
  };
}

function correctionPreconditions(data: Dataset, target: Entry, input: CorrectInput): Result<null> {
  const replacementCommand = input.replacement.commandId;
  if (replacementCommand === input.commandId || isCommandUsed(data, replacementCommand)) {
    return duplicateCommand('replacement.commandId');
  }
  if (!CORRECTABLE.includes(target.kind)) {
    return fail('VALIDATION_ERROR', 'Hanya pemasukan, pengeluaran atau transfer yang dapat dikoreksi; saldo awal memakai koreksi saldo awal.', { targetId: 'Jenis transaksi tidak dapat dikoreksi.' });
  }
  if (data.entries.some((entry) => entry.kind === 'reversal' && entry.reversalOf === target.id)) {
    return fail('ALREADY_REVERSED', 'Transaksi ini sudah dikoreksi.', { targetId: 'Sudah dibalik.' });
  }
  if (!isMeaningfulReason(input.reason)) {
    return fail('VALIDATION_ERROR', 'Alasan koreksi wajib diisi.', { reason: 'Alasan wajib diisi.' });
  }
  return ok(null);
}

/** Correction = reversal of the target + replacement, appended in one Result (FR-04). */
export function correctEntry(data: Dataset, input: CorrectInput): Result<Dataset> {
  const target = data.entries.find((entry) => entry.id === input.targetId);
  if (target === undefined) {
    return fail('INVALID_REFERENCE', 'Transaksi yang dikoreksi tidak ditemukan.', { targetId: 'Tidak ditemukan.' });
  }
  const reversal = reversalOf(target, input);
  const replacement = entryFromPost(input.replacement, target.id);
  const audit = auditFor('correct', reversal.id, input.at, [reversal, replacement], input.reason, input.commandId);
  const prior = priorCommand(data, input.commandId, audit, [reversal, replacement]);
  if (prior === 'same') return ok(data);
  if (prior === 'conflict') return duplicateCommand();
  const preconditions = correctionPreconditions(data, target, input);
  if (!preconditions.ok) return preconditions;
  const inactive = activeTargetIssues(data, replacement, 'replacement.');
  if (inactive.length > 0) return failIssues(inactive);
  const index = data.entries.length;
  return finalize(append(data, [reversal, replacement], audit), new Map([[index, 'reversal.'], [index + 1, 'replacement.']]), 'write');
}
