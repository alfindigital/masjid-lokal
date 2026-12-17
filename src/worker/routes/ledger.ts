import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { adjustOpening } from '../../domain/adjustments';
import { inLedgerOrder } from '../../domain/balances';
import { correctEntry, postEntry, postOpening } from '../../domain/commands';
import type { DomainError } from '../../domain/errors';
import { NAME_MAX } from '../../domain/limits';
import { addMaster, archiveMaster, type AddMasterInput, type MasterCollection } from '../../domain/masters';
import type {
  CorrectInput,
  Dataset,
  EntryKind,
  LocalDate,
  Period,
  Posting,
  PostInput,
} from '../../domain/model';
import { isLocalDate, isUtcTimestamp, isUuidV4, textLength } from '../../domain/primitives';
import { balanceThrough, summarize } from '../../domain/report';
import { validateDataset } from '../../domain/validate';
import type {
  AccountDto,
  CategoryDto,
  EntryDto,
  FundDto,
} from '../../shared/contracts';
import { newId } from '../auth/crypto';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import {
  commitAddMasterAtomic,
  commitEntriesAtomic,
  commitUpdateMasterAtomic,
  loadMasjidDataset,
  type MasjidDatasetEnvelope,
} from '../db/ledger-repo';
import { errorJson, okJson, readJsonObject } from '../lib/response';

const ENTRY_KINDS: readonly EntryKind[] = [
  'opening',
  'income',
  'expense',
  'transfer',
  'reversal',
  'adjustment',
];
const MASTER_COLLECTIONS: readonly MasterCollection[] = ['funds', 'accounts', 'categories'];
const SAFE_ICON_PATTERN = /^[a-z0-9-]{1,40}$/;
const SAFE_COLOR_PATTERN = /^[a-z0-9-]{1,30}$/;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

function isEntryKind(value: string): value is EntryKind {
  return (ENTRY_KINDS as readonly string[]).includes(value);
}

function isMasterCollection(value: unknown): value is MasterCollection {
  return typeof value === 'string' && (MASTER_COLLECTIONS as readonly string[]).includes(value);
}

function isSafeNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function normalizedName(name: string): string {
  return name.trim().toLocaleLowerCase('id-ID');
}

function statusForDomainError(code: DomainError['code']): ContentfulStatusCode {
  switch (code) {
    case 'STALE_REVISION':
    case 'DUPLICATE_COMMAND':
    case 'ALREADY_REVERSED':
      return 409;
    case 'SNAPSHOT_NOT_FOUND':
      return 404;
    default:
      return 400;
  }
}

function domainErrorResponse(c: Context<WorkerAppEnv>, err: DomainError): Response {
  const status = statusForDomainError(err.code);
  return err.fields === undefined
    ? errorJson(c, status, err.code, err.message)
    : errorJson(c, status, err.code, err.message, { fieldErrors: err.fields });
}

function staleRevisionResponse(c: Context<WorkerAppEnv>, currentRevision: number): Response {
  return errorJson(
    c,
    409,
    'STALE_REVISION',
    'Data kas telah diubah oleh pengurus lain. Muat ulang data terbaru sebelum menyimpan.',
    { currentRevision },
  );
}

function duplicateCommandResponse(c: Context<WorkerAppEnv>): Response {
  return errorJson(
    c,
    409,
    'DUPLICATE_COMMAND',
    'Perintah ini sudah dipakai dengan isi berbeda.',
    { fieldErrors: { commandId: 'Command ID sudah dipakai.' } },
  );
}

function restrictedFundResponse(c: Context<WorkerAppEnv>): Response {
  return errorJson(
    c,
    400,
    'RESTRICTED_FUND_CONFIRM_REQUIRED',
    'Dana sumber ditandai sebagai Dana Terikat. Konfirmasi terlebih dahulu sebelum memindahkan dana.',
    { fieldErrors: { confirmRestrictedTransfer: 'Wajib dikonfirmasi untuk transfer dari Dana Terikat.' } },
  );
}

function parsePostingsInput(raw: unknown): Posting[] | null {
  if (!Array.isArray(raw)) return null;
  const postings: Posting[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return null;
    }
    const rec = item as Record<string, unknown>;
    const fundId = rec['fundId'];
    const accountId = rec['accountId'];
    const amount = rec['amount'];
    if (
      typeof fundId !== 'string' ||
      typeof accountId !== 'string' ||
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount)
    ) {
      return null;
    }
    postings.push({ fundId, accountId, amount });
  }
  return postings;
}

function postingsEqual(a: readonly Posting[], b: readonly Posting[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, index) => {
      const other = b[index];
      return (
        other?.fundId === item.fundId &&
        other.accountId === item.accountId &&
        other.amount === item.amount
      );
    })
  );
}

interface EntryIntent {
  kind: 'opening' | 'income' | 'expense' | 'transfer';
  date: LocalDate;
  categoryId: string | null;
  publicNote: string;
  privateNote: string;
  donorName: string;
  reason: string | null;
  postings: readonly Posting[];
}

function entryMatchesIntent(existing: EntryDto, intent: EntryIntent): boolean {
  return (
    existing.kind === intent.kind &&
    existing.date === intent.date &&
    existing.categoryId === intent.categoryId &&
    existing.publicNote === intent.publicNote &&
    existing.privateNote === intent.privateNote &&
    existing.donorName === intent.donorName &&
    existing.reason === intent.reason &&
    postingsEqual(existing.postings, intent.postings)
  );
}

type IdempotentLookup<T> =
  | { status: 'new' }
  | { status: 'match'; data: T }
  | { status: 'conflict' };

function lookupEntryIdempotency(
  envelope: MasjidDatasetEnvelope,
  commandId: string,
  intent: EntryIntent,
): IdempotentLookup<{ entry: EntryDto; revision: number }> {
  const existingAudit = envelope.auditEvents.find((event) => event.commandId === commandId);
  if (existingAudit === undefined) {
    const usedInEntry = envelope.entries.some((entry) => entry.commandId === commandId);
    return usedInEntry ? { status: 'conflict' } : { status: 'new' };
  }
  if (existingAudit.action !== 'post' || existingAudit.entityIds.length !== 1) {
    return { status: 'conflict' };
  }
  const storedId = existingAudit.entityIds[0];
  const storedEntry = envelope.entries.find((entry) => entry.id === storedId);
  if (storedEntry === undefined || !entryMatchesIntent(storedEntry, intent)) {
    return { status: 'conflict' };
  }
  return {
    status: 'match',
    data: {
      entry: storedEntry,
      revision: existingAudit.revisionAfter ?? envelope.masjid.ledgerRevision,
    },
  };
}

function lookupCorrectionIdempotency(
  envelope: MasjidDatasetEnvelope,
  commandId: string,
  targetId: string,
  reason: string,
  replacementIntent: EntryIntent,
): IdempotentLookup<{ reversal: EntryDto; replacement: EntryDto; revision: number }> {
  const existingAudit = envelope.auditEvents.find((event) => event.commandId === commandId);
  if (existingAudit === undefined) {
    const usedInEntry = envelope.entries.some((entry) => entry.commandId === commandId);
    return usedInEntry ? { status: 'conflict' } : { status: 'new' };
  }
  if (existingAudit.action !== 'correct' || existingAudit.entityIds.length !== 2) {
    return { status: 'conflict' };
  }
  const [reversalId, replacementId] = existingAudit.entityIds;
  const reversal = envelope.entries.find((entry) => entry.id === reversalId);
  const replacement = envelope.entries.find((entry) => entry.id === replacementId);
  if (
    reversal === undefined ||
    replacement === undefined ||
    reversal.kind !== 'reversal' ||
    reversal.reversalOf !== targetId ||
    reversal.reason !== reason ||
    replacement.replacesId !== targetId ||
    !entryMatchesIntent(replacement, replacementIntent)
  ) {
    return { status: 'conflict' };
  }
  return {
    status: 'match',
    data: {
      reversal,
      replacement,
      revision: existingAudit.revisionAfter ?? envelope.masjid.ledgerRevision,
    },
  };
}

