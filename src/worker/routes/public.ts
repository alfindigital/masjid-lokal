import { sha256Hex } from '../auth/crypto';
import { Hono } from 'hono';
import type { LocalDate, TimeZone } from '../../domain/model';
import { balanceThrough, countedPostings, summarize } from '../../domain/report';
import {
  proposeFridayRange,
  summarizeByCategory,
  type FridayWeekMode,
} from '../../domain/report-modes';
import type { SeasonalPeriodStatus } from '../../domain/seasonal';
import { computeTargetProgress } from '../../domain/targets';
import type {
  PublicAnnouncementDto,
  PublicCashSummaryDto,
  PublicFridayScheduleDto,
  PublicFundBalanceDto,
  PublicMasjidProfileDto,
  PublicQurbanAggregateDto,
  PublicRegularStudyDto,
  PublicSchedulesDto,
  PublicSeasonalAggregateDto,
  PublicSummaryDto,
  PublicTargetDto,
  PublicTvDto,
  PublicZakatAggregateDto,
  TargetStatus,
} from '../../shared/contracts';
import type { WorkerAppEnv } from '../auth/middleware';
import { loadMasjidDataset } from '../db/ledger-repo';
import { errorJson, okJson } from '../lib/response';
import { buildPublicReportLines, todayIn } from './reports';
import {
  defaultPublicTvSettingsDto,
  toPublicTvSettingsDto,
  TV_SETTINGS_COLUMNS,
  type TvSettingsRow,
} from './tv';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(['api', 'auth', 'gabung', 'masjid', 'admin', 'tv', 'm']);
const MAX_PUBLIC_RECENT_LINES = 20;

const PUBLIC_MASJID_COLUMNS = `id, slug, name, city, address, currency, time_zone, friday_week_mode, start_date,
  logo_data_url, qris_data_url, qris_label,
  public_enabled, public_show_cash, public_show_targets,
  public_show_schedules, public_show_seasonal, created_at`;

interface PublicMasjidRow {
  id: string;
  slug: string;
  name: string;
  city: string;
  address: string;
  currency: import('../../domain/money').Currency;
  time_zone: TimeZone;
  friday_week_mode: FridayWeekMode;
  start_date: LocalDate;
  logo_data_url: string | null;
  qris_data_url: string | null;
  qris_label: string;
  public_enabled: number;
  public_show_cash: number;
  public_show_targets: number;
  public_show_schedules: number;
  public_show_seasonal: number;
  created_at: string;
}

interface PublicFridayScheduleRow {
  id: string;
  friday_date: LocalDate;
  khatib: string;
  imam: string;
  muazin: string;
  bilal: string;
  topic: string;
}

interface PublicRegularStudyRow {
  id: string;
  title: string;
  day_of_week: number;
  start_time: string;
  speaker: string;
  location: string;
}

interface PublicAnnouncementRow {
  id: string;
  title: string;
  body: string;
  starts_at: LocalDate;
  ends_at: LocalDate | null;
}

interface PublicTargetRow {
  id: string;
  title: string;
  description: string;
  fund_id: string | null;
  category_id: string | null;
  target_amount: number;
  start_date: LocalDate;
  end_date: LocalDate | null;
  status: TargetStatus;
}

interface PublicSeasonalPeriodRow {
  id: string;
  title: string;
  year: number;
  status: SeasonalPeriodStatus;
}

interface ZakatReceiptAggRow {
  collected_money_amount: number;
  collected_rice_grams: number;
  receipt_count: number;
  total_souls: number;
}

interface ZakatMustahikAggRow {
  mustahik_count: number;
}

interface ZakatDistributionAggRow {
  distributed_money_amount: number;
  distributed_rice_grams: number;
  planned_money_amount: number;
  planned_rice_grams: number;
  distributed_count: number;
  planned_count: number;
}

interface QurbanAnimalAggRow {
  animal_count: number;
  cow_count: number;
  goat_sheep_count: number;
  total_shares_max: number;
}

interface QurbanParticipantAggRow {
  participant_count: number;
  total_paid_amount: number;
}

interface QurbanDistributionAggRow {
  total_packets: number;
}

function isValidPublicSlug(slug: string): boolean {
  return (
    slug.length >= 3 &&
    slug.length <= 64 &&
    SLUG_PATTERN.test(slug) &&
    !RESERVED_SLUGS.has(slug)
  );
}

