import { Hono } from 'hono';
import type { LocalDate, TimeZone } from '../../domain/model';
import { balanceThrough, countedPostings, summarize } from '../../domain/report';
import {
  proposeFridayRange,
  summarizeByCategory,
  type FridayWeekMode,
} from '../../domain/report-modes';
import { computeTargetProgress } from '../../domain/targets';
import type {
  PublicAnnouncementDto,
  PublicCashSummaryDto,
  PublicFridayScheduleDto,
  PublicFundBalanceDto,
  PublicMasjidProfileDto,
  PublicRegularStudyDto,
  PublicSchedulesDto,
  PublicSummaryDto,
  PublicTargetDto,
  TargetStatus,
} from '../../shared/contracts';
import type { WorkerAppEnv } from '../auth/middleware';
import { loadMasjidDataset } from '../db/ledger-repo';
import { errorJson, okJson } from '../lib/response';
import { buildPublicReportLines, todayIn } from './reports';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(['api', 'auth', 'gabung', 'masjid', 'admin', 'tv', 'm']);
const MAX_PUBLIC_RECENT_LINES = 20;

interface PublicMasjidRow {
  id: string;
  slug: string;
  name: string;
  city: string;
  address: string;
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

async function loadPublicSchedules(
  db: D1Database,
  masjidId: string,
  today: LocalDate,
): Promise<PublicSchedulesDto> {
  const results = await db.batch([
    db
      .prepare(
        `SELECT id, friday_date, khatib, imam, muazin, bilal, topic
         FROM friday_schedules
         WHERE masjid_id = ? AND friday_date >= ?
         ORDER BY friday_date ASC
         LIMIT 4`,
      )
      .bind(masjidId, today),
    db
      .prepare(
        `SELECT id, title, day_of_week, start_time, speaker, location
         FROM regular_studies
         WHERE masjid_id = ? AND is_active = 1
         ORDER BY day_of_week ASC, start_time ASC, title ASC
         LIMIT 50`,
      )
      .bind(masjidId),
    db
      .prepare(
        `SELECT id, title, body, starts_at, ends_at
         FROM announcements
         WHERE masjid_id = ?
           AND show_on_public = 1
           AND starts_at <= ?
           AND (ends_at IS NULL OR ends_at >= ?)
         ORDER BY starts_at DESC, created_at DESC
         LIMIT 20`,
      )
      .bind(masjidId, today, today),
  ]);

  const fridayRows = (results[0]?.results ?? []) as PublicFridayScheduleRow[];
  const studyRows = (results[1]?.results ?? []) as PublicRegularStudyRow[];
  const announcementRows = (results[2]?.results ?? []) as PublicAnnouncementRow[];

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

function isValidPublicSlug(slug: string): boolean {
  return (
    slug.length >= 3 &&
    slug.length <= 64 &&
    SLUG_PATTERN.test(slug) &&
    !RESERVED_SLUGS.has(slug)
  );
}

function toPublicMasjidProfile(row: PublicMasjidRow): PublicMasjidProfileDto {
  return {
    slug: row.slug,
    name: row.name,
    city: row.city,
    address: row.address,
    timeZone: row.time_zone,
    fridayWeekMode: row.friday_week_mode,
    logoDataUrl: row.logo_data_url,
    qrisDataUrl: row.qris_data_url,
    qrisLabel: row.qris_label,
  };
}

export function createPublicRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/:slug/summary', async (c) => {
    c.header('Cache-Control', 'no-store');

    const slug = c.req.param('slug');
    if (!isValidPublicSlug(slug)) {
      return errorJson(c, 404, 'NOT_FOUND', 'Halaman publik masjid tidak ditemukan.');
    }

    const masjidRow = await c.env.DB.prepare(
      `SELECT id, slug, name, city, address, time_zone, friday_week_mode, start_date,
              logo_data_url, qris_data_url, qris_label,
              public_enabled, public_show_cash, public_show_targets, public_show_schedules
       FROM masjids
       WHERE slug = ?`,
    )
      .bind(slug)
      .first<PublicMasjidRow>();

    if (masjidRow?.public_enabled !== 1) {
      return errorJson(c, 404, 'NOT_FOUND', 'Halaman publik masjid tidak ditemukan.');
    }

    const masjid = toPublicMasjidProfile(masjidRow);
    const showCash = masjidRow.public_show_cash === 1;
    const showTargets = masjidRow.public_show_targets === 1;
    const showSchedules = masjidRow.public_show_schedules === 1;
    const now = new Date();
    const today = todayIn(masjidRow.time_zone, now);

    if (!showCash && !showTargets && !showSchedules) {
      const payload: PublicSummaryDto = {
        masjid,
        cash: null,
        targets: [],
        schedules: null,
      };
      return okJson(c, payload, 200);
    }

    const schedules: PublicSchedulesDto | null = showSchedules
      ? await loadPublicSchedules(c.env.DB, masjidRow.id, today)
      : null;

    const targetRows = showTargets
      ? (
          await c.env.DB.prepare(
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

    if (!showCash && targetRows.length === 0) {
      const payload: PublicSummaryDto = {
        masjid,
        cash: null,
        targets: [],
        schedules,
      };
      return okJson(c, payload, 200);
    }

    const envelope = await loadMasjidDataset(c.env.DB, masjidRow.id);
    if (envelope === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Halaman publik masjid tidak ditemukan.');
    }

    let cash: PublicCashSummaryDto | null = null;
    if (showCash) {
      const period = proposeFridayRange(
        today,
        masjidRow.start_date,
        masjidRow.friday_week_mode,
      ).period;

      const summaryResult = summarize(envelope.dataset, period);
      if (!summaryResult.ok) {
        return errorJson(c, 500, 'INTERNAL_ERROR', summaryResult.error.message);
      }

      const countedResult = countedPostings(envelope.dataset, period);
      if (!countedResult.ok) {
        return errorJson(c, 500, 'INTERNAL_ERROR', countedResult.error.message);
      }

      const breakdownResult = summarizeByCategory(envelope.dataset, period);
      if (!breakdownResult.ok) {
        return errorJson(c, 500, 'INTERNAL_ERROR', breakdownResult.error.message);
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

    const payload: PublicSummaryDto = {
      masjid,
      cash,
      targets,
      schedules,
    };
    return okJson(c, payload, 200);
  });

  return routes;
}