function openingTotalThrough(
  envelope: MasjidDatasetEnvelope,
  openingId: string,
  inclusiveAdjustmentId: string,
): number | null {
  const opening = envelope.entries.find((entry) => entry.id === openingId);
  if (opening?.kind !== 'opening') return null;
  let total = opening.postings[0]?.amount ?? 0;
  for (const entry of envelope.entries) {
    if (entry.kind === 'adjustment' && entry.adjustmentOf === openingId) {
      total += entry.postings[0]?.amount ?? 0;
      if (entry.id === inclusiveAdjustmentId) {
        return total;
      }
    }
  }
  return null;
}

function lookupAdjustmentIdempotency(
  envelope: MasjidDatasetEnvelope,
  commandId: string,
  openingId: string,
  correctOpeningAmount: number,
  reason: string,
): IdempotentLookup<{ entry: EntryDto; revision: number }> {
  const existingAudit = envelope.auditEvents.find((event) => event.commandId === commandId);
  if (existingAudit === undefined) {
    const usedInEntry = envelope.entries.some((entry) => entry.commandId === commandId);
    return usedInEntry ? { status: 'conflict' } : { status: 'new' };
  }
  if (existingAudit.action !== 'adjust_opening' || existingAudit.entityIds.length !== 1) {
    return { status: 'conflict' };
  }
  const adjustmentId = existingAudit.entityIds[0];
  const stored = envelope.entries.find((entry) => entry.id === adjustmentId);
  if (
    stored?.kind !== 'adjustment' ||
    stored.adjustmentOf !== openingId ||
    stored.reason !== reason
  ) {
    return { status: 'conflict' };
  }
  const totalAfter = openingTotalThrough(envelope, openingId, stored.id);
  if (totalAfter !== correctOpeningAmount) {
    return { status: 'conflict' };
  }
  return {
    status: 'match',
    data: {
      entry: stored,
      revision: existingAudit.revisionAfter ?? envelope.masjid.ledgerRevision,
    },
  };
}

function requiresRestrictedTransferConfirmation(
  envelope: MasjidDatasetEnvelope,
  postings: readonly Posting[],
  confirmRestrictedTransfer: boolean,
): boolean {
  if (confirmRestrictedTransfer) return false;
  const sourcePosting = postings.find((posting) => posting.amount < 0);
  if (sourcePosting === undefined) return false;
  return envelope.fundsMeta.get(sourcePosting.fundId)?.isRestricted === true;
}

function findMasterDto(
  envelope: MasjidDatasetEnvelope,
  collection: MasterCollection,
  itemId: string,
): FundDto | AccountDto | CategoryDto | undefined {
  switch (collection) {
    case 'funds':
      return envelope.funds.find((item) => item.id === itemId);
    case 'accounts':
      return envelope.accounts.find((item) => item.id === itemId);
    case 'categories':
      return envelope.categories.find((item) => item.id === itemId);
  }
}

function nextSortOrder(
  envelope: MasjidDatasetEnvelope,
  collection: MasterCollection,
): number {
  const list =
    collection === 'funds'
      ? envelope.funds
      : collection === 'accounts'
        ? envelope.accounts
        : envelope.categories;
  let max = 0;
  for (const item of list) {
    if (item.sortOrder > max) max = item.sortOrder;
  }
  return max + 1;
}

function parseQueryInt(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^[0-9]+$/.test(raw.trim())) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseOptionalDonorName(
  body: Record<string, unknown>,
  fieldErrors: Record<string, string>,
  fieldKey = 'donorName',
): string {
  const raw = body['donorName'];
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    fieldErrors[fieldKey] = 'Nama donatur harus berupa teks.';
    return '';
  }
  const trimmed = raw.trim();
  if (textLength(trimmed) > NAME_MAX) {
    fieldErrors[fieldKey] = `Nama donatur maksimal ${String(NAME_MAX)} karakter.`;
    return '';
  }
  return trimmed;
}

function parseOptionalNote(
  body: Record<string, unknown>,
  key: 'publicNote' | 'privateNote',
  fieldErrors: Record<string, string>,
  prefix = '',
): string {
  const raw = body[key];
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    fieldErrors[`${prefix}${key}`] = 'Catatan harus berupa teks.';
    return '';
  }
  return raw;
}

function parseOptionalUuid(
  raw: unknown,
  fieldErrors: Record<string, string>,
  fieldKey: string,
): string | null {
  if (raw === undefined) return newId();
  if (typeof raw !== 'string' || !isUuidV4(raw)) {
    fieldErrors[fieldKey] = 'ID harus berformat UUID v4.';
    return null;
  }
  return raw;
}

function parseOptionalTimestamp(
  raw: unknown,
  fieldErrors: Record<string, string>,
  fieldKey: string,
  fallback: string,
): string | null {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !isUtcTimestamp(raw)) {
    fieldErrors[fieldKey] = 'Waktu harus ISO UTC yang valid.';
    return null;
  }
  return raw;
}

interface ParsedPostBody {
  postInput: PostInput;
  intent: EntryIntent;
  donorName: string;
}

function parseCashOrTransferBody(
  body: Record<string, unknown>,
  kind: 'income' | 'expense' | 'transfer',
  entryId: string,
  commandId: string,
  createdAt: string,
  fieldErrors: Record<string, string>,
  prefix = '',
): ParsedPostBody | null {
  const dateRaw = body['date'];
  if (typeof dateRaw !== 'string' || !isLocalDate(dateRaw)) {
    fieldErrors[`${prefix}date`] = 'Tanggal transaksi harus berformat YYYY-MM-DD yang valid.';
  }

  const publicNote = parseOptionalNote(body, 'publicNote', fieldErrors, prefix);
  const privateNote = parseOptionalNote(body, 'privateNote', fieldErrors, prefix);
  const donorName = parseOptionalDonorName(body, fieldErrors, `${prefix}donorName`);

  const postings = parsePostingsInput(body['postings']);
  if (postings === null) {
    fieldErrors[`${prefix}postings`] = 'Daftar posting tidak valid.';
  }

  if (kind === 'transfer') {
    if (body['categoryId'] !== undefined && body['categoryId'] !== null) {
      fieldErrors[`${prefix}categoryId`] = 'Transfer tidak boleh memiliki kategori.';
    }
    const reasonRaw = body['reason'];
    if (typeof reasonRaw !== 'string') {
      fieldErrors[`${prefix}reason`] = 'Alasan transfer wajib berupa teks.';
    }
    if (postings !== null && postings.length !== 2) {
      fieldErrors[`${prefix}postings`] = 'Transfer harus memiliki tepat dua posting.';
    }
    if (Object.keys(fieldErrors).length > 0 || postings === null) {
      return null;
    }
    const first = postings[0];
    const second = postings[1];
    if (first === undefined || second === undefined) {
      return null;
    }
    const date = dateRaw as LocalDate;
    const reason = reasonRaw as string;
    const postInput: PostInput = {
      id: entryId,
      commandId,
      kind: 'transfer',
      date,
      categoryId: null,
      publicNote,
      privateNote,
      postings: [first, second],
      reason,
      createdAt,
    };
    return {
      postInput,
      donorName,
      intent: {
        kind: 'transfer',
        date,
        categoryId: null,
        publicNote,
        privateNote,
        donorName,
        reason,
        postings: [first, second],
      },
    };
  }

  const categoryIdRaw = body['categoryId'];
  if (typeof categoryIdRaw !== 'string' || !isUuidV4(categoryIdRaw)) {
    fieldErrors[`${prefix}categoryId`] = 'Kategori wajib diisi dengan ID yang valid.';
  }
  if (postings !== null && postings.length !== 1) {
    fieldErrors[`${prefix}postings`] = 'Pemasukan atau pengeluaran harus memiliki tepat satu posting.';
  }
  if (Object.keys(fieldErrors).length > 0 || postings === null) {
    return null;
  }
  const first = postings[0];
  if (first === undefined) return null;
  const date = dateRaw as LocalDate;
  const categoryId = categoryIdRaw as string;
  const postInput: PostInput = {
    id: entryId,
    commandId,
    kind,
    date,
    categoryId,
    publicNote,
    privateNote,
    postings: [first],
    createdAt,
  };
  return {
    postInput,
    donorName,
    intent: {
      kind,
      date,
      categoryId,
      publicNote,
      privateNote,
      donorName,
      reason: null,
      postings: [first],
    },
  };
}