function toPublicMasjidProfile(
  row: PublicMasjidRow,
  options: { stripQris?: boolean } = {},
): PublicMasjidProfileDto {
  const stripQris = options.stripQris === true;
  return {
    slug: row.slug,
    name: row.name,
    city: row.city,
    address: row.address,
    currency: row.currency,
    timeZone: row.time_zone,
    fridayWeekMode: row.friday_week_mode,
    logoDataUrl: row.logo_data_url,
    qrisDataUrl: stripQris ? null : row.qris_data_url,
    qrisLabel: stripQris ? '' : row.qris_label,
  };
}

async function loadPublicMasjidBySlug(
  db: D1Database,
  slug: string,
): Promise<PublicMasjidRow | null> {
  const row = await db
    .prepare(
      `SELECT ${PUBLIC_MASJID_COLUMNS}
       FROM masjids
       WHERE slug = ?`,
    )
    .bind(slug)
    .first<PublicMasjidRow>();
  if (row?.public_enabled !== 1) {
    return null;
  }
  return row;
}

async function loadPublicSchedulesData(
  db: D1Database,
  masjidId: string,
  today: LocalDate,
  options: {
    includeSchedules: boolean;
    includeAnnouncements: boolean;
    announcementChannel: 'public' | 'tv';
  },
): Promise<PublicSchedulesDto> {
  if (!options.includeSchedules && !options.includeAnnouncements) {
    return { fridaySchedules: [], regularStudies: [], announcements: [] };
  }

  const statements: D1PreparedStatement[] = [];
  let fridayIdx = -1;
  let studyIdx = -1;
  let annIdx = -1;

  if (options.includeSchedules) {
    fridayIdx = statements.length;
    statements.push(
      db
        .prepare(
          `SELECT id, friday_date, khatib, imam, muazin, bilal, topic
           FROM friday_schedules
           WHERE masjid_id = ? AND friday_date >= ?
           ORDER BY friday_date ASC
           LIMIT 4`,
        )
        .bind(masjidId, today),
    );
    studyIdx = statements.length;
    statements.push(
      db
        .prepare(
          `SELECT id, title, day_of_week, start_time, speaker, location
           FROM regular_studies
           WHERE masjid_id = ? AND is_active = 1
           ORDER BY day_of_week ASC, start_time ASC, title ASC
           LIMIT 50`,
        )
        .bind(masjidId),
    );
  }

  if (options.includeAnnouncements) {
    annIdx = statements.length;
    const announcementSql =
      options.announcementChannel === 'tv'
        ? `SELECT id, title, body, starts_at, ends_at
           FROM announcements
           WHERE masjid_id = ?
             AND show_on_tv = 1
             AND starts_at <= ?
             AND (ends_at IS NULL OR ends_at >= ?)
           ORDER BY starts_at DESC, created_at DESC
           LIMIT 20`
        : `SELECT id, title, body, starts_at, ends_at
           FROM announcements
           WHERE masjid_id = ?
             AND show_on_public = 1
             AND starts_at <= ?
             AND (ends_at IS NULL OR ends_at >= ?)
           ORDER BY starts_at DESC, created_at DESC
           LIMIT 20`;
    statements.push(db.prepare(announcementSql).bind(masjidId, today, today));
  }

  const results = await db.batch(statements);
  const fridayRows =
    fridayIdx >= 0 ? ((results[fridayIdx]?.results ?? []) as PublicFridayScheduleRow[]) : [];
  const studyRows =
    studyIdx >= 0 ? ((results[studyIdx]?.results ?? []) as PublicRegularStudyRow[]) : [];
  const announcementRows =
    annIdx >= 0 ? ((results[annIdx]?.results ?? []) as PublicAnnouncementRow[]) : [];

  const fridaySchedules: PublicFridayScheduleDto[] = fridayRows.map((row) => ({
    id: row.id,
    fridayDate: row.friday_date,
    khatib: row.khatib,
    imam: row.imam,
    muazin: row.muazin,
    bilal: row.bilal,
    topic: row.topic,
  }));

  const regularStudies: PublicRegularStudyDto[] = studyRows.map((row) => ({
    id: row.id,
    title: row.title,
    dayOfWeek: row.day_of_week,
    startTime: row.start_time,
    speaker: row.speaker,
    location: row.location,
  }));

  const announcements: PublicAnnouncementDto[] = announcementRows.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));

  return { fridaySchedules, regularStudies, announcements };
}

