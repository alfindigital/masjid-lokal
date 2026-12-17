import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { DomainError } from '../../domain/errors';
import type { LocalDate, Period, TimeZone } from '../../domain/model';
import { isLocalDate } from '../../domain/primitives';
import { countedPostings, summarize, type CountedPosting } from '../../domain/report';
import {
  proposeFridayRange,
  proposeMonthRange,
  summarizeByCategory,
} from '../../domain/report-modes';
import type {
  PublicReportLineDto,
  ReportMode,
  ReportResponseDto,
} from '../../shared/contracts';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import { loadMasjidDataset, type MasjidDatasetEnvelope } from '../db/ledger-repo';
import { errorJson, okJson } from '../lib/response';

function isReportMode(value: string): value is ReportMode {
  return value === 'friday' || value === 'category' || value === 'monthly';
}

export function todayIn(timeZone: TimeZone, now: Date = new Date()): LocalDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function buildPublicReportLines(
  counted: readonly CountedPosting[],
  envelope: Pick<MasjidDatasetEnvelope, 'funds' | 'accounts' | 'categories'>,
): PublicReportLineDto[] {
  const fundNames = new Map(envelope.funds.map((fund) => [fund.id, fund.name]));
  const accountNames = new Map(envelope.accounts.map((account) => [account.id, account.name]));
  const categoryNames = new Map(envelope.categories.map((cat) => [cat.id, cat.name]));

  // Build strictly allowlisted public lines: omit privateNote, reason, donorName, and createdByUserId.
  const lines: PublicReportLineDto[] = [];
  for (const { entry, posting, bucket } of counted) {
    if (bucket === 'openingBalance' || entry.kind === 'reversal') continue;
    lines.push({
      entryId: entry.id,
      date: entry.date,
      kind: entry.kind,
      fundId: posting.fundId,
      fundName: fundNames.get(posting.fundId) ?? '',
      accountId: posting.accountId,
      accountName: accountNames.get(posting.accountId) ?? '',
      categoryId: entry.categoryId,
      categoryName: entry.categoryId === null ? null : (categoryNames.get(entry.categoryId) ?? null),
      publicNote: entry.publicNote,
      amount: posting.amount,
    });
  }
  return lines;
}

function parseBoundedQueryInt(
  raw: string | undefined,
  min: number,
  max: number,
): number | null | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (!/^[0-9]+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return null;
  }
  return parsed;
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

export function createReportRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/:id/reports', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const fieldErrors: Record<string, string> = {};
    const modeRaw = c.req.query('mode')?.trim() ?? '';
    const mode: ReportMode = modeRaw.length === 0 ? 'friday' : isReportMode(modeRaw) ? modeRaw : 'friday';

    if (modeRaw.length > 0 && !isReportMode(modeRaw)) {
      fieldErrors['mode'] = 'Mode laporan harus friday, category, atau monthly.';
    }

    const fromRaw = c.req.query('from')?.trim() ?? '';
    const toRaw = c.req.query('to')?.trim() ?? '';
    const hasFrom = fromRaw.length > 0;
    const hasTo = toRaw.length > 0;

    if (hasFrom !== hasTo) {
      if (!hasFrom) {
        fieldErrors['from'] = 'Tanggal awal wajib diisi jika tanggal akhir ditentukan.';
      } else {
        fieldErrors['to'] = 'Tanggal akhir wajib diisi jika tanggal awal ditentukan.';
      }
    }
    if (hasFrom && !isLocalDate(fromRaw)) {
      fieldErrors['from'] = 'Tanggal awal tidak valid (format YYYY-MM-DD).';
    }
    if (hasTo && !isLocalDate(toRaw)) {
      fieldErrors['to'] = 'Tanggal akhir tidak valid (format YYYY-MM-DD).';
    }
    if (hasFrom && hasTo && isLocalDate(fromRaw) && isLocalDate(toRaw) && fromRaw > toRaw) {
      fieldErrors['to'] = 'Tanggal akhir harus sama atau setelah tanggal awal.';
    }

    const yearParsed = parseBoundedQueryInt(c.req.query('year'), 1, 9999);
    if (yearParsed === null) {
      fieldErrors['year'] = 'Tahun harus berupa bilangan bulat antara 1 hingga 9999.';
    }
    const monthParsed = parseBoundedQueryInt(c.req.query('month'), 1, 12);
    if (monthParsed === null) {
      fieldErrors['month'] = 'Bulan harus berupa bilangan bulat antara 1 hingga 12.';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Parameter laporan tidak valid.', {
        fieldErrors,
      });
    }

    const fundId = c.req.query('fundId')?.trim() ?? '';
    const accountId = c.req.query('accountId')?.trim() ?? '';

    const masjidId = c.get('masjidId');
    const envelope = await loadMasjidDataset(c.env.DB, masjidId);
    if (envelope === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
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

    const now = new Date();
    const today = todayIn(envelope.masjid.timeZone, now);
    let basePeriod: Period;

    if (hasFrom && hasTo) {
      basePeriod = { from: fromRaw, to: toRaw };
    } else if (mode === 'monthly') {
      const targetYear = yearParsed ?? Number(today.slice(0, 4));
      const targetMonth = monthParsed ?? Number(today.slice(5, 7));
      basePeriod = proposeMonthRange(targetYear, targetMonth, envelope.masjid.startDate);
    } else {
      // Both 'friday' and 'category' default to the masjid's proposed Friday report range
      basePeriod = proposeFridayRange(
        today,
        envelope.masjid.startDate,
        envelope.masjid.fridayWeekMode,
      ).period;
    }

    const period: Period = {
      ...basePeriod,
      ...(fundId.length > 0 ? { fundId } : {}),
      ...(accountId.length > 0 ? { accountId } : {}),
    };

    const summaryResult = summarize(envelope.dataset, period);
    if (!summaryResult.ok) {
      return domainErrorResponse(c, summaryResult.error);
    }

    const countedResult = countedPostings(envelope.dataset, period);
    if (!countedResult.ok) {
      return domainErrorResponse(c, countedResult.error);
    }

    const lines = buildPublicReportLines(countedResult.value.counted, envelope);

    let categoryBreakdown: ReportResponseDto['categoryBreakdown'];
    if (mode === 'category') {
      const breakdownResult = summarizeByCategory(envelope.dataset, period);
      if (!breakdownResult.ok) {
        return domainErrorResponse(c, breakdownResult.error);
      }
      categoryBreakdown = breakdownResult.value;
    }

    const response: ReportResponseDto = {
      mode,
      period,
      summary: summaryResult.value,
      lines,
      ...(categoryBreakdown !== undefined ? { categoryBreakdown } : {}),
      revision: envelope.masjid.ledgerRevision,
      issuedAt: now.toISOString(),
    };

    return okJson(c, response, 200);
  });

  return routes;
}