export function createLedgerRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/:id/ledger', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const envelope = await loadMasjidDataset(c.env.DB, masjidId);
    if (envelope === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
    }

    const fieldErrors: Record<string, string> = {};
    const qRaw = c.req.query('q')?.trim() ?? '';
    const fundId = c.req.query('fundId')?.trim() ?? '';
    const accountId = c.req.query('accountId')?.trim() ?? '';
    const categoryId = c.req.query('categoryId')?.trim() ?? '';
    const kindRaw = c.req.query('kind')?.trim() ?? '';
    const fromRaw = c.req.query('from')?.trim() ?? '';
    const toRaw = c.req.query('to')?.trim() ?? '';
    const limitParsed = parseQueryInt(c.req.query('limit'), DEFAULT_LIMIT);
    const offsetParsed = parseQueryInt(c.req.query('offset'), 0);

    if (kindRaw.length > 0 && !isEntryKind(kindRaw)) {
      fieldErrors['kind'] = 'Jenis transaksi tidak dikenal.';
    }
    if (fromRaw.length > 0 && !isLocalDate(fromRaw)) {
      fieldErrors['from'] = 'Tanggal awal tidak valid (format YYYY-MM-DD).';
    }
    if (toRaw.length > 0 && !isLocalDate(toRaw)) {
      fieldErrors['to'] = 'Tanggal akhir tidak valid (format YYYY-MM-DD).';
    }
    if (fromRaw.length > 0 && toRaw.length > 0 && isLocalDate(fromRaw) && isLocalDate(toRaw) && fromRaw > toRaw) {
      fieldErrors['to'] = 'Tanggal akhir harus sama atau setelah tanggal awal.';
    }
    if (limitParsed === null || limitParsed < 1) {
      fieldErrors['limit'] = 'Parameter limit harus bilangan bulat minimal 1.';
    }
    if (offsetParsed === null || offsetParsed < 0) {
      fieldErrors['offset'] = 'Parameter offset harus bilangan bulat minimal 0.';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Parameter filter buku kas tidak valid.', {
        fieldErrors,
      });
    }

    if (fundId.length > 0 && !envelope.funds.some((fund) => fund.id === fundId)) {
      return errorJson(c, 400, 'INVALID_REFERENCE', 'Dana tidak ditemukan pada masjid ini.', {
        fieldErrors: { fundId: 'Dana tidak ditemukan.' },
      });
    }
    if (accountId.length > 0 && !envelope.accounts.some((account) => account.id === accountId)) {
      return errorJson(c, 400, 'INVALID_REFERENCE', 'Akun tidak ditemukan pada masjid ini.', {
        fieldErrors: { accountId: 'Akun tidak ditemukan.' },
      });
    }
    if (categoryId.length > 0 && !envelope.categories.some((cat) => cat.id === categoryId)) {
      return errorJson(c, 400, 'INVALID_REFERENCE', 'Kategori tidak ditemukan pada masjid ini.', {
        fieldErrors: { categoryId: 'Kategori tidak ditemukan.' },
      });
    }

    const limit = Math.min(limitParsed ?? DEFAULT_LIMIT, MAX_LIMIT);
    const offset = offsetParsed ?? 0;

    let maxDate: LocalDate = envelope.masjid.startDate;
    for (const entry of envelope.dataset.entries) {
      if (entry.date > maxDate) maxDate = entry.date;
    }

    const periodTo: LocalDate =
      toRaw.length > 0 ? toRaw : fromRaw.length > 0 && fromRaw > maxDate ? fromRaw : maxDate;
    const periodFrom: LocalDate =
      fromRaw.length > 0
        ? fromRaw
        : periodTo < envelope.masjid.startDate
          ? periodTo
          : envelope.masjid.startDate;
    const period: Period = {
      from: periodFrom,
      to: periodTo,
      ...(fundId.length > 0 ? { fundId } : {}),
      ...(accountId.length > 0 ? { accountId } : {}),
    };

    const summaryResult = summarize(envelope.dataset, period);
    if (!summaryResult.ok) {
      return domainErrorResponse(c, summaryResult.error);
    }

    const balanceThroughDate: LocalDate = toRaw.length > 0 ? toRaw : maxDate;
    const total = balanceThrough(envelope.dataset, balanceThroughDate);
    const byFund: Record<string, number> = {};
    for (const fund of envelope.funds) {
      byFund[fund.id] = balanceThrough(envelope.dataset, balanceThroughDate, { fundId: fund.id });
    }
    const byAccount: Record<string, number> = {};
    for (const account of envelope.accounts) {
      byAccount[account.id] = balanceThrough(envelope.dataset, balanceThroughDate, {
        accountId: account.id,
      });
    }

    const fundNames = new Map(envelope.funds.map((f) => [f.id, f.name.toLocaleLowerCase('id-ID')]));
    const accountNames = new Map(
      envelope.accounts.map((a) => [a.id, a.name.toLocaleLowerCase('id-ID')]),
    );
    const categoryNames = new Map(
      envelope.categories.map((cat) => [cat.id, cat.name.toLocaleLowerCase('id-ID')]),
    );
    const entryDtoById = new Map(envelope.entries.map((entry) => [entry.id, entry]));

    const queryLower = qRaw.toLocaleLowerCase('id-ID');
    const orderedNewestFirst: EntryDto[] = [];
    for (const entry of inLedgerOrder(envelope.dataset.entries).reverse()) {
      const dto = entryDtoById.get(entry.id);
      if (dto !== undefined) orderedNewestFirst.push(dto);
    }

    const filtered = orderedNewestFirst.filter((entry) => {
      if (kindRaw.length > 0 && entry.kind !== kindRaw) return false;
      if (fromRaw.length > 0 && entry.date < fromRaw) return false;
      if (toRaw.length > 0 && entry.date > toRaw) return false;
      if (categoryId.length > 0 && entry.categoryId !== categoryId) return false;
      if (fundId.length > 0 && !entry.postings.some((p) => p.fundId === fundId)) return false;
      if (accountId.length > 0 && !entry.postings.some((p) => p.accountId === accountId)) {
        return false;
      }
      if (queryLower.length > 0) {
        const haystacks: string[] = [
          entry.publicNote.toLocaleLowerCase('id-ID'),
          entry.privateNote.toLocaleLowerCase('id-ID'),
          entry.donorName.toLocaleLowerCase('id-ID'),
          (entry.reason ?? '').toLocaleLowerCase('id-ID'),
        ];
        if (entry.categoryId !== null) {
          const catName = categoryNames.get(entry.categoryId);
          if (catName !== undefined) haystacks.push(catName);
        }
        for (const posting of entry.postings) {
          const fName = fundNames.get(posting.fundId);
          const aName = accountNames.get(posting.accountId);
          if (fName !== undefined) haystacks.push(fName);
          if (aName !== undefined) haystacks.push(aName);
        }
        if (!haystacks.some((text) => text.includes(queryLower))) return false;
      }
      return true;
    });

    const totalEntries = filtered.length;
    const pagedEntries = filtered.slice(offset, offset + limit);
    const hasMore = offset + pagedEntries.length < totalEntries;

    return okJson(
      c,
      {
        masjid: envelope.masjid,
        role: c.get('memberRole'),
        revision: envelope.masjid.ledgerRevision,
        summary: summaryResult.value,
        balances: { total, byFund, byAccount },
        funds: envelope.funds,
        accounts: envelope.accounts,
        categories: envelope.categories,
        entries: pagedEntries,
        totalEntries,
        hasMore,
      },
      200,
    );
  });

  routes.post('/:id/entries', requireUser, requireMasjidRole('ledger:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const commandId = body['commandId'];
    if (typeof commandId !== 'string' || !isUuidV4(commandId)) {
      fieldErrors['commandId'] = 'commandId wajib berformat UUID v4.';
    }

    const expectedRevision = body['expectedRevision'];
    if (!isSafeNonNegativeInt(expectedRevision)) {
      fieldErrors['expectedRevision'] = 'expectedRevision wajib bilangan bulat minimal 0.';
    }

    const kind = body['kind'];
    if (kind !== 'opening' && kind !== 'income' && kind !== 'expense' && kind !== 'transfer') {
      fieldErrors['kind'] = 'Jenis transaksi harus opening, income, expense, atau transfer.';
    }

    const entryId = parseOptionalUuid(body['id'], fieldErrors, 'id');
    const nowIso = new Date().toISOString();
    const createdAt = parseOptionalTimestamp(body['createdAt'], fieldErrors, 'createdAt', nowIso);

    let confirmRestrictedTransfer = false;
    if (body['confirmRestrictedTransfer'] !== undefined) {
      if (typeof body['confirmRestrictedTransfer'] !== 'boolean') {
        fieldErrors['confirmRestrictedTransfer'] = 'confirmRestrictedTransfer harus berupa boolean.';
      } else {
        confirmRestrictedTransfer = body['confirmRestrictedTransfer'];
      }
    }

    if (
      Object.keys(fieldErrors).length > 0 ||
      typeof commandId !== 'string' ||
      !isSafeNonNegativeInt(expectedRevision) ||
      (kind !== 'opening' && kind !== 'income' && kind !== 'expense' && kind !== 'transfer') ||
      entryId === null ||
      createdAt === null
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data transaksi tidak valid.', { fieldErrors });
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const envelope = await loadMasjidDataset(c.env.DB, masjidId);
    if (envelope === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
    }

    let intent: EntryIntent;
    let donorName = '';
    let domainResult: ReturnType<typeof postEntry>;

    if (kind === 'opening') {
      if (body['date'] !== undefined && body['date'] !== envelope.masjid.startDate) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Saldo awal harus bertanggal mulai buku.', {
          fieldErrors: { date: 'Harus sama dengan tanggal mulai buku.' },
        });
      }

      let fundId: unknown = body['fundId'];
      let accountId: unknown = body['accountId'];
      let amount: unknown = body['amount'];

      if (body['postings'] !== undefined) {
        const postings = parsePostingsInput(body['postings']);
        if (postings?.length !== 1 || postings[0] === undefined) {
          return errorJson(c, 400, 'VALIDATION_ERROR', 'Saldo awal harus memiliki tepat satu posting.', {
            fieldErrors: { postings: 'Harus tepat satu posting.' },
          });
        }
        fundId = postings[0].fundId;
        accountId = postings[0].accountId;
        amount = postings[0].amount;
      }

      if (typeof fundId !== 'string' || !isUuidV4(fundId)) {
        fieldErrors['fundId'] = 'Dana wajib diisi dengan ID yang valid.';
      }
      if (typeof accountId !== 'string' || !isUuidV4(accountId)) {
        fieldErrors['accountId'] = 'Akun wajib diisi dengan ID yang valid.';
      }
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
        fieldErrors['amount'] = 'Nominal saldo awal harus bilangan bulat rupiah.';
      }
      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data saldo awal tidak valid.', {
          fieldErrors,
        });
      }

      const validFundId = fundId as string;
      const validAccountId = accountId as string;
      const validAmount = amount as number;

      intent = {
        kind: 'opening',
        date: envelope.masjid.startDate,
        categoryId: null,
        publicNote: '',
        privateNote: '',
        donorName: '',
        reason: null,
        postings: [{ fundId: validFundId, accountId: validAccountId, amount: validAmount }],
      };

      const idempotent = lookupEntryIdempotency(envelope, commandId, intent);
      if (idempotent.status === 'match') {
        return okJson(c, idempotent.data, 200);
      }
      if (idempotent.status === 'conflict') {
        return duplicateCommandResponse(c);
      }

      if (expectedRevision !== envelope.masjid.ledgerRevision) {
        return staleRevisionResponse(c, envelope.masjid.ledgerRevision);
      }

      domainResult = postOpening(envelope.dataset, {
        id: entryId,
        commandId,
        fundId: validFundId,
        accountId: validAccountId,
        amount: validAmount,
        createdAt,
      });
    } else {
      const parsedPost = parseCashOrTransferBody(
        body,
        kind,
        entryId,
        commandId,
        createdAt,
        fieldErrors,
      );
      if (parsedPost === null) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data transaksi tidak valid.', {
          fieldErrors,
        });
      }

      intent = parsedPost.intent;
      donorName = parsedPost.donorName;

      const idempotent = lookupEntryIdempotency(envelope, commandId, intent);
      if (idempotent.status === 'match') {
        return okJson(c, idempotent.data, 200);
      }
      if (idempotent.status === 'conflict') {
        return duplicateCommandResponse(c);
      }

      if (expectedRevision !== envelope.masjid.ledgerRevision) {
        return staleRevisionResponse(c, envelope.masjid.ledgerRevision);
      }

      domainResult = postEntry(envelope.dataset, parsedPost.postInput);
    }

    if (!domainResult.ok) {
      return domainErrorResponse(c, domainResult.error);
    }

    const newEntry = domainResult.value.entries.at(-1);
    const newAudit = domainResult.value.auditEvents.at(-1);
    if (newEntry === undefined || newAudit === undefined) {
      return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyusun transaksi kas.');
    }

    if (
      newEntry.kind === 'transfer' &&
      requiresRestrictedTransferConfirmation(envelope, newEntry.postings, confirmRestrictedTransfer)
    ) {
      return restrictedFundResponse(c);
    }

    const entryDto: EntryDto = {
      ...newEntry,
      donorName,
      createdByUserId: actorUserId,
    };

    const committed = await commitEntriesAtomic(c.env.DB, {
      masjidId,
      actorUserId,
      expectedRevision,
      auditId: newAudit.id,
      action: 'post',
      reason: newAudit.reason,
      commandId: newAudit.commandId,
      createdAt: newAudit.at,
      entries: [entryDto],
    });

    if (!committed.ok) {
      const fresh = await loadMasjidDataset(c.env.DB, masjidId);
      if (fresh === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }
      const recheck = lookupEntryIdempotency(fresh, commandId, intent);
      if (recheck.status === 'match') {
        return okJson(c, recheck.data, 200);
      }
      if (recheck.status === 'conflict') {
        return duplicateCommandResponse(c);
      }
      return staleRevisionResponse(c, fresh.masjid.ledgerRevision);
    }

    return okJson(c, { entry: entryDto, revision: committed.revision }, 201);
  });

  routes.post(
    '/:id/entries/:entryId/correct',
    requireUser,
    requireMasjidRole('ledger:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const commandId = body['commandId'];
      if (typeof commandId !== 'string' || !isUuidV4(commandId)) {
        fieldErrors['commandId'] = 'commandId wajib berformat UUID v4.';
      }

      const expectedRevision = body['expectedRevision'];
      if (!isSafeNonNegativeInt(expectedRevision)) {
        fieldErrors['expectedRevision'] = 'expectedRevision wajib bilangan bulat minimal 0.';
      }

      const reason = body['reason'];
      if (typeof reason !== 'string') {
        fieldErrors['reason'] = 'Alasan koreksi wajib berupa teks.';
      }

      let confirmRestrictedTransfer = false;
      if (body['confirmRestrictedTransfer'] !== undefined) {
        if (typeof body['confirmRestrictedTransfer'] !== 'boolean') {
          fieldErrors['confirmRestrictedTransfer'] =
            'confirmRestrictedTransfer harus berupa boolean.';
        } else {
          confirmRestrictedTransfer = body['confirmRestrictedTransfer'];
        }
      }

      const nowIso = new Date().toISOString();
      const at = parseOptionalTimestamp(body['at'], fieldErrors, 'at', nowIso);
      const reversalId = parseOptionalUuid(body['reversalId'], fieldErrors, 'reversalId');

      const rawReplacement = body['replacement'];
      if (
        typeof rawReplacement !== 'object' ||
        rawReplacement === null ||
        Array.isArray(rawReplacement)
      ) {
        fieldErrors['replacement'] = 'Data transaksi pengganti wajib berupa objek.';
      }

      if (
        Object.keys(fieldErrors).length > 0 ||
        typeof commandId !== 'string' ||
        !isSafeNonNegativeInt(expectedRevision) ||
        typeof reason !== 'string' ||
        at === null ||
        reversalId === null ||
        typeof rawReplacement !== 'object' ||
        rawReplacement === null ||
        Array.isArray(rawReplacement)
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data koreksi transaksi tidak valid.', {
          fieldErrors,
        });
      }

      const replacementObj = rawReplacement as Record<string, unknown>;
      const repKind = replacementObj['kind'];
      if (repKind !== 'income' && repKind !== 'expense' && repKind !== 'transfer') {
        fieldErrors['replacement.kind'] =
          'Jenis transaksi pengganti harus income, expense, atau transfer.';
      }

      const repId = parseOptionalUuid(replacementObj['id'], fieldErrors, 'replacement.id');
      const repCommandId = parseOptionalUuid(
        replacementObj['commandId'],
        fieldErrors,
        'replacement.commandId',
      );
      const repCreatedAt = parseOptionalTimestamp(
        replacementObj['createdAt'],
        fieldErrors,
        'replacement.createdAt',
        at,
      );

      if (
        Object.keys(fieldErrors).length > 0 ||
        (repKind !== 'income' && repKind !== 'expense' && repKind !== 'transfer') ||
        repId === null ||
        repCommandId === null ||
        repCreatedAt === null
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data transaksi pengganti tidak valid.', {
          fieldErrors,
        });
      }

      const parsedReplacement = parseCashOrTransferBody(
        replacementObj,
        repKind,
        repId,
        repCommandId,
        repCreatedAt,
        fieldErrors,
        'replacement.',
      );
      if (parsedReplacement === null) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data transaksi pengganti tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const entryId = c.req.param('entryId');
      const envelope = await loadMasjidDataset(c.env.DB, masjidId);
      if (envelope === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }

      const idempotent = lookupCorrectionIdempotency(
        envelope,
        commandId,
        entryId,
        reason,
        parsedReplacement.intent,
      );
      if (idempotent.status === 'match') {
        return okJson(c, idempotent.data, 200);
      }
      if (idempotent.status === 'conflict') {
        return duplicateCommandResponse(c);
      }

      if (expectedRevision !== envelope.masjid.ledgerRevision) {
        return staleRevisionResponse(c, envelope.masjid.ledgerRevision);
      }

      if (!envelope.dataset.entries.some((entry) => entry.id === entryId)) {
        return errorJson(c, 404, 'NOT_FOUND', 'Transaksi yang dikoreksi tidak ditemukan.');
      }

      const correctInput: CorrectInput = {
        commandId,
        targetId: entryId,
        reason,
        reversalId,
        replacement: parsedReplacement.postInput,
        at,
      };

      const domainResult = correctEntry(envelope.dataset, correctInput);
      if (!domainResult.ok) {
        return domainErrorResponse(c, domainResult.error);
      }

      const newReversal = domainResult.value.entries.at(-2);
      const newReplacement = domainResult.value.entries.at(-1);
      const newAudit = domainResult.value.auditEvents.at(-1);
      if (newReversal === undefined || newReplacement === undefined || newAudit === undefined) {
        return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyusun koreksi transaksi.');
      }

      if (
        newReplacement.kind === 'transfer' &&
        requiresRestrictedTransferConfirmation(
          envelope,
          newReplacement.postings,
          confirmRestrictedTransfer,
        )
      ) {
        return restrictedFundResponse(c);
      }

      const reversalDto: EntryDto = {
        ...newReversal,
        donorName: '',
        createdByUserId: actorUserId,
      };
      const replacementDto: EntryDto = {
        ...newReplacement,
        donorName: parsedReplacement.donorName,
        createdByUserId: actorUserId,
      };

      const committed = await commitEntriesAtomic(c.env.DB, {
        masjidId,
        actorUserId,
        expectedRevision,
        auditId: newAudit.id,
        action: 'correct',
        reason: newAudit.reason,
        commandId: newAudit.commandId,
        createdAt: newAudit.at,
        entries: [reversalDto, replacementDto],
      });

      if (!committed.ok) {
        const fresh = await loadMasjidDataset(c.env.DB, masjidId);
        if (fresh === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
        }
        const recheck = lookupCorrectionIdempotency(
          fresh,
          commandId,
          entryId,
          reason,
          parsedReplacement.intent,
        );
        if (recheck.status === 'match') {
          return okJson(c, recheck.data, 200);
        }
        if (recheck.status === 'conflict') {
          return duplicateCommandResponse(c);
        }
        return staleRevisionResponse(c, fresh.masjid.ledgerRevision);
      }

      return okJson(
        c,
        {
          reversal: reversalDto,
          replacement: replacementDto,
          revision: committed.revision,
        },
        201,
      );
    },
  );

  routes.post(
    '/:id/openings/:openingId/adjust',
    requireUser,
    requireMasjidRole('ledger:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const commandId = body['commandId'];
      if (typeof commandId !== 'string' || !isUuidV4(commandId)) {
        fieldErrors['commandId'] = 'commandId wajib berformat UUID v4.';
      }

      const expectedRevision = body['expectedRevision'];
      if (!isSafeNonNegativeInt(expectedRevision)) {
        fieldErrors['expectedRevision'] = 'expectedRevision wajib bilangan bulat minimal 0.';
      }

      const correctOpeningAmount = body['correctOpeningAmount'];
      if (typeof correctOpeningAmount !== 'number' || !Number.isSafeInteger(correctOpeningAmount)) {
        fieldErrors['correctOpeningAmount'] =
          'Nilai saldo awal yang benar harus bilangan bulat rupiah.';
      }

      const reason = body['reason'];
      if (typeof reason !== 'string') {
        fieldErrors['reason'] = 'Alasan koreksi saldo awal wajib berupa teks.';
      }

      const nowIso = new Date().toISOString();
      const adjustmentId = parseOptionalUuid(body['id'], fieldErrors, 'id');
      const at = parseOptionalTimestamp(body['at'], fieldErrors, 'at', nowIso);

      if (
        Object.keys(fieldErrors).length > 0 ||
        typeof commandId !== 'string' ||
        !isSafeNonNegativeInt(expectedRevision) ||
        typeof correctOpeningAmount !== 'number' ||
        !Number.isSafeInteger(correctOpeningAmount) ||
        typeof reason !== 'string' ||
        adjustmentId === null ||
        at === null
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data koreksi saldo awal tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const openingId = c.req.param('openingId');
      const envelope = await loadMasjidDataset(c.env.DB, masjidId);
      if (envelope === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }

      const idempotent = lookupAdjustmentIdempotency(
        envelope,
        commandId,
        openingId,
        correctOpeningAmount,
        reason,
      );
      if (idempotent.status === 'match') {
        return okJson(c, idempotent.data, 200);
      }
      if (idempotent.status === 'conflict') {
        return duplicateCommandResponse(c);
      }

      if (expectedRevision !== envelope.masjid.ledgerRevision) {
        return staleRevisionResponse(c, envelope.masjid.ledgerRevision);
      }

      if (!envelope.dataset.entries.some((entry) => entry.id === openingId)) {
        return errorJson(c, 404, 'NOT_FOUND', 'Saldo awal tidak ditemukan.');
      }

      const domainResult = adjustOpening(envelope.dataset, {
        id: adjustmentId,
        commandId,
        openingId,
        correctOpeningAmount,
        reason,
        at,
      });
      if (!domainResult.ok) {
        return domainErrorResponse(c, domainResult.error);
      }

      const newAdjustment = domainResult.value.entries.at(-1);
      const newAudit = domainResult.value.auditEvents.at(-1);
      if (newAdjustment === undefined || newAudit === undefined) {
        return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyusun koreksi saldo awal.');
      }

      const adjustmentDto: EntryDto = {
        ...newAdjustment,
        donorName: '',
        createdByUserId: actorUserId,
      };

      const committed = await commitEntriesAtomic(c.env.DB, {
        masjidId,
        actorUserId,
        expectedRevision,
        auditId: newAudit.id,
        action: 'adjust_opening',
        reason: newAudit.reason,
        commandId: newAudit.commandId,
        createdAt: newAudit.at,
        entries: [adjustmentDto],
      });

      if (!committed.ok) {
        const fresh = await loadMasjidDataset(c.env.DB, masjidId);
        if (fresh === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
        }
        const recheck = lookupAdjustmentIdempotency(
          fresh,
          commandId,
          openingId,
          correctOpeningAmount,
          reason,
        );
        if (recheck.status === 'match') {
          return okJson(c, recheck.data, 200);
        }
        if (recheck.status === 'conflict') {
          return duplicateCommandResponse(c);
        }
        return staleRevisionResponse(c, fresh.masjid.ledgerRevision);
      }

      return okJson(c, { entry: adjustmentDto, revision: committed.revision }, 201);
    },
  );

  routes.post('/:id/masters', requireUser, requireMasjidRole('masters:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const rawType = body['type'];
    if (!isMasterCollection(rawType)) {
      fieldErrors['type'] = 'Jenis master harus funds, accounts, atau categories.';
    }

    const nameRaw = body['name'];
    if (typeof nameRaw !== 'string') {
      fieldErrors['name'] = 'Nama master wajib berupa teks.';
    }

    const commandId = parseOptionalUuid(body['commandId'], fieldErrors, 'commandId');
    const masterId = parseOptionalUuid(body['id'], fieldErrors, 'id');
    const nowIso = new Date().toISOString();
    const at = parseOptionalTimestamp(body['at'], fieldErrors, 'at', nowIso);

    let expectedRevisionInput: number | undefined;
    if (body['expectedRevision'] !== undefined) {
      if (!isSafeNonNegativeInt(body['expectedRevision'])) {
        fieldErrors['expectedRevision'] = 'expectedRevision wajib bilangan bulat minimal 0.';
      } else {
        expectedRevisionInput = body['expectedRevision'];
      }
    }

    let isRestricted = false;
    if (body['isRestricted'] !== undefined) {
      if (typeof body['isRestricted'] !== 'boolean') {
        fieldErrors['isRestricted'] = 'isRestricted harus berupa boolean.';
      } else {
        isRestricted = body['isRestricted'];
      }
    }

    let sortOrderInput: number | undefined;
    if (body['sortOrder'] !== undefined) {
      if (!isSafeNonNegativeInt(body['sortOrder'])) {
        fieldErrors['sortOrder'] = 'sortOrder wajib bilangan bulat minimal 0.';
      } else {
        sortOrderInput = body['sortOrder'];
      }
    }

    let categoryKind: 'income' | 'expense' | undefined;
    let icon = 'tag';
    let color = 'emerald';
    if (rawType === 'categories') {
      if (body['kind'] !== 'income' && body['kind'] !== 'expense') {
        fieldErrors['kind'] = 'Jenis kategori harus income atau expense.';
      } else {
        categoryKind = body['kind'];
      }
      if (body['icon'] !== undefined) {
        if (typeof body['icon'] !== 'string' || !SAFE_ICON_PATTERN.test(body['icon'])) {
          fieldErrors['icon'] = 'Nama ikon tidak valid.';
        } else {
          icon = body['icon'];
        }
      }
      if (body['color'] !== undefined) {
        if (typeof body['color'] !== 'string' || !SAFE_COLOR_PATTERN.test(body['color'])) {
          fieldErrors['color'] = 'Token warna tidak valid.';
        } else {
          color = body['color'];
        }
      }
    }

    if (
      Object.keys(fieldErrors).length > 0 ||
      !isMasterCollection(rawType) ||
      typeof nameRaw !== 'string' ||
      commandId === null ||
      masterId === null ||
      at === null
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data master kas tidak valid.', { fieldErrors });
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const envelope = await loadMasjidDataset(c.env.DB, masjidId);
    if (envelope === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
    }

    const trimmedName = nameRaw.trim();

    const checkMasterAddIdempotency = (
      env: MasjidDatasetEnvelope,
    ): IdempotentLookup<{ type: MasterCollection; item: FundDto | AccountDto | CategoryDto; revision: number }> => {
      const existingAudit = env.auditEvents.find((event) => event.commandId === commandId);
      if (existingAudit === undefined) {
        return env.entries.some((entry) => entry.commandId === commandId)
          ? { status: 'conflict' }
          : { status: 'new' };
      }
      if (existingAudit.action !== 'add_master' || existingAudit.entityIds.length !== 1) {
        return { status: 'conflict' };
      }
      const existingId = existingAudit.entityIds[0];
      if (existingId === undefined || existingAudit.reason !== `${rawType}:${existingId}`) {
        return { status: 'conflict' };
      }
      const existingItem = findMasterDto(env, rawType, existingId);
      if (existingItem?.name !== trimmedName) {
        return { status: 'conflict' };
      }
      if (rawType === 'funds' && (existingItem as FundDto).isRestricted !== isRestricted) {
        return { status: 'conflict' };
      }
      if (rawType === 'categories') {
        const cat = existingItem as CategoryDto;
        if (cat.kind !== categoryKind || cat.icon !== icon || cat.color !== color) {
          return { status: 'conflict' };
        }
      }
      return {
        status: 'match',
        data: {
          type: rawType,
          item: existingItem,
          revision: existingAudit.revisionAfter ?? env.masjid.ledgerRevision,
        },
      };
    };

    const idempotent = checkMasterAddIdempotency(envelope);
    if (idempotent.status === 'match') {
      return okJson(c, idempotent.data, 200);
    }
    if (idempotent.status === 'conflict') {
      return duplicateCommandResponse(c);
    }

    const expectedRevision = expectedRevisionInput ?? envelope.masjid.ledgerRevision;
    if (expectedRevision !== envelope.masjid.ledgerRevision) {
      return staleRevisionResponse(c, envelope.masjid.ledgerRevision);
    }

    const addInput: AddMasterInput =
      rawType === 'categories'
        ? {
            collection: 'categories',
            id: masterId,
            name: trimmedName,
            kind: categoryKind ?? 'income',
            commandId,
            at,
          }
        : {
            collection: rawType,
            id: masterId,
            name: trimmedName,
            commandId,
            at,
          };

    const domainResult = addMaster(envelope.dataset, addInput);
    if (!domainResult.ok) {
      return domainErrorResponse(c, domainResult.error);
    }

    const newAudit = domainResult.value.auditEvents.at(-1);
    if (newAudit === undefined) {
      return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyusun penambahan master.');
    }

    const sortOrder = sortOrderInput ?? nextSortOrder(envelope, rawType);
    let committed;
    let createdItem: FundDto | AccountDto | CategoryDto;

    if (rawType === 'funds') {
      const fund: FundDto = {
        id: masterId,
        name: trimmedName,
        isRestricted,
        archived: false,
        sortOrder,
      };
      createdItem = fund;
      committed = await commitAddMasterAtomic(c.env.DB, {
        masjidId,
        actorUserId,
        expectedRevision,
        auditId: newAudit.id,
        commandId,
        createdAt: at,
        collection: 'funds',
        item: fund,
      });
    } else if (rawType === 'accounts') {
      const account: AccountDto = {
        id: masterId,
        name: trimmedName,
        archived: false,
        sortOrder,
      };
      createdItem = account;
      committed = await commitAddMasterAtomic(c.env.DB, {
        masjidId,
        actorUserId,
        expectedRevision,
        auditId: newAudit.id,
        commandId,
        createdAt: at,
        collection: 'accounts',
        item: account,
      });
    } else {
      const category: CategoryDto = {
        id: masterId,
        name: trimmedName,
        kind: categoryKind ?? 'income',
        icon,
        color,
        archived: false,
        sortOrder,
      };
      createdItem = category;
      committed = await commitAddMasterAtomic(c.env.DB, {
        masjidId,
        actorUserId,
        expectedRevision,
        auditId: newAudit.id,
        commandId,
        createdAt: at,
        collection: 'categories',
        item: category,
      });
    }

    if (!committed.ok) {
      const fresh = await loadMasjidDataset(c.env.DB, masjidId);
      if (fresh === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }
      const recheck = checkMasterAddIdempotency(fresh);
      if (recheck.status === 'match') {
        return okJson(c, recheck.data, 200);
      }
      if (recheck.status === 'conflict') {
        return duplicateCommandResponse(c);
      }
      return staleRevisionResponse(c, fresh.masjid.ledgerRevision);
    }

    return okJson(c, { type: rawType, item: createdItem, revision: committed.revision }, 201);
  });

  routes.patch(
    '/:id/masters/:type/:itemId',
    requireUser,
    requireMasjidRole('masters:write'),
    async (c) => {
      const rawType = c.req.param('type');
      if (!isMasterCollection(rawType)) {
        return errorJson(
          c,
          400,
          'VALIDATION_ERROR',
          'Jenis master harus funds, accounts, atau categories.',
        );
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const commandId = parseOptionalUuid(body['commandId'], fieldErrors, 'commandId');
      const nowIso = new Date().toISOString();
      const at = parseOptionalTimestamp(body['at'], fieldErrors, 'at', nowIso);

      let expectedRevisionInput: number | undefined;
      if (body['expectedRevision'] !== undefined) {
        if (!isSafeNonNegativeInt(body['expectedRevision'])) {
          fieldErrors['expectedRevision'] = 'expectedRevision wajib bilangan bulat minimal 0.';
        } else {
          expectedRevisionInput = body['expectedRevision'];
        }
      }

      let namePatch: string | undefined;
      if (body['name'] !== undefined) {
        if (typeof body['name'] !== 'string') {
          fieldErrors['name'] = 'Nama master wajib berupa teks.';
        } else {
          const trimmed = body['name'].trim();
          const len = textLength(trimmed);
          if (len < 1 || len > NAME_MAX) {
            fieldErrors['name'] = `Nama wajib 1 sampai ${String(NAME_MAX)} karakter.`;
          } else {
            namePatch = trimmed;
          }
        }
      }

      let archivedPatch: boolean | undefined;
      if (body['archived'] !== undefined) {
        if (typeof body['archived'] !== 'boolean') {
          fieldErrors['archived'] = 'Status arsip harus berupa boolean.';
        } else {
          archivedPatch = body['archived'];
        }
      }

      let sortOrderPatch: number | undefined;
      if (body['sortOrder'] !== undefined) {
        if (!isSafeNonNegativeInt(body['sortOrder'])) {
          fieldErrors['sortOrder'] = 'sortOrder wajib bilangan bulat minimal 0.';
        } else {
          sortOrderPatch = body['sortOrder'];
        }
      }

      let isRestrictedPatch: boolean | undefined;
      if (body['isRestricted'] !== undefined) {
        if (rawType !== 'funds') {
          fieldErrors['isRestricted'] = 'Penanda Dana Terikat hanya berlaku untuk dana.';
        } else if (typeof body['isRestricted'] !== 'boolean') {
          fieldErrors['isRestricted'] = 'isRestricted harus berupa boolean.';
        } else {
          isRestrictedPatch = body['isRestricted'];
        }
      }

      let iconPatch: string | undefined;
      if (body['icon'] !== undefined) {
        if (rawType !== 'categories') {
          fieldErrors['icon'] = 'Ikon hanya berlaku untuk kategori.';
        } else if (typeof body['icon'] !== 'string' || !SAFE_ICON_PATTERN.test(body['icon'])) {
          fieldErrors['icon'] = 'Nama ikon tidak valid.';
        } else {
          iconPatch = body['icon'];
        }
      }

      let colorPatch: string | undefined;
      if (body['color'] !== undefined) {
        if (rawType !== 'categories') {
          fieldErrors['color'] = 'Warna hanya berlaku untuk kategori.';
        } else if (typeof body['color'] !== 'string' || !SAFE_COLOR_PATTERN.test(body['color'])) {
          fieldErrors['color'] = 'Token warna tidak valid.';
        } else {
          colorPatch = body['color'];
        }
      }

      if (body['kind'] !== undefined) {
        fieldErrors['kind'] = 'Jenis kategori tidak dapat diubah setelah dibuat.';
      }

      if (Object.keys(fieldErrors).length > 0 || commandId === null || at === null) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan master kas tidak valid.', {
          fieldErrors,
        });
      }

      const hasChange =
        namePatch !== undefined ||
        archivedPatch !== undefined ||
        sortOrderPatch !== undefined ||
        isRestrictedPatch !== undefined ||
        iconPatch !== undefined ||
        colorPatch !== undefined;
      if (!hasChange) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const itemId = c.req.param('itemId');
      const envelope = await loadMasjidDataset(c.env.DB, masjidId);
      if (envelope === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }

      const checkMasterPatchIdempotency = (
        env: MasjidDatasetEnvelope,
      ): IdempotentLookup<{ type: MasterCollection; item: FundDto | AccountDto | CategoryDto; revision: number }> => {
        const existingAudit = env.auditEvents.find((event) => event.commandId === commandId);
        if (existingAudit === undefined) {
          return env.entries.some((entry) => entry.commandId === commandId)
            ? { status: 'conflict' }
            : { status: 'new' };
        }
        if (
          (existingAudit.action !== 'archive_master' && existingAudit.action !== 'update_master') ||
          existingAudit.reason !== `${rawType}:${itemId}`
        ) {
          return { status: 'conflict' };
        }
        const current = findMasterDto(env, rawType, itemId);
        if (current === undefined) return { status: 'conflict' };
        if (namePatch !== undefined && current.name !== namePatch) return { status: 'conflict' };
        if (archivedPatch !== undefined && current.archived !== archivedPatch) {
          return { status: 'conflict' };
        }
        if (sortOrderPatch !== undefined && current.sortOrder !== sortOrderPatch) {
          return { status: 'conflict' };
        }
        if (
          rawType === 'funds' &&
          isRestrictedPatch !== undefined &&
          (current as FundDto).isRestricted !== isRestrictedPatch
        ) {
          return { status: 'conflict' };
        }
        if (rawType === 'categories') {
          const cat = current as CategoryDto;
          if (iconPatch !== undefined && cat.icon !== iconPatch) return { status: 'conflict' };
          if (colorPatch !== undefined && cat.color !== colorPatch) return { status: 'conflict' };
        }
        return {
          status: 'match',
          data: {
            type: rawType,
            item: current,
            revision: existingAudit.revisionAfter ?? env.masjid.ledgerRevision,
          },
        };
      };

      const idempotent = checkMasterPatchIdempotency(envelope);
      if (idempotent.status === 'match') {
        return okJson(c, idempotent.data, 200);
      }
      if (idempotent.status === 'conflict') {
        return duplicateCommandResponse(c);
      }

      const expectedRevision = expectedRevisionInput ?? envelope.masjid.ledgerRevision;
      if (expectedRevision !== envelope.masjid.ledgerRevision) {
        return staleRevisionResponse(c, envelope.masjid.ledgerRevision);
      }

      const existing = findMasterDto(envelope, rawType, itemId);
      if (existing === undefined) {
        return errorJson(c, 404, 'NOT_FOUND', 'Data master tidak ditemukan.');
      }

      // Check duplicate name among siblings in the same collection
      if (namePatch !== undefined) {
        const siblings = envelope.dataset[rawType];
        const duplicate = siblings.some(
          (sibling) =>
            sibling.id !== itemId && normalizedName(sibling.name) === normalizedName(namePatch),
        );
        if (duplicate) {
          return errorJson(c, 400, 'VALIDATION_ERROR', 'Master dengan nama ini sudah ada.', {
            fieldErrors: { name: 'Nama sudah dipakai.' },
          });
        }
      }

      const auditId = newId();
      const isArchiving = archivedPatch === true && (!existing.archived || !namePatch && sortOrderPatch === undefined && isRestrictedPatch === undefined && iconPatch === undefined && colorPatch === undefined);

      // Run pure domain validation BEFORE writing to D1
      let workingDataset: Dataset = envelope.dataset;
      if (isArchiving) {
        const archiveRes = archiveMaster(workingDataset, {
          collection: rawType,
          masterId: itemId,
          id: auditId,
          commandId,
          at,
        });
        if (!archiveRes.ok) {
          return domainErrorResponse(c, archiveRes.error);
        }
        workingDataset = archiveRes.value;
      }

      // Apply any rename or unarchive to candidate dataset and verify with validateDataset
      if (namePatch !== undefined || archivedPatch === false) {
        const nextName = namePatch ?? existing.name;
        const nextArchived = archivedPatch ?? existing.archived;
        const candidate: Dataset =
          rawType === 'categories'
            ? {
                ...workingDataset,
                categories: workingDataset.categories.map((cat) =>
                  cat.id === itemId ? { ...cat, name: nextName, archived: nextArchived } : cat,
                ),
              }
            : rawType === 'funds'
              ? {
                  ...workingDataset,
                  funds: workingDataset.funds.map((fund) =>
                    fund.id === itemId ? { ...fund, name: nextName, archived: nextArchived } : fund,
                  ),
                }
              : {
                  ...workingDataset,
                  accounts: workingDataset.accounts.map((acc) =>
                    acc.id === itemId ? { ...acc, name: nextName, archived: nextArchived } : acc,
                  ),
                };
        const validated = validateDataset(candidate);
        if (!validated.ok) {
          return domainErrorResponse(c, validated.error);
        }
      }

      let updatedItem: FundDto | AccountDto | CategoryDto;
      let committed;
      const updateBase = {
        masjidId,
        actorUserId,
        expectedRevision,
        auditId,
        action: isArchiving ? ('archive_master' as const) : ('update_master' as const),
        commandId,
        createdAt: at,
      };
      if (rawType === 'funds') {
        const current = existing as FundDto;
        const fund: FundDto = {
          id: current.id,
          name: namePatch ?? current.name,
          isRestricted: isRestrictedPatch ?? current.isRestricted,
          archived: archivedPatch ?? current.archived,
          sortOrder: sortOrderPatch ?? current.sortOrder,
        };
        updatedItem = fund;
        committed = await commitUpdateMasterAtomic(c.env.DB, {
          ...updateBase,
          collection: 'funds',
          item: fund,
        });
      } else if (rawType === 'accounts') {
        const account: AccountDto = {
          id: existing.id,
          name: namePatch ?? existing.name,
          archived: archivedPatch ?? existing.archived,
          sortOrder: sortOrderPatch ?? existing.sortOrder,
        };
        updatedItem = account;
        committed = await commitUpdateMasterAtomic(c.env.DB, {
          ...updateBase,
          collection: 'accounts',
          item: account,
        });
      } else {
        const current = existing as CategoryDto;
        const category: CategoryDto = {
          id: current.id,
          name: namePatch ?? current.name,
          kind: current.kind,
          icon: iconPatch ?? current.icon,
          color: colorPatch ?? current.color,
          archived: archivedPatch ?? current.archived,
          sortOrder: sortOrderPatch ?? current.sortOrder,
        };
        updatedItem = category;
        committed = await commitUpdateMasterAtomic(c.env.DB, {
          ...updateBase,
          collection: 'categories',
          item: category,
        });
      }

      if (!committed.ok) {
        const fresh = await loadMasjidDataset(c.env.DB, masjidId);
        if (fresh === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
        }
        const recheck = checkMasterPatchIdempotency(fresh);
        if (recheck.status === 'match') {
          return okJson(c, recheck.data, 200);
        }
        if (recheck.status === 'conflict') {
          return duplicateCommandResponse(c);
        }
        return staleRevisionResponse(c, fresh.masjid.ledgerRevision);
      }

      return okJson(c, { type: rawType, item: updatedItem, revision: committed.revision }, 200);
    },
  );

  return routes;
}