/**
 * Loads zero-PII seasonal Zakat & Kurban aggregates purely via SQL SUM/COUNT.
 * Intentionally never selects muzaki_name, zakat_mustahiks.name/area/priority_note,
 * participant_name, on_behalf_of, recipient_group, or notes.
 */
export async function loadPublicSeasonalAggregate(
  db: D1Database,
  masjidId: string,
): Promise<PublicSeasonalAggregateDto> {
  const periodResults = await db.batch([
    db
      .prepare(
        `SELECT id, title, year, status
         FROM zakat_periods
         WHERE masjid_id = ?
         ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, year DESC, created_at DESC, rowid DESC
         LIMIT 1`,
      )
      .bind(masjidId),
    db
      .prepare(
        `SELECT id, title, year, status
         FROM qurban_periods
         WHERE masjid_id = ?
         ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, year DESC, created_at DESC, rowid DESC
         LIMIT 1`,
      )
      .bind(masjidId),
  ]);

  const zakatPeriod =
    (periodResults[0]?.results[0] as PublicSeasonalPeriodRow | undefined) ?? null;
  const qurbanPeriod =
    (periodResults[1]?.results[0] as PublicSeasonalPeriodRow | undefined) ?? null;

  if (zakatPeriod === null && qurbanPeriod === null) {
    return { zakat: null, qurban: null };
  }

  const aggStatements: D1PreparedStatement[] = [];
  let zakatBaseIdx = -1;
  let qurbanBaseIdx = -1;

  if (zakatPeriod !== null) {
    zakatBaseIdx = aggStatements.length;
    aggStatements.push(
      db
        .prepare(
          `SELECT
             COALESCE(SUM(money_amount), 0) AS collected_money_amount,
             COALESCE(SUM(rice_grams), 0) AS collected_rice_grams,
             COUNT(*) AS receipt_count,
             COALESCE(SUM(soul_count), 0) AS total_souls
           FROM zakat_receipts
           WHERE masjid_id = ? AND period_id = ?`,
        )
        .bind(masjidId, zakatPeriod.id),
      db
        .prepare(
          `SELECT COUNT(*) AS mustahik_count
           FROM zakat_mustahiks
           WHERE masjid_id = ? AND period_id = ?`,
        )
        .bind(masjidId, zakatPeriod.id),
      db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN status = 'distributed' THEN money_amount ELSE 0 END), 0) AS distributed_money_amount,
             COALESCE(SUM(CASE WHEN status = 'distributed' THEN rice_grams ELSE 0 END), 0) AS distributed_rice_grams,
             COALESCE(SUM(CASE WHEN status = 'planned' THEN money_amount ELSE 0 END), 0) AS planned_money_amount,
             COALESCE(SUM(CASE WHEN status = 'planned' THEN rice_grams ELSE 0 END), 0) AS planned_rice_grams,
             COALESCE(SUM(CASE WHEN status = 'distributed' THEN 1 ELSE 0 END), 0) AS distributed_count,
             COALESCE(SUM(CASE WHEN status = 'planned' THEN 1 ELSE 0 END), 0) AS planned_count
           FROM zakat_distributions
           WHERE masjid_id = ? AND period_id = ?`,
        )
        .bind(masjidId, zakatPeriod.id),
    );
  }

  if (qurbanPeriod !== null) {
    qurbanBaseIdx = aggStatements.length;
    aggStatements.push(
      db
        .prepare(
          `SELECT
             COUNT(*) AS animal_count,
             COALESCE(SUM(CASE WHEN species = 'cow' THEN 1 ELSE 0 END), 0) AS cow_count,
             COALESCE(SUM(CASE WHEN species IN ('goat', 'sheep') THEN 1 ELSE 0 END), 0) AS goat_sheep_count,
             COALESCE(SUM(max_shares), 0) AS total_shares_max
           FROM qurban_animals
           WHERE masjid_id = ? AND period_id = ?`,
        )
        .bind(masjidId, qurbanPeriod.id),
      db
        .prepare(
          `SELECT
             COUNT(*) AS participant_count,
             COALESCE(SUM(qp.paid_amount), 0) AS total_paid_amount
           FROM qurban_participants qp
           JOIN qurban_animals a ON a.id = qp.animal_id AND a.masjid_id = qp.masjid_id
           WHERE qp.masjid_id = ? AND a.period_id = ?`,
        )
        .bind(masjidId, qurbanPeriod.id),
      db
        .prepare(
          `SELECT COALESCE(SUM(packet_count), 0) AS total_packets
           FROM qurban_distributions
           WHERE masjid_id = ? AND period_id = ?`,
        )
        .bind(masjidId, qurbanPeriod.id),
    );
  }

  const aggResults = await db.batch(aggStatements);

  let zakat: PublicZakatAggregateDto | null = null;
  if (zakatPeriod !== null && zakatBaseIdx >= 0) {
    const rec = (aggResults[zakatBaseIdx]?.results[0] as ZakatReceiptAggRow | undefined) ?? {
      collected_money_amount: 0,
      collected_rice_grams: 0,
      receipt_count: 0,
      total_souls: 0,
    };
    const mus = (aggResults[zakatBaseIdx + 1]?.results[0] as ZakatMustahikAggRow | undefined) ?? {
      mustahik_count: 0,
    };
    const dist = (aggResults[zakatBaseIdx + 2]?.results[0] as
      | ZakatDistributionAggRow
      | undefined) ?? {
      distributed_money_amount: 0,
      distributed_rice_grams: 0,
      planned_money_amount: 0,
      planned_rice_grams: 0,
      distributed_count: 0,
      planned_count: 0,
    };

    zakat = {
      periodTitle: zakatPeriod.title,
      year: zakatPeriod.year,
      status: zakatPeriod.status,
      summary: {
        collectedMoneyAmount: rec.collected_money_amount,
        collectedRiceGrams: rec.collected_rice_grams,
        distributedMoneyAmount: dist.distributed_money_amount,
        distributedRiceGrams: dist.distributed_rice_grams,
        plannedMoneyAmount: dist.planned_money_amount,
        plannedRiceGrams: dist.planned_rice_grams,
        remainingMoneyAmount: rec.collected_money_amount - dist.distributed_money_amount,
        remainingRiceGrams: rec.collected_rice_grams - dist.distributed_rice_grams,
        isMoneyOverDistributed: dist.distributed_money_amount > rec.collected_money_amount,
        isRiceOverDistributed: dist.distributed_rice_grams > rec.collected_rice_grams,
        receiptCount: rec.receipt_count,
        totalSouls: rec.total_souls,
        mustahikCount: mus.mustahik_count,
        distributedCount: dist.distributed_count,
        plannedCount: dist.planned_count,
      },
    };
  }

  let qurban: PublicQurbanAggregateDto | null = null;
  if (qurbanPeriod !== null && qurbanBaseIdx >= 0) {
    const ani = (aggResults[qurbanBaseIdx]?.results[0] as QurbanAnimalAggRow | undefined) ?? {
      animal_count: 0,
      cow_count: 0,
      goat_sheep_count: 0,
      total_shares_max: 0,
    };
    const part = (aggResults[qurbanBaseIdx + 1]?.results[0] as
      | QurbanParticipantAggRow
      | undefined) ?? {
      participant_count: 0,
      total_paid_amount: 0,
    };
    const dist = (aggResults[qurbanBaseIdx + 2]?.results[0] as
      | QurbanDistributionAggRow
      | undefined) ?? {
      total_packets: 0,
    };

    qurban = {
      periodTitle: qurbanPeriod.title,
      year: qurbanPeriod.year,
      status: qurbanPeriod.status,
      summary: {
        animalCount: ani.animal_count,
        cowCount: ani.cow_count,
        goatSheepCount: ani.goat_sheep_count,
        totalSharesMax: ani.total_shares_max,
        participantCount: part.participant_count,
        totalPaidAmount: part.total_paid_amount,
        totalPackets: dist.total_packets,
      },
    };
  }

  return { zakat, qurban };
}

type CashAndTargetsResult =
  | { ok: true; cash: PublicCashSummaryDto | null; targets: PublicTargetDto[] }
  | { ok: false; status: 404 | 500; code: 'NOT_FOUND' | 'INTERNAL_ERROR'; message: string };

async function loadPublicCashAndTargets(
  db: D1Database,
  masjidRow: PublicMasjidRow,
  today: LocalDate,
  now: Date,
  options: { showCash: boolean; showTargets: boolean },
): Promise<CashAndTargetsResult> {
  if (!options.showCash && !options.showTargets) {
    return { ok: true, cash: null, targets: [] };
  }

  const targetRows = options.showTargets
    ? (
        await db
          .prepare(
            `SELECT id, title, description, fund_id, category_id,
                    target_amount, start_date, end_date, status
             FROM fund_targets
             WHERE masjid_id = ? AND is_public = 1 AND status != 'archived'
             ORDER BY
               CASE status WHEN 'active' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END,
               created_at DESC,
               rowid DESC`,
          )
          .bind(masjidRow.id)
          .all<PublicTargetRow>()
      ).results
    : [];

  if (!options.showCash && targetRows.length === 0) {
    return { ok: true, cash: null, targets: [] };
  }

  const envelope = await loadMasjidDataset(db, masjidRow.id);
  if (envelope === null) {
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: 'Halaman publik masjid tidak ditemukan.',
    };
  }

  let cash: PublicCashSummaryDto | null = null;
  if (options.showCash) {
    const period = proposeFridayRange(
      today,
      masjidRow.start_date,
      masjidRow.friday_week_mode,
    ).period;

    const summaryResult = summarize(envelope.dataset, period);
    if (!summaryResult.ok) {
      return {
        ok: false,
        status: 500,
        code: 'INTERNAL_ERROR',
        message: summaryResult.error.message,
      };
    }

    const countedResult = countedPostings(envelope.dataset, period);
    if (!countedResult.ok) {
      return {
        ok: false,
        status: 500,
        code: 'INTERNAL_ERROR',
        message: countedResult.error.message,
      };
    }

    const breakdownResult = summarizeByCategory(envelope.dataset, period);
    if (!breakdownResult.ok) {
      return {
        ok: false,
        status: 500,
        code: 'INTERNAL_ERROR',
        message: breakdownResult.error.message,
      };
    }

    const fundBalances: PublicFundBalanceDto[] = envelope.funds
      .filter((fund) => !fund.archived)
      .map((fund) => ({
        fundId: fund.id,
        fundName: fund.name,
        balance: balanceThrough(envelope.dataset, period.to, { fundId: fund.id }),
      }));

    const recentLines = buildPublicReportLines(countedResult.value.counted, envelope)
      .slice(-MAX_PUBLIC_RECENT_LINES)
      .reverse();

    cash = {
      period,
      summary: summaryResult.value,
      fundBalances,
      categoryBreakdown: breakdownResult.value,
      recentLines,
      issuedAt: now.toISOString(),
    };
  }

  const targets: PublicTargetDto[] = targetRows.map((row) => {
    const progress = computeTargetProgress(
      {
        fundId: row.fund_id,
        categoryId: row.category_id,
        targetAmount: row.target_amount,
        startDate: row.start_date,
        endDate: row.end_date,
      },
      envelope.dataset,
    );
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      targetAmount: row.target_amount,
      collectedAmount: progress.collectedAmount,
      remainingAmount: progress.remainingAmount,
      percent: progress.percent,
      startDate: row.start_date,
      endDate: row.end_date,
      status: row.status,
    };
  });

  return { ok: true, cash, targets };
}

export function createPublicRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/:slug/summary', async (c) => {
    c.header('Cache-Control', 'no-store');

    const slug = c.req.param('slug');
    if (!isValidPublicSlug(slug)) {
      return errorJson(c, 404, 'NOT_FOUND', 'Halaman publik masjid tidak ditemukan.');
    }

    const masjidRow = await loadPublicMasjidBySlug(c.env.DB, slug);
    if (masjidRow === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Halaman publik masjid tidak ditemukan.');
    }
    if (masjidRow.currency !== 'IDR' && c.req.header('X-Money-Version') !== '2') {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Perbarui aplikasi untuk membaca mata uang ini.');
    }
    c.header('X-Currency', masjidRow.currency);
    c.header('X-Snapshot-Id', await sha256Hex('public-masjid:' + masjidRow.id));

    const masjid = toPublicMasjidProfile(masjidRow);
    const showCash = masjidRow.public_show_cash === 1;
    const showTargets = masjidRow.public_show_targets === 1;
    const showSchedules = masjidRow.public_show_schedules === 1;
    const showSeasonal = masjidRow.public_show_seasonal === 1;
    const now = new Date();
    const today = todayIn(masjidRow.time_zone, now);

    const [cashAndTargets, schedules, seasonal] = await Promise.all([
      loadPublicCashAndTargets(c.env.DB, masjidRow, today, now, { showCash, showTargets }),
      showSchedules
        ? loadPublicSchedulesData(c.env.DB, masjidRow.id, today, {
            includeSchedules: true,
            includeAnnouncements: true,
            announcementChannel: 'public',
          })
        : Promise.resolve(null),
      showSeasonal
        ? loadPublicSeasonalAggregate(c.env.DB, masjidRow.id)
        : Promise.resolve(null),
    ]);

    if (!cashAndTargets.ok) {
      return errorJson(
        c,
        cashAndTargets.status,
        cashAndTargets.code,
        cashAndTargets.message,
      );
    }

    const payload: PublicSummaryDto = {
      masjid,
      cash: cashAndTargets.cash,
      targets: cashAndTargets.targets,
      schedules,
      seasonal,
    };
    return okJson(c, payload, 200);
  });

  routes.get('/:slug/tv', async (c) => {
    c.header('Cache-Control', 'no-store');

    const slug = c.req.param('slug');
    if (!isValidPublicSlug(slug)) {
      return errorJson(c, 404, 'NOT_FOUND', 'Halaman publik masjid tidak ditemukan.');
    }

    const masjidRow = await loadPublicMasjidBySlug(c.env.DB, slug);
    if (masjidRow === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Halaman publik masjid tidak ditemukan.');
    }
    if (masjidRow.currency !== 'IDR' && c.req.header('X-Money-Version') !== '2') {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Perbarui aplikasi untuk membaca mata uang ini.');
    }
    c.header('X-Currency', masjidRow.currency);
    c.header('X-Snapshot-Id', await sha256Hex('public-masjid:' + masjidRow.id));

    const tvRow = await c.env.DB.prepare(
      `SELECT ${TV_SETTINGS_COLUMNS}
       FROM tv_settings
       WHERE masjid_id = ?`,
    )
      .bind(masjidRow.id)
      .first<TvSettingsRow>();

    const settings =
      tvRow === null
        ? defaultPublicTvSettingsDto(masjidRow.created_at)
        : toPublicTvSettingsDto(tvRow);

    const masjid = toPublicMasjidProfile(masjidRow, { stripQris: !settings.showQris });
    const showCash = masjidRow.public_show_cash === 1 && settings.showCash;
    const showTargets = masjidRow.public_show_targets === 1 && settings.showTargets;
    const showSchedules = masjidRow.public_show_schedules === 1 && settings.showSchedules;
    const showAnnouncements =
      masjidRow.public_show_schedules === 1 && settings.showAnnouncements;
    const showSeasonal = masjidRow.public_show_seasonal === 1;

    const now = new Date();
    const today = todayIn(masjidRow.time_zone, now);

    const [cashAndTargets, schedulesData, seasonal] = await Promise.all([
      loadPublicCashAndTargets(c.env.DB, masjidRow, today, now, { showCash, showTargets }),
      loadPublicSchedulesData(c.env.DB, masjidRow.id, today, {
        includeSchedules: showSchedules,
        includeAnnouncements: showAnnouncements,
        announcementChannel: 'tv',
      }),
      showSeasonal
        ? loadPublicSeasonalAggregate(c.env.DB, masjidRow.id)
        : Promise.resolve(null),
    ]);

    if (!cashAndTargets.ok) {
      return errorJson(
        c,
        cashAndTargets.status,
        cashAndTargets.code,
        cashAndTargets.message,
      );
    }

    const payload: PublicTvDto = {
      masjid,
      settings,
      cash: cashAndTargets.cash,
      targets: cashAndTargets.targets,
      fridaySchedules: schedulesData.fridaySchedules,
      regularStudies: schedulesData.regularStudies,
      announcements: schedulesData.announcements,
      seasonal,
      generatedAt: now.toISOString(),
    };
    return okJson(c, payload, 200);
  });

  return routes;
}
