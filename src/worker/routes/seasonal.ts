import { formatMoney } from '../../domain/money';
import { Hono, type Context } from 'hono';
import { MAX_RUPIAH } from '../../domain/limits';
import type { LocalDate } from '../../domain/model';
import { isLocalDate, isUuidV4, textLength } from '../../domain/primitives';
import {
  defaultMaxSharesForSpecies,
  formatRiceGrams,
  MAX_RICE_GRAMS,
  QURBAN_ANIMAL_STATUSES,
  QURBAN_PAYMENT_STATUSES,
  QURBAN_SPECIES,
  SEASONAL_PERIOD_STATUSES,
  summarizeQurbanPeriod,
  summarizeZakatPeriod,
  ZAKAT_ASNAF,
  ZAKAT_DISTRIBUTION_STATUSES,
  ZAKAT_KINDS,
  type QurbanAnimalStatus,
  type QurbanPaymentStatus,
  type QurbanSpecies,
  type SeasonalPeriodStatus,
  type ZakatAsnaf,
  type ZakatDistributionStatus,
  type ZakatKind,
} from '../../domain/seasonal';
import type {
  QurbanAnimalDto,
  QurbanDistributionDto,
  QurbanParticipantDto,
  QurbanPeriodDto,
  QurbanSummaryDto,
  ZakatDistributionDto,
  ZakatMustahikDto,
  ZakatPeriodDto,
  ZakatReceiptDto,
  ZakatSummaryDto,
} from '../../shared/contracts';
import { newId } from '../auth/crypto';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import { errorJson, isUniqueConstraintError, okJson, readJsonObject } from '../lib/response';

const TITLE_MAX = 120;
const PERSON_NAME_MAX = 160;
const AREA_MAX = 160;
const CODE_MAX = 40;
const NOTES_MAX = 500;
const YEAR_MIN = 2000;
const YEAR_MAX = 2200;
const DEFAULT_FITRAH_RICE_GRAMS = 2500;
const MAX_SOUL_COUNT = 1000;
const MAX_PACKET_COUNT = 1_000_000;
const ISO_UTC_DATE_TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,3})?Z$/;

type ZakatPeriodWithSummaryDto = ZakatPeriodDto & { summary: ZakatSummaryDto };
type QurbanPeriodWithSummaryDto = QurbanPeriodDto & { summary: QurbanSummaryDto };
type QurbanAnimalWithParticipantsDto = QurbanAnimalDto & {
  participantCount: number;
  participants: QurbanParticipantDto[];
};

interface ZakatPeriodRow {
  id: string;
  masjid_id: string;
  title: string;
  year: number;
  fitrah_money_per_person: number;
  fitrah_rice_grams_per_person: number;
  status: SeasonalPeriodStatus;
  created_at: string;
}

interface ZakatReceiptRow {
  id: string;
  masjid_id: string;
  period_id: string;
  command_id: string;
  date: LocalDate;
  kind: ZakatKind;
  muzaki_name: string;
  soul_count: number;
  money_amount: number;
  rice_grams: number;
  note: string;
  created_by_user_id: string;
  created_at: string;
}

interface ZakatMustahikRow {
  id: string;
  masjid_id: string;
  period_id: string;
  name: string;
  asnaf: ZakatAsnaf;
  area: string;
  priority_note: string;
  created_at: string;
}

interface ZakatDistributionRow {
  id: string;
  masjid_id: string;
  period_id: string;
  mustahik_id: string;
  date: LocalDate;
  money_amount: number;
  rice_grams: number;
  status: ZakatDistributionStatus;
  distributed_at: string | null;
  actor_user_id: string;
}

interface QurbanPeriodRow {
  id: string;
  masjid_id: string;
  title: string;
  year: number;
  status: SeasonalPeriodStatus;
  created_at: string;
}

interface QurbanAnimalRow {
  id: string;
  masjid_id: string;
  period_id: string;
  code: string;
  species: QurbanSpecies;
  max_shares: number;
  price_per_share: number;
  status: QurbanAnimalStatus;
  notes: string;
}

interface QurbanParticipantRow {
  id: string;
  masjid_id: string;
  animal_id: string;
  participant_name: string;
  on_behalf_of: string;
  paid_amount: number;
  payment_status: QurbanPaymentStatus;
  created_at: string;
}

interface QurbanDistributionRow {
  id: string;
  masjid_id: string;
  period_id: string;
  recipient_group: string;
  packet_count: number;
  distributed_at: string;
  note: string;
}

const ZAKAT_PERIOD_COLUMNS = `id, masjid_id, title, year, fitrah_money_per_person,
  fitrah_rice_grams_per_person, status, created_at`;

const ZAKAT_RECEIPT_COLUMNS = `id, masjid_id, period_id, command_id, date, kind,
  muzaki_name, soul_count, money_amount, rice_grams, note, created_by_user_id, created_at`;

const ZAKAT_MUSTAHIK_COLUMNS = `id, masjid_id, period_id, name, asnaf, area,
  priority_note, created_at`;

const ZAKAT_DISTRIBUTION_COLUMNS = `id, masjid_id, period_id, mustahik_id, date,
  money_amount, rice_grams, status, distributed_at, actor_user_id`;

const QURBAN_PERIOD_COLUMNS = `id, masjid_id, title, year, status, created_at`;

const QURBAN_ANIMAL_COLUMNS = `id, masjid_id, period_id, code, species, max_shares,
  price_per_share, status, notes`;

const QURBAN_PARTICIPANT_COLUMNS = `id, masjid_id, animal_id, participant_name,
  on_behalf_of, paid_amount, payment_status, created_at`;

const QURBAN_DISTRIBUTION_COLUMNS = `id, masjid_id, period_id, recipient_group,
  packet_count, distributed_at, note`;

function toZakatPeriodDto(row: ZakatPeriodRow): ZakatPeriodDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    title: row.title,
    year: row.year,
    fitrahMoneyPerPerson: row.fitrah_money_per_person,
    fitrahRiceGramsPerPerson: row.fitrah_rice_grams_per_person,
    status: row.status,
    createdAt: row.created_at,
  };
}

function toZakatReceiptDto(row: ZakatReceiptRow): ZakatReceiptDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    periodId: row.period_id,
    commandId: row.command_id,
    date: row.date,
    kind: row.kind,
    muzakiName: row.muzaki_name,
    soulCount: row.soul_count,
    moneyAmount: row.money_amount,
    riceGrams: row.rice_grams,
    note: row.note,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
  };
}

function toZakatMustahikDto(row: ZakatMustahikRow): ZakatMustahikDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    periodId: row.period_id,
    name: row.name,
    asnaf: row.asnaf,
    area: row.area,
    priorityNote: row.priority_note,
    createdAt: row.created_at,
  };
}

function toZakatDistributionDto(row: ZakatDistributionRow): ZakatDistributionDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    periodId: row.period_id,
    mustahikId: row.mustahik_id,
    date: row.date,
    moneyAmount: row.money_amount,
    riceGrams: row.rice_grams,
    status: row.status,
    distributedAt: row.distributed_at,
    actorUserId: row.actor_user_id,
  };
}

function toQurbanPeriodDto(row: QurbanPeriodRow): QurbanPeriodDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    title: row.title,
    year: row.year,
    status: row.status,
    createdAt: row.created_at,
  };
}

function toQurbanAnimalDto(row: QurbanAnimalRow): QurbanAnimalDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    periodId: row.period_id,
    code: row.code,
    species: row.species,
    maxShares: row.max_shares,
    pricePerShare: row.price_per_share,
    status: row.status,
    notes: row.notes,
  };
}

function toQurbanParticipantDto(row: QurbanParticipantRow): QurbanParticipantDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    animalId: row.animal_id,
    participantName: row.participant_name,
    onBehalfOf: row.on_behalf_of,
    paidAmount: row.paid_amount,
    paymentStatus: row.payment_status,
    createdAt: row.created_at,
  };
}

function toQurbanDistributionDto(row: QurbanDistributionRow): QurbanDistributionDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    periodId: row.period_id,
    recipientGroup: row.recipient_group,
    packetCount: row.packet_count,
    distributedAt: row.distributed_at,
    note: row.note,
  };
}

function formatIdr(amount: number): string {
  return `Rp${String(Math.trunc(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function parseRequiredText(
  raw: unknown,
  fieldKey: string,
  label: string,
  maxLen: number,
  fieldErrors: Record<string, string>,
): string | null {
  if (typeof raw !== 'string') {
    fieldErrors[fieldKey] = `${label} wajib diisi antara 1 hingga ${String(maxLen)} karakter.`;
    return null;
  }
  const trimmed = raw.trim();
  const len = textLength(trimmed);
  if (len < 1 || len > maxLen) {
    fieldErrors[fieldKey] = `${label} wajib diisi antara 1 hingga ${String(maxLen)} karakter.`;
    return null;
  }
  return trimmed;
}

function parseOptionalText(
  raw: unknown,
  fieldKey: string,
  label: string,
  maxLen: number,
  allowNull: boolean,
  fieldErrors: Record<string, string>,
): string | null {
  if (allowNull && raw === null) return '';
  if (typeof raw !== 'string') {
    fieldErrors[fieldKey] = `${label} harus berupa teks.`;
    return null;
  }
  const trimmed = raw.trim();
  if (textLength(trimmed) > maxLen) {
    fieldErrors[fieldKey] = `${label} maksimal ${String(maxLen)} karakter.`;
    return null;
  }
  return trimmed;
}

function parseRequiredId(
  raw: unknown,
  fieldKey: string,
  label: string,
  fieldErrors: Record<string, string>,
): string | null {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    fieldErrors[fieldKey] = `${label} wajib dipilih.`;
    return null;
  }
  return raw.trim();
}

function parseIntInRange(
  raw: unknown,
  fieldKey: string,
  label: string,
  min: number,
  max: number,
  fieldErrors: Record<string, string>,
): number | null {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < min || raw > max) {
    fieldErrors[fieldKey] = `${label} harus bilangan bulat antara ${String(min)} hingga ${String(max)}.`;
    return null;
  }
  return raw;
}

function parseEnum<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  fieldKey: string,
  errorMessage: string,
  fieldErrors: Record<string, string>,
): T | null {
  if (typeof raw !== 'string' || !(allowed as readonly string[]).includes(raw)) {
    fieldErrors[fieldKey] = errorMessage;
    return null;
  }
  return raw as T;
}

function parseLocalDateField(
  raw: unknown,
  fieldKey: string,
  label: string,
  fieldErrors: Record<string, string>,
): LocalDate | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!isLocalDate(trimmed)) {
    fieldErrors[fieldKey] = `${label} harus berformat YYYY-MM-DD yang valid.`;
    return null;
  }
  return trimmed;
}

function isValidDateOrUtcIso(value: string): boolean {
  if (isLocalDate(value)) return true;
  if (!ISO_UTC_DATE_TIME.test(value)) return false;
  if (!isLocalDate(value.slice(0, 10))) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 19) === value.slice(0, 19);
}

function parseDistributedAt(
  raw: unknown,
  fieldErrors: Record<string, string>,
): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!isValidDateOrUtcIso(trimmed)) {
    fieldErrors['distributedAt'] =
      'Tanggal distribusi harus berformat YYYY-MM-DD atau timestamp ISO UTC yang valid.';
    return null;
  }
  return trimmed;
}

function parseBooleanOptional(
  raw: unknown,
  fieldKey: string,
  label: string,
  fieldErrors: Record<string, string>,
): boolean {
  if (raw === undefined) return false;
  if (typeof raw !== 'boolean') {
    fieldErrors[fieldKey] = `Nilai ${label} harus berupa boolean.`;
    return false;
  }
  return raw;
}

function validateMaxSharesForSpecies(
  species: QurbanSpecies,
  rawMaxShares: unknown,
  fieldErrors: Record<string, string>,
): number | null {
  if (rawMaxShares === undefined) {
    return defaultMaxSharesForSpecies(species);
  }
  if (typeof rawMaxShares !== 'number' || !Number.isSafeInteger(rawMaxShares)) {
    fieldErrors['maxShares'] = 'Kuota peserta kurban harus berupa bilangan bulat.';
    return null;
  }
  if (species === 'cow') {
    if (rawMaxShares < 1 || rawMaxShares > 7) {
      fieldErrors['maxShares'] = 'Kuota peserta sapi harus bilangan bulat antara 1 hingga 7.';
      return null;
    }
    return rawMaxShares;
  }
  if (rawMaxShares !== 1) {
    fieldErrors['maxShares'] = 'Kuota peserta kambing atau domba wajib 1.';
    return null;
  }
  return rawMaxShares;
}

function buildAuditInsert(
  db: D1Database,
  params: {
    masjidId: string;
    actorUserId: string;
    module: 'zakat' | 'qurban';
    action: string;
    entityId: string;
    reason?: string;
    commandId?: string;
    createdAt: string;
    existsClause: string;
    existsBindings: readonly unknown[];
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_events (
         id, masjid_id, actor_user_id, module, action, entity_ids_json,
         reason, command_id, revision_after, created_at
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?
       WHERE EXISTS (${params.existsClause})`,
    )
    .bind(
      newId(),
      params.masjidId,
      params.actorUserId,
      params.module,
      params.action,
      JSON.stringify([params.entityId]),
      params.reason ?? '',
      params.commandId ?? newId(),
      params.createdAt,
      ...params.existsBindings,
    );
}

async function loadZakatPeriodsWithSummary(
  db: D1Database,
  masjidId: string,
  periodIdFilter?: string,
): Promise<ZakatPeriodWithSummaryDto[]> {
  const periodSql =
    periodIdFilter === undefined
      ? `SELECT ${ZAKAT_PERIOD_COLUMNS}
         FROM zakat_periods
         WHERE masjid_id = ?
         ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, year DESC, created_at DESC, rowid DESC`
      : `SELECT ${ZAKAT_PERIOD_COLUMNS}
         FROM zakat_periods
         WHERE masjid_id = ? AND id = ?`;
  const periodStmt =
    periodIdFilter === undefined
      ? db.prepare(periodSql).bind(masjidId)
      : db.prepare(periodSql).bind(masjidId, periodIdFilter);

  const receiptSql =
    periodIdFilter === undefined
      ? `SELECT period_id, money_amount, rice_grams, soul_count FROM zakat_receipts WHERE masjid_id = ?`
      : `SELECT period_id, money_amount, rice_grams, soul_count FROM zakat_receipts WHERE masjid_id = ? AND period_id = ?`;
  const receiptStmt =
    periodIdFilter === undefined
      ? db.prepare(receiptSql).bind(masjidId)
      : db.prepare(receiptSql).bind(masjidId, periodIdFilter);

  const distSql =
    periodIdFilter === undefined
      ? `SELECT period_id, money_amount, rice_grams, status FROM zakat_distributions WHERE masjid_id = ?`
      : `SELECT period_id, money_amount, rice_grams, status FROM zakat_distributions WHERE masjid_id = ? AND period_id = ?`;
  const distStmt =
    periodIdFilter === undefined
      ? db.prepare(distSql).bind(masjidId)
      : db.prepare(distSql).bind(masjidId, periodIdFilter);

  const mustahikSql =
    periodIdFilter === undefined
      ? `SELECT period_id, COUNT(*) AS cnt FROM zakat_mustahiks WHERE masjid_id = ? GROUP BY period_id`
      : `SELECT period_id, COUNT(*) AS cnt FROM zakat_mustahiks WHERE masjid_id = ? AND period_id = ? GROUP BY period_id`;
  const mustahikStmt =
    periodIdFilter === undefined
      ? db.prepare(mustahikSql).bind(masjidId)
      : db.prepare(mustahikSql).bind(masjidId, periodIdFilter);

  const results = await db.batch([periodStmt, receiptStmt, distStmt, mustahikStmt]);
  const periodRows = (results[0]?.results ?? []) as ZakatPeriodRow[];
  const receiptRows = (results[1]?.results ?? []) as {
    period_id: string;
    money_amount: number;
    rice_grams: number;
    soul_count: number;
  }[];
  const distRows = (results[2]?.results ?? []) as {
    period_id: string;
    money_amount: number;
    rice_grams: number;
    status: ZakatDistributionStatus;
  }[];
  const mustahikCounts = (results[3]?.results ?? []) as { period_id: string; cnt: number }[];

  const receiptsByPeriod = new Map<
    string,
    { moneyAmount: number; riceGrams: number; soulCount: number }[]
  >();
  for (const row of receiptRows) {
    const list = receiptsByPeriod.get(row.period_id) ?? [];
    list.push({
      moneyAmount: row.money_amount,
      riceGrams: row.rice_grams,
      soulCount: row.soul_count,
    });
    receiptsByPeriod.set(row.period_id, list);
  }

  const distsByPeriod = new Map<
    string,
    { moneyAmount: number; riceGrams: number; status: ZakatDistributionStatus }[]
  >();
  for (const row of distRows) {
    const list = distsByPeriod.get(row.period_id) ?? [];
    list.push({
      moneyAmount: row.money_amount,
      riceGrams: row.rice_grams,
      status: row.status,
    });
    distsByPeriod.set(row.period_id, list);
  }

  const mustahikCountMap = new Map<string, number>();
  for (const row of mustahikCounts) {
    mustahikCountMap.set(row.period_id, row.cnt);
  }

  return periodRows.map((period) => ({
    ...toZakatPeriodDto(period),
    summary: summarizeZakatPeriod(
      receiptsByPeriod.get(period.id) ?? [],
      distsByPeriod.get(period.id) ?? [],
      mustahikCountMap.get(period.id) ?? 0,
    ),
  }));
}

async function loadQurbanPeriodsWithSummary(
  db: D1Database,
  masjidId: string,
  periodIdFilter?: string,
): Promise<QurbanPeriodWithSummaryDto[]> {
  const periodStmt =
    periodIdFilter === undefined
      ? db
          .prepare(
            `SELECT ${QURBAN_PERIOD_COLUMNS}
             FROM qurban_periods
             WHERE masjid_id = ?
             ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, year DESC, created_at DESC, rowid DESC`,
          )
          .bind(masjidId)
      : db
          .prepare(
            `SELECT ${QURBAN_PERIOD_COLUMNS}
             FROM qurban_periods
             WHERE masjid_id = ? AND id = ?`,
          )
          .bind(masjidId, periodIdFilter);

  const animalStmt =
    periodIdFilter === undefined
      ? db
          .prepare(`SELECT period_id, species, max_shares FROM qurban_animals WHERE masjid_id = ?`)
          .bind(masjidId)
      : db
          .prepare(
            `SELECT period_id, species, max_shares FROM qurban_animals WHERE masjid_id = ? AND period_id = ?`,
          )
          .bind(masjidId, periodIdFilter);

  const participantStmt =
    periodIdFilter === undefined
      ? db
          .prepare(
            `SELECT a.period_id, qp.paid_amount
             FROM qurban_participants qp
             JOIN qurban_animals a ON a.id = qp.animal_id AND a.masjid_id = qp.masjid_id
             WHERE qp.masjid_id = ?`,
          )
          .bind(masjidId)
      : db
          .prepare(
            `SELECT a.period_id, qp.paid_amount
             FROM qurban_participants qp
             JOIN qurban_animals a ON a.id = qp.animal_id AND a.masjid_id = qp.masjid_id
             WHERE qp.masjid_id = ? AND a.period_id = ?`,
          )
          .bind(masjidId, periodIdFilter);

  const distStmt =
    periodIdFilter === undefined
      ? db
          .prepare(`SELECT period_id, packet_count FROM qurban_distributions WHERE masjid_id = ?`)
          .bind(masjidId)
      : db
          .prepare(
            `SELECT period_id, packet_count FROM qurban_distributions WHERE masjid_id = ? AND period_id = ?`,
          )
          .bind(masjidId, periodIdFilter);

  const results = await db.batch([periodStmt, animalStmt, participantStmt, distStmt]);
  const periodRows = (results[0]?.results ?? []) as QurbanPeriodRow[];
  const animalRows = (results[1]?.results ?? []) as {
    period_id: string;
    species: QurbanSpecies;
    max_shares: number;
  }[];
  const participantRows = (results[2]?.results ?? []) as {
    period_id: string;
    paid_amount: number;
  }[];
  const distRows = (results[3]?.results ?? []) as {
    period_id: string;
    packet_count: number;
  }[];

  const animalsByPeriod = new Map<string, { species: QurbanSpecies; maxShares: number }[]>();
  for (const row of animalRows) {
    const list = animalsByPeriod.get(row.period_id) ?? [];
    list.push({ species: row.species, maxShares: row.max_shares });
    animalsByPeriod.set(row.period_id, list);
  }

  const participantsByPeriod = new Map<string, { paidAmount: number }[]>();
  for (const row of participantRows) {
    const list = participantsByPeriod.get(row.period_id) ?? [];
    list.push({ paidAmount: row.paid_amount });
    participantsByPeriod.set(row.period_id, list);
  }

  const distsByPeriod = new Map<string, { packetCount: number }[]>();
  for (const row of distRows) {
    const list = distsByPeriod.get(row.period_id) ?? [];
    list.push({ packetCount: row.packet_count });
    distsByPeriod.set(row.period_id, list);
  }

  return periodRows.map((period) => ({
    ...toQurbanPeriodDto(period),
    summary: summarizeQurbanPeriod(
      animalsByPeriod.get(period.id) ?? [],
      participantsByPeriod.get(period.id) ?? [],
      distsByPeriod.get(period.id) ?? [],
    ),
  }));
}

async function loadQurbanAnimalsWithParticipants(
  db: D1Database,
  masjidId: string,
  filters: { periodId?: string; animalId?: string },
): Promise<QurbanAnimalWithParticipantsDto[]> {
  let animalStmt: D1PreparedStatement;
  let participantStmt: D1PreparedStatement;

  if (filters.animalId !== undefined) {
    animalStmt = db
      .prepare(
        `SELECT ${QURBAN_ANIMAL_COLUMNS}
         FROM qurban_animals
         WHERE masjid_id = ? AND id = ?`,
      )
      .bind(masjidId, filters.animalId);
    participantStmt = db
      .prepare(
        `SELECT ${QURBAN_PARTICIPANT_COLUMNS}
         FROM qurban_participants
         WHERE masjid_id = ? AND animal_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .bind(masjidId, filters.animalId);
  } else if (filters.periodId !== undefined) {
    animalStmt = db
      .prepare(
        `SELECT ${QURBAN_ANIMAL_COLUMNS}
         FROM qurban_animals
         WHERE masjid_id = ? AND period_id = ?
         ORDER BY code ASC, rowid ASC`,
      )
      .bind(masjidId, filters.periodId);
    participantStmt = db
      .prepare(
        `SELECT qp.id, qp.masjid_id, qp.animal_id, qp.participant_name,
                qp.on_behalf_of, qp.paid_amount, qp.payment_status, qp.created_at
         FROM qurban_participants qp
         JOIN qurban_animals a ON a.id = qp.animal_id AND a.masjid_id = qp.masjid_id
         WHERE qp.masjid_id = ? AND a.period_id = ?
         ORDER BY qp.created_at ASC, qp.rowid ASC`,
      )
      .bind(masjidId, filters.periodId);
  } else {
    animalStmt = db
      .prepare(
        `SELECT ${QURBAN_ANIMAL_COLUMNS}
         FROM qurban_animals
         WHERE masjid_id = ?
         ORDER BY code ASC, rowid ASC`,
      )
      .bind(masjidId);
    participantStmt = db
      .prepare(
        `SELECT ${QURBAN_PARTICIPANT_COLUMNS}
         FROM qurban_participants
         WHERE masjid_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .bind(masjidId);
  }

  const results = await db.batch([animalStmt, participantStmt]);
  const animalRows = (results[0]?.results ?? []) as QurbanAnimalRow[];
  const participantRows = (results[1]?.results ?? []) as QurbanParticipantRow[];

  const participantsByAnimal = new Map<string, QurbanParticipantDto[]>();
  for (const row of participantRows) {
    const list = participantsByAnimal.get(row.animal_id) ?? [];
    list.push(toQurbanParticipantDto(row));
    participantsByAnimal.set(row.animal_id, list);
  }

  return animalRows.map((animal) => {
    const participants = participantsByAnimal.get(animal.id) ?? [];
    return {
      ...toQurbanAnimalDto(animal),
      participantCount: participants.length,
      participants,
    };
  });
}

function receiptMatchesIntent(
  existing: ZakatReceiptRow,
  intent: {
    periodId: string;
    date: LocalDate;
    kind: ZakatKind;
    muzakiName: string;
    soulCount: number;
    moneyAmount: number;
    riceGrams: number;
    note: string;
  },
): boolean {
  return (
    existing.period_id === intent.periodId &&
    existing.date === intent.date &&
    existing.kind === intent.kind &&
    existing.muzaki_name === intent.muzakiName &&
    existing.soul_count === intent.soulCount &&
    existing.money_amount === intent.moneyAmount &&
    existing.rice_grams === intent.riceGrams &&
    existing.note === intent.note
  );
}

function duplicateCommandError(c: Context<WorkerAppEnv>): Response {
  return errorJson(
    c,
    409,
    'DUPLICATE_COMMAND',
    'Command ID sudah dipakai untuk penerimaan zakat dengan isi berbeda.',
    { fieldErrors: { commandId: 'Command ID sudah dipakai.' } },
  );
}

function overDistributionError(
  c: Context<WorkerAppEnv>,
  moneyExcess: number,
  riceExcess: number,
): Response {
  const parts: string[] = [];
  if (moneyExcess > 0) {
    parts.push(`uang melebihi penerimaan sebesar ${c.get('currency') === 'IDR' ? formatIdr(moneyExcess) : formatMoney(moneyExcess, c.get('currency'))}`);
  }
  if (riceExcess > 0) {
    parts.push(`beras melebihi penerimaan sebesar ${formatRiceGrams(riceExcess)}`);
  }
  return errorJson(
    c,
    400,
    'OVER_DISTRIBUTION_CONFIRM_REQUIRED',
    `Total distribusi zakat (termasuk rencana) melebihi penerimaan periode ini (${parts.join(' dan ')}). Konfirmasikan terlebih dahulu jika tetap ingin menyimpan.`,
    {
      fieldErrors: {
        confirmOverDistribution:
          'Konfirmasi diperlukan karena total distribusi melebihi penerimaan zakat.',
      },
    },
  );
}

async function resolveZakatPeriodForWrite(
  c: Context<WorkerAppEnv>,
  masjidId: string,
  periodId: string,
): Promise<Response | null> {
  const period = await c.env.DB.prepare(
    `SELECT id, status FROM zakat_periods WHERE id = ? AND masjid_id = ?`,
  )
    .bind(periodId, masjidId)
    .first<{ id: string; status: SeasonalPeriodStatus }>();

  if (period === null) {
    return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
  }
  if (period.status !== 'open') {
    return errorJson(
      c,
      409,
      'PERIOD_CLOSED',
      'Periode zakat sudah ditutup. Buka kembali periode untuk mengubah data.',
    );
  }
  return null;
}

async function resolveZakatDistributionWriteFailure(
  c: Context<WorkerAppEnv>,
  masjidId: string,
  periodId: string,
  nextMoney: number,
  nextRice: number,
  excludeDistributionId?: string,
): Promise<Response> {
  const periodGuard = await resolveZakatPeriodForWrite(c, masjidId, periodId);
  if (periodGuard !== null) return periodGuard;

  const distSql =
    excludeDistributionId === undefined
      ? `SELECT COALESCE(SUM(money_amount), 0) AS money, COALESCE(SUM(rice_grams), 0) AS rice
         FROM zakat_distributions
         WHERE masjid_id = ? AND period_id = ?`
      : `SELECT COALESCE(SUM(money_amount), 0) AS money, COALESCE(SUM(rice_grams), 0) AS rice
         FROM zakat_distributions
         WHERE masjid_id = ? AND period_id = ? AND id != ?`;
  const distStmt =
    excludeDistributionId === undefined
      ? c.env.DB.prepare(distSql).bind(masjidId, periodId)
      : c.env.DB.prepare(distSql).bind(masjidId, periodId, excludeDistributionId);

  const fresh = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(money_amount), 0) AS money, COALESCE(SUM(rice_grams), 0) AS rice
       FROM zakat_receipts
       WHERE masjid_id = ? AND period_id = ?`,
    ).bind(masjidId, periodId),
    distStmt,
  ]);

  const collected = (fresh[0]?.results[0] as { money: number; rice: number } | undefined) ?? {
    money: 0,
    rice: 0,
  };
  const existing = (fresh[1]?.results[0] as { money: number; rice: number } | undefined) ?? {
    money: 0,
    rice: 0,
  };
  const freshMoneyExcess = existing.money + nextMoney - collected.money;
  const freshRiceExcess = existing.rice + nextRice - collected.rice;
  if (freshMoneyExcess > 0 || freshRiceExcess > 0) {
    return overDistributionError(c, freshMoneyExcess, freshRiceExcess);
  }
  return errorJson(c, 409, 'CONFLICT', 'Gagal menyimpan distribusi zakat. Silakan muat ulang.');
}

async function resolveQurbanPeriodForWrite(
  c: Context<WorkerAppEnv>,
  masjidId: string,
  periodId: string,
): Promise<Response | null> {
  const period = await c.env.DB.prepare(
    `SELECT id, status FROM qurban_periods WHERE id = ? AND masjid_id = ?`,
  )
    .bind(periodId, masjidId)
    .first<{ id: string; status: SeasonalPeriodStatus }>();

  if (period === null) {
    return errorJson(c, 404, 'NOT_FOUND', 'Periode kurban tidak ditemukan.');
  }
  if (period.status !== 'open') {
    return errorJson(
      c,
      409,
      'PERIOD_CLOSED',
      'Periode kurban sudah ditutup. Buka kembali periode untuk mengubah data.',
    );
  }
  return null;
}

export function createSeasonalRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  // =========================================================================
  // A. Zakat (/zakat/*)
  // =========================================================================

  routes.get('/:id/zakat/periods', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const periods = await loadZakatPeriodsWithSummary(c.env.DB, masjidId);
    return okJson(c, periods, 200);
  });

  routes.post('/:id/zakat/periods', requireUser, requireMasjidRole('seasonal:write'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const title = parseRequiredText(body['title'], 'title', 'Judul periode zakat', TITLE_MAX, fieldErrors);
    const year = parseIntInRange(body['year'], 'year', 'Tahun periode', YEAR_MIN, YEAR_MAX, fieldErrors);
    const fitrahMoneyPerPerson = parseIntInRange(
      body['fitrahMoneyPerPerson'],
      'fitrahMoneyPerPerson',
      'Nominal zakat fitrah per jiwa',
      0,
      MAX_RUPIAH,
      fieldErrors,
    );
    const fitrahRiceGramsPerPerson =
      body['fitrahRiceGramsPerPerson'] === undefined
        ? DEFAULT_FITRAH_RICE_GRAMS
        : parseIntInRange(
            body['fitrahRiceGramsPerPerson'],
            'fitrahRiceGramsPerPerson',
            'Takaran beras fitrah per jiwa (gram)',
            0,
            MAX_RICE_GRAMS,
            fieldErrors,
          );

    if (
      Object.keys(fieldErrors).length > 0 ||
      title === null ||
      year === null ||
      fitrahMoneyPerPerson === null ||
      fitrahRiceGramsPerPerson === null
    ) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data periode zakat tidak valid.', {
        fieldErrors,
      });
    }

    const masjidId = c.get('masjidId');
    const actorUserId = c.get('user').id;
    const periodId = newId();
    const createdAt = new Date().toISOString();
    const row: ZakatPeriodRow = {
      id: periodId,
      masjid_id: masjidId,
      title,
      year,
      fitrah_money_per_person: fitrahMoneyPerPerson,
      fitrah_rice_grams_per_person: fitrahRiceGramsPerPerson,
      status: 'open',
      created_at: createdAt,
    };

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO zakat_periods (
           id, masjid_id, title, year, fitrah_money_per_person,
           fitrah_rice_grams_per_person, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
      ).bind(
        row.id,
        row.masjid_id,
        row.title,
        row.year,
        row.fitrah_money_per_person,
        row.fitrah_rice_grams_per_person,
        row.created_at,
      ),
      buildAuditInsert(c.env.DB, {
        masjidId,
        actorUserId,
        module: 'zakat',
        action: 'create_zakat_period',
        entityId: periodId,
        createdAt,
        existsClause: 'SELECT 1 FROM zakat_periods WHERE id = ? AND masjid_id = ?',
        existsBindings: [periodId, masjidId],
      }),
    ]);

    const response: ZakatPeriodWithSummaryDto = {
      ...toZakatPeriodDto(row),
      summary: summarizeZakatPeriod([], [], 0),
    };
    return okJson(c, response, 201);
  });

  routes.patch(
    '/:id/zakat/periods/:periodId',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const periodId = c.req.param('periodId').trim();
      if (periodId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const assignments: string[] = [];
      const bindings: unknown[] = [];

      if (body['title'] !== undefined) {
        const title = parseRequiredText(
          body['title'],
          'title',
          'Judul periode zakat',
          TITLE_MAX,
          fieldErrors,
        );
        if (title !== null) {
          assignments.push('title = ?');
          bindings.push(title);
        }
      }

      if (body['year'] !== undefined) {
        const year = parseIntInRange(
          body['year'],
          'year',
          'Tahun periode',
          YEAR_MIN,
          YEAR_MAX,
          fieldErrors,
        );
        if (year !== null) {
          assignments.push('year = ?');
          bindings.push(year);
        }
      }

      if (body['fitrahMoneyPerPerson'] !== undefined) {
        const money = parseIntInRange(
          body['fitrahMoneyPerPerson'],
          'fitrahMoneyPerPerson',
          'Nominal zakat fitrah per jiwa',
          0,
          MAX_RUPIAH,
          fieldErrors,
        );
        if (money !== null) {
          assignments.push('fitrah_money_per_person = ?');
          bindings.push(money);
        }
      }

      if (body['fitrahRiceGramsPerPerson'] !== undefined) {
        const rice = parseIntInRange(
          body['fitrahRiceGramsPerPerson'],
          'fitrahRiceGramsPerPerson',
          'Takaran beras fitrah per jiwa (gram)',
          0,
          MAX_RICE_GRAMS,
          fieldErrors,
        );
        if (rice !== null) {
          assignments.push('fitrah_rice_grams_per_person = ?');
          bindings.push(rice);
        }
      }

      if (body['status'] !== undefined) {
        const status = parseEnum(
          body['status'],
          SEASONAL_PERIOD_STATUSES,
          'status',
          'Status periode harus open atau closed.',
          fieldErrors,
        );
        if (status !== null) {
          assignments.push('status = ?');
          bindings.push(status);
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan periode zakat tidak valid.', {
          fieldErrors,
        });
      }

      if (assignments.length === 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const nowIso = new Date().toISOString();
      bindings.push(periodId, masjidId);

      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE zakat_periods SET ${assignments.join(', ')} WHERE id = ? AND masjid_id = ?`,
        ).bind(...bindings),
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'zakat',
          action: 'update_zakat_period',
          entityId: periodId,
          createdAt: nowIso,
          existsClause: 'SELECT 1 FROM zakat_periods WHERE id = ? AND masjid_id = ?',
          existsBindings: [periodId, masjidId],
        }),
      ]);

      const updateResult = results[0];
      if (updateResult === undefined || updateResult.meta.changes === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
      }

      const updatedPeriods = await loadZakatPeriodsWithSummary(c.env.DB, masjidId, periodId);
      const updated = updatedPeriods[0];
      if (updated === undefined) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
      }
      return okJson(c, updated, 200);
    },
  );

  routes.get('/:id/zakat/receipts', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const periodIdRaw = c.req.query('periodId')?.trim() ?? '';

    if (periodIdRaw.length > 0) {
      const periodCheck = await c.env.DB.prepare(
        `SELECT id FROM zakat_periods WHERE id = ? AND masjid_id = ?`,
      )
        .bind(periodIdRaw, masjidId)
        .first<{ id: string }>();
      if (periodCheck === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
      }
    }

    const receiptStmt =
      periodIdRaw.length > 0
        ? c.env.DB.prepare(
            `SELECT ${ZAKAT_RECEIPT_COLUMNS}
             FROM zakat_receipts
             WHERE masjid_id = ? AND period_id = ?
             ORDER BY date DESC, created_at DESC, rowid DESC`,
          ).bind(masjidId, periodIdRaw)
        : c.env.DB.prepare(
            `SELECT ${ZAKAT_RECEIPT_COLUMNS}
             FROM zakat_receipts
             WHERE masjid_id = ?
             ORDER BY date DESC, created_at DESC, rowid DESC`,
          ).bind(masjidId);

    const distStmt =
      periodIdRaw.length > 0
        ? c.env.DB.prepare(
            `SELECT money_amount, rice_grams, status
             FROM zakat_distributions
             WHERE masjid_id = ? AND period_id = ?`,
          ).bind(masjidId, periodIdRaw)
        : c.env.DB.prepare(
            `SELECT money_amount, rice_grams, status
             FROM zakat_distributions
             WHERE masjid_id = ?`,
          ).bind(masjidId);

    const mustahikStmt =
      periodIdRaw.length > 0
        ? c.env.DB.prepare(
            `SELECT COUNT(*) AS cnt
             FROM zakat_mustahiks
             WHERE masjid_id = ? AND period_id = ?`,
          ).bind(masjidId, periodIdRaw)
        : c.env.DB.prepare(
            `SELECT COUNT(*) AS cnt
             FROM zakat_mustahiks
             WHERE masjid_id = ?`,
          ).bind(masjidId);

    const results = await c.env.DB.batch([receiptStmt, distStmt, mustahikStmt]);
    const receipts = ((results[0]?.results ?? []) as ZakatReceiptRow[]).map(toZakatReceiptDto);
    const distributions = ((results[1]?.results ?? []) as {
      money_amount: number;
      rice_grams: number;
      status: ZakatDistributionStatus;
    }[]).map((row) => ({
      moneyAmount: row.money_amount,
      riceGrams: row.rice_grams,
      status: row.status,
    }));
    const mustahikCount =
      ((results[2]?.results[0] as { cnt: number } | undefined)?.cnt ?? 0);

    const summary = summarizeZakatPeriod(receipts, distributions, mustahikCount);
    return okJson(c, { receipts, summary }, 200);
  });

  routes.post(
    '/:id/zakat/receipts',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const periodId = parseRequiredId(body['periodId'], 'periodId', 'Periode zakat', fieldErrors);
      const commandIdRaw = body['commandId'];
      let commandId: string | null = null;
      if (typeof commandIdRaw !== 'string' || !isUuidV4(commandIdRaw)) {
        fieldErrors['commandId'] = 'commandId wajib berformat UUID v4.';
      } else {
        commandId = commandIdRaw;
      }

      const date = parseLocalDateField(body['date'], 'date', 'Tanggal penerimaan', fieldErrors);
      const kind = parseEnum(
        body['kind'],
        ZAKAT_KINDS,
        'kind',
        'Jenis zakat harus fitrah, mal, fidyah, atau infak_zakat.',
        fieldErrors,
      );
      const muzakiName = parseRequiredText(
        body['muzakiName'],
        'muzakiName',
        'Nama muzaki',
        PERSON_NAME_MAX,
        fieldErrors,
      );
      const soulCount =
        body['soulCount'] === undefined
          ? 1
          : parseIntInRange(
              body['soulCount'],
              'soulCount',
              'Jumlah jiwa',
              1,
              MAX_SOUL_COUNT,
              fieldErrors,
            );
      const moneyAmount =
        body['moneyAmount'] === undefined
          ? 0
          : parseIntInRange(
              body['moneyAmount'],
              'moneyAmount',
              'Nominal uang zakat',
              0,
              MAX_RUPIAH,
              fieldErrors,
            );
      const riceGrams =
        body['riceGrams'] === undefined
          ? 0
          : parseIntInRange(
              body['riceGrams'],
              'riceGrams',
              'Berat beras zakat (gram)',
              0,
              MAX_RICE_GRAMS,
              fieldErrors,
            );
      const note =
        body['note'] === undefined
          ? ''
          : parseOptionalText(body['note'], 'note', 'Catatan zakat', NOTES_MAX, true, fieldErrors);

      if (
        moneyAmount !== null &&
        riceGrams !== null &&
        moneyAmount === 0 &&
        riceGrams === 0
      ) {
        fieldErrors['moneyAmount'] =
          'Isi minimal salah satu antara nominal uang atau berat beras zakat.';
      }

      if (
        Object.keys(fieldErrors).length > 0 ||
        periodId === null ||
        commandId === null ||
        date === null ||
        kind === null ||
        muzakiName === null ||
        soulCount === null ||
        moneyAmount === null ||
        riceGrams === null ||
        note === null
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data penerimaan zakat tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const intent = {
        periodId,
        date,
        kind,
        muzakiName,
        soulCount,
        moneyAmount,
        riceGrams,
        note,
      };

      const lookupResults = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT ${ZAKAT_RECEIPT_COLUMNS}
           FROM zakat_receipts
           WHERE masjid_id = ? AND command_id = ?`,
        ).bind(masjidId, commandId),
        c.env.DB.prepare(
          `SELECT id, status FROM zakat_periods WHERE id = ? AND masjid_id = ?`,
        ).bind(periodId, masjidId),
      ]);

      const existingReceipt =
        (lookupResults[0]?.results[0] as ZakatReceiptRow | undefined) ?? null;
      if (existingReceipt !== null) {
        if (receiptMatchesIntent(existingReceipt, intent)) {
          return okJson(c, toZakatReceiptDto(existingReceipt), 200);
        }
        return duplicateCommandError(c);
      }

      const periodRow =
        (lookupResults[1]?.results[0] as { id: string; status: SeasonalPeriodStatus } | undefined) ??
        null;
      if (periodRow === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
      }
      if (periodRow.status !== 'open') {
        return errorJson(
          c,
          409,
          'PERIOD_CLOSED',
          'Periode zakat sudah ditutup. Buka kembali periode untuk mencatat penerimaan.',
        );
      }

      const receiptId = newId();
      const createdAt = new Date().toISOString();
      const newRow: ZakatReceiptRow = {
        id: receiptId,
        masjid_id: masjidId,
        period_id: periodId,
        command_id: commandId,
        date,
        kind,
        muzaki_name: muzakiName,
        soul_count: soulCount,
        money_amount: moneyAmount,
        rice_grams: riceGrams,
        note,
        created_by_user_id: actorUserId,
        created_at: createdAt,
      };

      let writeResults: D1Result[];
      try {
        writeResults = await c.env.DB.batch([
          c.env.DB.prepare(
            `INSERT INTO zakat_receipts (
               id, masjid_id, period_id, command_id, date, kind, muzaki_name,
               soul_count, money_amount, rice_grams, note, created_by_user_id, created_at
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM zakat_periods WHERE id = ? AND masjid_id = ? AND status = 'open'
             )`,
          ).bind(
            newRow.id,
            newRow.masjid_id,
            newRow.period_id,
            newRow.command_id,
            newRow.date,
            newRow.kind,
            newRow.muzaki_name,
            newRow.soul_count,
            newRow.money_amount,
            newRow.rice_grams,
            newRow.note,
            newRow.created_by_user_id,
            newRow.created_at,
            periodId,
            masjidId,
          ),
          buildAuditInsert(c.env.DB, {
            masjidId,
            actorUserId,
            module: 'zakat',
            action: 'create_zakat_receipt',
            entityId: receiptId,
            commandId,
            createdAt,
            existsClause: 'SELECT 1 FROM zakat_receipts WHERE id = ? AND masjid_id = ?',
            existsBindings: [receiptId, masjidId],
          }),
        ]);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          const racedRow = await c.env.DB.prepare(
            `SELECT ${ZAKAT_RECEIPT_COLUMNS}
             FROM zakat_receipts
             WHERE masjid_id = ? AND command_id = ?`,
          )
            .bind(masjidId, commandId)
            .first<ZakatReceiptRow>();
          if (racedRow !== null && receiptMatchesIntent(racedRow, intent)) {
            return okJson(c, toZakatReceiptDto(racedRow), 200);
          }
          return duplicateCommandError(c);
        }
        throw err;
      }

      const insertResult = writeResults[0];
      if (insertResult === undefined || insertResult.meta.changes === 0) {
        const periodGuard = await resolveZakatPeriodForWrite(c, masjidId, periodId);
        if (periodGuard !== null) return periodGuard;
        return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyimpan penerimaan zakat.');
      }

      return okJson(c, toZakatReceiptDto(newRow), 201);
    },
  );

  routes.get('/:id/zakat/mustahiks', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const periodIdRaw = c.req.query('periodId')?.trim() ?? '';
    const asnafRaw = c.req.query('asnaf')?.trim() ?? '';
    const fieldErrors: Record<string, string> = {};

    let asnafFilter: ZakatAsnaf | null = null;
    if (asnafRaw.length > 0) {
      asnafFilter = parseEnum(
        asnafRaw,
        ZAKAT_ASNAF,
        'asnaf',
        'Filter asnaf mustahik tidak valid.',
        fieldErrors,
      );
    }

    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Parameter filter mustahik tidak valid.', {
        fieldErrors,
      });
    }

    if (periodIdRaw.length > 0) {
      const period = await c.env.DB.prepare(
        `SELECT id FROM zakat_periods WHERE id = ? AND masjid_id = ?`,
      )
        .bind(periodIdRaw, masjidId)
        .first<{ id: string }>();
      if (period === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
      }
    }

    const conditions = ['masjid_id = ?'];
    const bindings: unknown[] = [masjidId];
    if (periodIdRaw.length > 0) {
      conditions.push('period_id = ?');
      bindings.push(periodIdRaw);
    }
    if (asnafFilter !== null) {
      conditions.push('asnaf = ?');
      bindings.push(asnafFilter);
    }

    const rows = await c.env.DB.prepare(
      `SELECT ${ZAKAT_MUSTAHIK_COLUMNS}
       FROM zakat_mustahiks
       WHERE ${conditions.join(' AND ')}
       ORDER BY name ASC, created_at ASC, rowid ASC`,
    )
      .bind(...bindings)
      .all<ZakatMustahikRow>();

    return okJson(c, rows.results.map(toZakatMustahikDto), 200);
  });

  routes.post(
    '/:id/zakat/mustahiks',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const periodId = parseRequiredId(body['periodId'], 'periodId', 'Periode zakat', fieldErrors);
      const name = parseRequiredText(
        body['name'],
        'name',
        'Nama mustahik',
        PERSON_NAME_MAX,
        fieldErrors,
      );
      const asnaf = parseEnum(
        body['asnaf'],
        ZAKAT_ASNAF,
        'asnaf',
        'Asnaf mustahik harus salah satu dari 8 asnaf yang sah.',
        fieldErrors,
      );
      const area =
        body['area'] === undefined
          ? ''
          : parseOptionalText(body['area'], 'area', 'Wilayah/RT mustahik', AREA_MAX, true, fieldErrors);
      const priorityNote =
        body['priorityNote'] === undefined
          ? ''
          : parseOptionalText(
              body['priorityNote'],
              'priorityNote',
              'Catatan prioritas',
              NOTES_MAX,
              true,
              fieldErrors,
            );

      if (
        Object.keys(fieldErrors).length > 0 ||
        periodId === null ||
        name === null ||
        asnaf === null ||
        area === null ||
        priorityNote === null
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data mustahik zakat tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const periodError = await resolveZakatPeriodForWrite(c, masjidId, periodId);
      if (periodError !== null) return periodError;

      const mustahikId = newId();
      const createdAt = new Date().toISOString();
      const row: ZakatMustahikRow = {
        id: mustahikId,
        masjid_id: masjidId,
        period_id: periodId,
        name,
        asnaf,
        area,
        priority_note: priorityNote,
        created_at: createdAt,
      };

      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO zakat_mustahiks (
             id, masjid_id, period_id, name, asnaf, area, priority_note, created_at
           )
           SELECT ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM zakat_periods WHERE id = ? AND masjid_id = ? AND status = 'open'
           )`,
        ).bind(
          row.id,
          row.masjid_id,
          row.period_id,
          row.name,
          row.asnaf,
          row.area,
          row.priority_note,
          row.created_at,
          periodId,
          masjidId,
        ),
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'zakat',
          action: 'create_zakat_mustahik',
          entityId: mustahikId,
          createdAt,
          existsClause: 'SELECT 1 FROM zakat_mustahiks WHERE id = ? AND masjid_id = ?',
          existsBindings: [mustahikId, masjidId],
        }),
      ]);

      const insertResult = results[0];
      if (insertResult === undefined || insertResult.meta.changes === 0) {
        const guard = await resolveZakatPeriodForWrite(c, masjidId, periodId);
        if (guard !== null) return guard;
        return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyimpan data mustahik.');
      }

      return okJson(c, toZakatMustahikDto(row), 201);
    },
  );

  routes.patch(
    '/:id/zakat/mustahiks/:mustahikId',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const mustahikId = c.req.param('mustahikId').trim();
      if (mustahikId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Mustahik zakat tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const assignments: string[] = [];
      const bindings: unknown[] = [];

      if (body['name'] !== undefined) {
        const name = parseRequiredText(
          body['name'],
          'name',
          'Nama mustahik',
          PERSON_NAME_MAX,
          fieldErrors,
        );
        if (name !== null) {
          assignments.push('name = ?');
          bindings.push(name);
        }
      }

      if (body['asnaf'] !== undefined) {
        const asnaf = parseEnum(
          body['asnaf'],
          ZAKAT_ASNAF,
          'asnaf',
          'Asnaf mustahik harus salah satu dari 8 asnaf yang sah.',
          fieldErrors,
        );
        if (asnaf !== null) {
          assignments.push('asnaf = ?');
          bindings.push(asnaf);
        }
      }

      if (body['area'] !== undefined) {
        const area = parseOptionalText(
          body['area'],
          'area',
          'Wilayah/RT mustahik',
          AREA_MAX,
          false,
          fieldErrors,
        );
        if (area !== null) {
          assignments.push('area = ?');
          bindings.push(area);
        }
      }

      if (body['priorityNote'] !== undefined) {
        const priorityNote = parseOptionalText(
          body['priorityNote'],
          'priorityNote',
          'Catatan prioritas',
          NOTES_MAX,
          false,
          fieldErrors,
        );
        if (priorityNote !== null) {
          assignments.push('priority_note = ?');
          bindings.push(priorityNote);
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan data mustahik tidak valid.', {
          fieldErrors,
        });
      }

      if (assignments.length === 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;

      const existing = await c.env.DB.prepare(
        `SELECT m.id, p.status AS period_status
         FROM zakat_mustahiks m
         JOIN zakat_periods p ON p.id = m.period_id AND p.masjid_id = m.masjid_id
         WHERE m.id = ? AND m.masjid_id = ?`,
      )
        .bind(mustahikId, masjidId)
        .first<{ id: string; period_status: SeasonalPeriodStatus }>();

      if (existing === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Mustahik zakat tidak ditemukan.');
      }
      if (existing.period_status !== 'open') {
        return errorJson(
          c,
          409,
          'PERIOD_CLOSED',
          'Periode zakat sudah ditutup. Buka kembali periode untuk mengubah mustahik.',
        );
      }

      const nowIso = new Date().toISOString();
      bindings.push(mustahikId, masjidId);

      const results = await c.env.DB.batch([
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'zakat',
          action: 'update_zakat_mustahik',
          entityId: mustahikId,
          createdAt: nowIso,
          existsClause: `SELECT 1 FROM zakat_mustahiks m
                         JOIN zakat_periods p ON p.id = m.period_id AND p.masjid_id = m.masjid_id
                         WHERE m.id = ? AND m.masjid_id = ? AND p.status = 'open'`,
          existsBindings: [mustahikId, masjidId],
        }),
        c.env.DB.prepare(
          `UPDATE zakat_mustahiks
           SET ${assignments.join(', ')}
           WHERE id = ? AND masjid_id = ?
             AND EXISTS (
               SELECT 1 FROM zakat_periods p
               WHERE p.id = zakat_mustahiks.period_id
                 AND p.masjid_id = zakat_mustahiks.masjid_id
                 AND p.status = 'open'
             )`,
        ).bind(...bindings),
        c.env.DB.prepare(
          `SELECT ${ZAKAT_MUSTAHIK_COLUMNS}
           FROM zakat_mustahiks
           WHERE id = ? AND masjid_id = ?`,
        ).bind(mustahikId, masjidId),
      ]);

      const updateResult = results[1];
      const updatedRow = (results[2]?.results[0] as ZakatMustahikRow | undefined) ?? null;
      if (updateResult === undefined || updateResult.meta.changes === 0 || updatedRow === null) {
        const recheck = await c.env.DB.prepare(
          `SELECT p.status AS period_status
           FROM zakat_mustahiks m
           JOIN zakat_periods p ON p.id = m.period_id AND p.masjid_id = m.masjid_id
           WHERE m.id = ? AND m.masjid_id = ?`,
        )
          .bind(mustahikId, masjidId)
          .first<{ period_status: SeasonalPeriodStatus }>();
        if (recheck === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Mustahik zakat tidak ditemukan.');
        }
        return errorJson(
          c,
          409,
          'PERIOD_CLOSED',
          'Periode zakat sudah ditutup. Buka kembali periode untuk mengubah mustahik.',
        );
      }

      return okJson(c, toZakatMustahikDto(updatedRow), 200);
    },
  );

  routes.get(
    '/:id/zakat/distributions',
    requireUser,
    requireMasjidRole('ledger:read'),
    async (c) => {
      const masjidId = c.get('masjidId');
      const periodIdRaw = c.req.query('periodId')?.trim() ?? '';

      if (periodIdRaw.length > 0) {
        const period = await c.env.DB.prepare(
          `SELECT id FROM zakat_periods WHERE id = ? AND masjid_id = ?`,
        )
          .bind(periodIdRaw, masjidId)
          .first<{ id: string }>();
        if (period === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
        }
      }

      const rows =
        periodIdRaw.length > 0
          ? await c.env.DB.prepare(
              `SELECT ${ZAKAT_DISTRIBUTION_COLUMNS}
               FROM zakat_distributions
               WHERE masjid_id = ? AND period_id = ?
               ORDER BY date DESC, rowid DESC`,
            )
              .bind(masjidId, periodIdRaw)
              .all<ZakatDistributionRow>()
          : await c.env.DB.prepare(
              `SELECT ${ZAKAT_DISTRIBUTION_COLUMNS}
               FROM zakat_distributions
               WHERE masjid_id = ?
               ORDER BY date DESC, rowid DESC`,
            )
              .bind(masjidId)
              .all<ZakatDistributionRow>();

      return okJson(c, rows.results.map(toZakatDistributionDto), 200);
    },
  );

  routes.post(
    '/:id/zakat/distributions',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const periodId = parseRequiredId(body['periodId'], 'periodId', 'Periode zakat', fieldErrors);
      const mustahikId = parseRequiredId(
        body['mustahikId'],
        'mustahikId',
        'Mustahik zakat',
        fieldErrors,
      );
      const date = parseLocalDateField(body['date'], 'date', 'Tanggal distribusi', fieldErrors);
      const moneyAmount =
        body['moneyAmount'] === undefined
          ? 0
          : parseIntInRange(
              body['moneyAmount'],
              'moneyAmount',
              'Nominal uang distribusi',
              0,
              MAX_RUPIAH,
              fieldErrors,
            );
      const riceGrams =
        body['riceGrams'] === undefined
          ? 0
          : parseIntInRange(
              body['riceGrams'],
              'riceGrams',
              'Berat beras distribusi (gram)',
              0,
              MAX_RICE_GRAMS,
              fieldErrors,
            );
      const status =
        body['status'] === undefined
          ? ('planned' as const)
          : parseEnum(
              body['status'],
              ZAKAT_DISTRIBUTION_STATUSES,
              'status',
              'Status distribusi harus planned atau distributed.',
              fieldErrors,
            );
      const confirmOverDistribution = parseBooleanOptional(
        body['confirmOverDistribution'],
        'confirmOverDistribution',
        'konfirmasi distribusi berlebih',
        fieldErrors,
      );

      if (moneyAmount !== null && riceGrams !== null && moneyAmount === 0 && riceGrams === 0) {
        fieldErrors['moneyAmount'] =
          'Isi minimal salah satu antara nominal uang atau berat beras distribusi.';
      }

      if (
        Object.keys(fieldErrors).length > 0 ||
        periodId === null ||
        mustahikId === null ||
        date === null ||
        moneyAmount === null ||
        riceGrams === null ||
        status === null
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data distribusi zakat tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;

      const checkResults = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, status FROM zakat_periods WHERE id = ? AND masjid_id = ?`,
        ).bind(periodId, masjidId),
        c.env.DB.prepare(
          `SELECT id, period_id FROM zakat_mustahiks WHERE id = ? AND masjid_id = ?`,
        ).bind(mustahikId, masjidId),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(money_amount), 0) AS money, COALESCE(SUM(rice_grams), 0) AS rice
           FROM zakat_receipts
           WHERE masjid_id = ? AND period_id = ?`,
        ).bind(masjidId, periodId),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(money_amount), 0) AS money, COALESCE(SUM(rice_grams), 0) AS rice
           FROM zakat_distributions
           WHERE masjid_id = ? AND period_id = ?`,
        ).bind(masjidId, periodId),
      ]);

      const periodRow =
        (checkResults[0]?.results[0] as { id: string; status: SeasonalPeriodStatus } | undefined) ??
        null;
      if (periodRow === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode zakat tidak ditemukan.');
      }
      if (periodRow.status !== 'open') {
        return errorJson(
          c,
          409,
          'PERIOD_CLOSED',
          'Periode zakat sudah ditutup. Buka kembali periode untuk menyalurkan zakat.',
        );
      }

      const mustahikRow =
        (checkResults[1]?.results[0] as { id: string; period_id: string } | undefined) ?? null;
      if (mustahikRow === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Mustahik zakat tidak ditemukan.');
      }
      if (mustahikRow.period_id !== periodId) {
        return errorJson(
          c,
          400,
          'INVALID_REFERENCE',
          'Mustahik tidak terdaftar pada periode zakat yang dipilih.',
          { fieldErrors: { mustahikId: 'Mustahik bukan milik periode zakat ini.' } },
        );
      }

      const collected = (checkResults[2]?.results[0] as { money: number; rice: number } | undefined) ?? {
        money: 0,
        rice: 0,
      };
      const existingDist = (checkResults[3]?.results[0] as
        | { money: number; rice: number }
        | undefined) ?? { money: 0, rice: 0 };

      const moneyExcess = existingDist.money + moneyAmount - collected.money;
      const riceExcess = existingDist.rice + riceGrams - collected.rice;
      const isOverDistributed = moneyExcess > 0 || riceExcess > 0;

      if (isOverDistributed && !confirmOverDistribution) {
        return overDistributionError(c, moneyExcess, riceExcess);
      }

      const distributionId = newId();
      const nowIso = new Date().toISOString();
      const distributedAt = status === 'distributed' ? nowIso : null;
      const row: ZakatDistributionRow = {
        id: distributionId,
        masjid_id: masjidId,
        period_id: periodId,
        mustahik_id: mustahikId,
        date,
        money_amount: moneyAmount,
        rice_grams: riceGrams,
        status,
        distributed_at: distributedAt,
        actor_user_id: actorUserId,
      };

      const skipGuardFlag = confirmOverDistribution ? 1 : 0;
      const auditReason = confirmOverDistribution
        ? 'Konfirmasi distribusi melebihi penerimaan zakat.'
        : '';

      const writeResults = await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO zakat_distributions (
             id, masjid_id, period_id, mustahik_id, date, money_amount,
             rice_grams, status, distributed_at, actor_user_id
           )
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM zakat_periods WHERE id = ? AND masjid_id = ? AND status = 'open'
           )
           AND EXISTS (
             SELECT 1 FROM zakat_mustahiks WHERE id = ? AND masjid_id = ? AND period_id = ?
           )
           AND (
             ? = 1
             OR (
               (SELECT COALESCE(SUM(money_amount), 0) FROM zakat_distributions WHERE masjid_id = ? AND period_id = ?) + ?
               <= (SELECT COALESCE(SUM(money_amount), 0) FROM zakat_receipts WHERE masjid_id = ? AND period_id = ?)
               AND
               (SELECT COALESCE(SUM(rice_grams), 0) FROM zakat_distributions WHERE masjid_id = ? AND period_id = ?) + ?
               <= (SELECT COALESCE(SUM(rice_grams), 0) FROM zakat_receipts WHERE masjid_id = ? AND period_id = ?)
             )
           )`,
        ).bind(
          row.id,
          row.masjid_id,
          row.period_id,
          row.mustahik_id,
          row.date,
          row.money_amount,
          row.rice_grams,
          row.status,
          row.distributed_at,
          row.actor_user_id,
          periodId,
          masjidId,
          mustahikId,
          masjidId,
          periodId,
          skipGuardFlag,
          masjidId,
          periodId,
          moneyAmount,
          masjidId,
          periodId,
          masjidId,
          periodId,
          riceGrams,
          masjidId,
          periodId,
        ),
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'zakat',
          action: 'create_zakat_distribution',
          entityId: distributionId,
          reason: auditReason,
          createdAt: nowIso,
          existsClause: 'SELECT 1 FROM zakat_distributions WHERE id = ? AND masjid_id = ?',
          existsBindings: [distributionId, masjidId],
        }),
      ]);

      const insertResult = writeResults[0];
      if (insertResult === undefined || insertResult.meta.changes === 0) {
        return resolveZakatDistributionWriteFailure(c, masjidId, periodId, moneyAmount, riceGrams);
      }

      return okJson(c, toZakatDistributionDto(row), 201);
    },
  );

  routes.patch(
    '/:id/zakat/distributions/:distributionId',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const distributionId = c.req.param('distributionId').trim();
      if (distributionId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Distribusi zakat tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      let datePatch: LocalDate | undefined;
      let moneyPatch: number | undefined;
      let ricePatch: number | undefined;
      let statusPatch: ZakatDistributionStatus | undefined;

      if (body['date'] !== undefined) {
        const date = parseLocalDateField(body['date'], 'date', 'Tanggal distribusi', fieldErrors);
        if (date !== null) datePatch = date;
      }

      if (body['moneyAmount'] !== undefined) {
        const money = parseIntInRange(
          body['moneyAmount'],
          'moneyAmount',
          'Nominal uang distribusi',
          0,
          MAX_RUPIAH,
          fieldErrors,
        );
        if (money !== null) moneyPatch = money;
      }

      if (body['riceGrams'] !== undefined) {
        const rice = parseIntInRange(
          body['riceGrams'],
          'riceGrams',
          'Berat beras distribusi (gram)',
          0,
          MAX_RICE_GRAMS,
          fieldErrors,
        );
        if (rice !== null) ricePatch = rice;
      }

      if (body['status'] !== undefined) {
        const status = parseEnum(
          body['status'],
          ZAKAT_DISTRIBUTION_STATUSES,
          'status',
          'Status distribusi harus planned atau distributed.',
          fieldErrors,
        );
        if (status !== null) statusPatch = status;
      }

      const confirmOverDistribution = parseBooleanOptional(
        body['confirmOverDistribution'],
        'confirmOverDistribution',
        'konfirmasi distribusi berlebih',
        fieldErrors,
      );

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan distribusi zakat tidak valid.', {
          fieldErrors,
        });
      }

      if (
        datePatch === undefined &&
        moneyPatch === undefined &&
        ricePatch === undefined &&
        statusPatch === undefined
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;

      const existing = await c.env.DB.prepare(
        `SELECT d.*, p.status AS period_status
         FROM zakat_distributions d
         JOIN zakat_periods p ON p.id = d.period_id AND p.masjid_id = d.masjid_id
         WHERE d.id = ? AND d.masjid_id = ?`,
      )
        .bind(distributionId, masjidId)
        .first<ZakatDistributionRow & { period_status: SeasonalPeriodStatus }>();

      if (existing === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Distribusi zakat tidak ditemukan.');
      }
      if (existing.period_status !== 'open') {
        return errorJson(
          c,
          409,
          'PERIOD_CLOSED',
          'Periode zakat sudah ditutup. Buka kembali periode untuk mengubah distribusi.',
        );
      }

      const nextMoney = moneyPatch ?? existing.money_amount;
      const nextRice = ricePatch ?? existing.rice_grams;
      const nextStatus = statusPatch ?? existing.status;

      if (nextMoney === 0 && nextRice === 0) {
        return errorJson(
          c,
          400,
          'VALIDATION_ERROR',
          'Nominal uang dan berat beras distribusi tidak boleh keduanya nol.',
          {
            fieldErrors: {
              moneyAmount: 'Minimal salah satu nominal uang atau berat beras harus lebih dari 0.',
            },
          },
        );
      }

      const isIncreasingAmount =
        nextMoney > existing.money_amount || nextRice > existing.rice_grams;
      const isConfirmingDistribution =
        existing.status === 'planned' && nextStatus === 'distributed';
      const needsOverDistCheck = isIncreasingAmount || isConfirmingDistribution;

      const sumResults = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(money_amount), 0) AS money, COALESCE(SUM(rice_grams), 0) AS rice
           FROM zakat_receipts
           WHERE masjid_id = ? AND period_id = ?`,
        ).bind(masjidId, existing.period_id),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(money_amount), 0) AS money, COALESCE(SUM(rice_grams), 0) AS rice
           FROM zakat_distributions
           WHERE masjid_id = ? AND period_id = ? AND id != ?`,
        ).bind(masjidId, existing.period_id, distributionId),
      ]);

      const collected = (sumResults[0]?.results[0] as { money: number; rice: number } | undefined) ?? {
        money: 0,
        rice: 0,
      };
      const otherDist = (sumResults[1]?.results[0] as
        | { money: number; rice: number }
        | undefined) ?? { money: 0, rice: 0 };

      const moneyExcess = otherDist.money + nextMoney - collected.money;
      const riceExcess = otherDist.rice + nextRice - collected.rice;

      if (needsOverDistCheck && (moneyExcess > 0 || riceExcess > 0) && !confirmOverDistribution) {
        return overDistributionError(c, moneyExcess, riceExcess);
      }

      const nowIso = new Date().toISOString();
      const assignments: string[] = ['actor_user_id = ?'];
      const bindings: unknown[] = [actorUserId];

      if (datePatch !== undefined) {
        assignments.push('date = ?');
        bindings.push(datePatch);
      }
      if (moneyPatch !== undefined) {
        assignments.push('money_amount = ?');
        bindings.push(moneyPatch);
      }
      if (ricePatch !== undefined) {
        assignments.push('rice_grams = ?');
        bindings.push(ricePatch);
      }
      if (statusPatch !== undefined) {
        assignments.push('status = ?');
        bindings.push(statusPatch);
        assignments.push('distributed_at = ?');
        bindings.push(statusPatch === 'distributed' ? (existing.distributed_at ?? nowIso) : null);
      }

      const skipGuardFlag = !needsOverDistCheck || confirmOverDistribution ? 1 : 0;
      const auditReason = confirmOverDistribution
        ? 'Konfirmasi distribusi melebihi penerimaan zakat.'
        : '';

      const guardBindings = [
        skipGuardFlag,
        nextMoney,
        nextRice,
      ];

      const results = await c.env.DB.batch([
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'zakat',
          action: 'update_zakat_distribution',
          entityId: distributionId,
          reason: auditReason,
          createdAt: nowIso,
          existsClause: `SELECT 1 FROM zakat_distributions d
                         JOIN zakat_periods p ON p.id = d.period_id AND p.masjid_id = d.masjid_id
                         WHERE d.id = ? AND d.masjid_id = ? AND p.status = 'open'
                         AND (
                           ? = 1
                           OR (
                             (SELECT COALESCE(SUM(money_amount), 0) FROM zakat_distributions WHERE masjid_id = d.masjid_id AND period_id = d.period_id AND id != d.id) + ?
                             <= (SELECT COALESCE(SUM(money_amount), 0) FROM zakat_receipts WHERE masjid_id = d.masjid_id AND period_id = d.period_id)
                             AND
                             (SELECT COALESCE(SUM(rice_grams), 0) FROM zakat_distributions WHERE masjid_id = d.masjid_id AND period_id = d.period_id AND id != d.id) + ?
                             <= (SELECT COALESCE(SUM(rice_grams), 0) FROM zakat_receipts WHERE masjid_id = d.masjid_id AND period_id = d.period_id)
                           )
                         )`,
          existsBindings: [distributionId, masjidId, ...guardBindings],
        }),
        c.env.DB.prepare(
          `UPDATE zakat_distributions
           SET ${assignments.join(', ')}
           WHERE id = ? AND masjid_id = ?
             AND EXISTS (
               SELECT 1 FROM zakat_periods p
               WHERE p.id = zakat_distributions.period_id
                 AND p.masjid_id = zakat_distributions.masjid_id
                 AND p.status = 'open'
             )
             AND (
               ? = 1
               OR (
                 (SELECT COALESCE(SUM(money_amount), 0) FROM zakat_distributions zd WHERE zd.masjid_id = zakat_distributions.masjid_id AND zd.period_id = zakat_distributions.period_id AND zd.id != zakat_distributions.id) + ?
                 <= (SELECT COALESCE(SUM(money_amount), 0) FROM zakat_receipts zr WHERE zr.masjid_id = zakat_distributions.masjid_id AND zr.period_id = zakat_distributions.period_id)
                 AND
                 (SELECT COALESCE(SUM(rice_grams), 0) FROM zakat_distributions zd WHERE zd.masjid_id = zakat_distributions.masjid_id AND zd.period_id = zakat_distributions.period_id AND zd.id != zakat_distributions.id) + ?
                 <= (SELECT COALESCE(SUM(rice_grams), 0) FROM zakat_receipts zr WHERE zr.masjid_id = zakat_distributions.masjid_id AND zr.period_id = zakat_distributions.period_id)
               )
             )`,
        ).bind(...bindings, distributionId, masjidId, ...guardBindings),
        c.env.DB.prepare(
          `SELECT ${ZAKAT_DISTRIBUTION_COLUMNS}
           FROM zakat_distributions
           WHERE id = ? AND masjid_id = ?`,
        ).bind(distributionId, masjidId),
      ]);

      const updateResult = results[1];
      const updatedRow = (results[2]?.results[0] as ZakatDistributionRow | undefined) ?? null;
      if (updateResult === undefined || updateResult.meta.changes === 0 || updatedRow === null) {
        return resolveZakatDistributionWriteFailure(
          c,
          masjidId,
          existing.period_id,
          nextMoney,
          nextRice,
          distributionId,
        );
      }

      return okJson(c, toZakatDistributionDto(updatedRow), 200);
    },
  );

  // =========================================================================
  // B. Kurban (/qurban/*)
  // =========================================================================

  routes.get('/:id/qurban/periods', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const periods = await loadQurbanPeriodsWithSummary(c.env.DB, masjidId);
    return okJson(c, periods, 200);
  });

  routes.post(
    '/:id/qurban/periods',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const title = parseRequiredText(
        body['title'],
        'title',
        'Judul periode kurban',
        TITLE_MAX,
        fieldErrors,
      );
      const year = parseIntInRange(
        body['year'],
        'year',
        'Tahun periode',
        YEAR_MIN,
        YEAR_MAX,
        fieldErrors,
      );

      if (Object.keys(fieldErrors).length > 0 || title === null || year === null) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data periode kurban tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const periodId = newId();
      const createdAt = new Date().toISOString();
      const row: QurbanPeriodRow = {
        id: periodId,
        masjid_id: masjidId,
        title,
        year,
        status: 'open',
        created_at: createdAt,
      };

      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO qurban_periods (id, masjid_id, title, year, status, created_at)
           VALUES (?, ?, ?, ?, 'open', ?)`,
        ).bind(row.id, row.masjid_id, row.title, row.year, row.created_at),
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'qurban',
          action: 'create_qurban_period',
          entityId: periodId,
          createdAt,
          existsClause: 'SELECT 1 FROM qurban_periods WHERE id = ? AND masjid_id = ?',
          existsBindings: [periodId, masjidId],
        }),
      ]);

      const response: QurbanPeriodWithSummaryDto = {
        ...toQurbanPeriodDto(row),
        summary: summarizeQurbanPeriod([], [], []),
      };
      return okJson(c, response, 201);
    },
  );

  routes.patch(
    '/:id/qurban/periods/:periodId',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const periodId = c.req.param('periodId').trim();
      if (periodId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode kurban tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const assignments: string[] = [];
      const bindings: unknown[] = [];

      if (body['title'] !== undefined) {
        const title = parseRequiredText(
          body['title'],
          'title',
          'Judul periode kurban',
          TITLE_MAX,
          fieldErrors,
        );
        if (title !== null) {
          assignments.push('title = ?');
          bindings.push(title);
        }
      }

      if (body['year'] !== undefined) {
        const year = parseIntInRange(
          body['year'],
          'year',
          'Tahun periode',
          YEAR_MIN,
          YEAR_MAX,
          fieldErrors,
        );
        if (year !== null) {
          assignments.push('year = ?');
          bindings.push(year);
        }
      }

      if (body['status'] !== undefined) {
        const status = parseEnum(
          body['status'],
          SEASONAL_PERIOD_STATUSES,
          'status',
          'Status periode harus open atau closed.',
          fieldErrors,
        );
        if (status !== null) {
          assignments.push('status = ?');
          bindings.push(status);
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan periode kurban tidak valid.', {
          fieldErrors,
        });
      }

      if (assignments.length === 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const nowIso = new Date().toISOString();
      bindings.push(periodId, masjidId);

      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE qurban_periods SET ${assignments.join(', ')} WHERE id = ? AND masjid_id = ?`,
        ).bind(...bindings),
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'qurban',
          action: 'update_qurban_period',
          entityId: periodId,
          createdAt: nowIso,
          existsClause: 'SELECT 1 FROM qurban_periods WHERE id = ? AND masjid_id = ?',
          existsBindings: [periodId, masjidId],
        }),
      ]);

      const updateResult = results[0];
      if (updateResult === undefined || updateResult.meta.changes === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode kurban tidak ditemukan.');
      }

      const updatedPeriods = await loadQurbanPeriodsWithSummary(c.env.DB, masjidId, periodId);
      const updated = updatedPeriods[0];
      if (updated === undefined) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode kurban tidak ditemukan.');
      }
      return okJson(c, updated, 200);
    },
  );

  routes.get('/:id/qurban/animals', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjidId = c.get('masjidId');
    const periodIdRaw = c.req.query('periodId')?.trim() ?? '';

    if (periodIdRaw.length > 0) {
      const period = await c.env.DB.prepare(
        `SELECT id FROM qurban_periods WHERE id = ? AND masjid_id = ?`,
      )
        .bind(periodIdRaw, masjidId)
        .first<{ id: string }>();
      if (period === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Periode kurban tidak ditemukan.');
      }
    }

    const animals = await loadQurbanAnimalsWithParticipants(
      c.env.DB,
      masjidId,
      periodIdRaw.length > 0 ? { periodId: periodIdRaw } : {},
    );
    return okJson(c, animals, 200);
  });

  routes.post(
    '/:id/qurban/animals',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const periodId = parseRequiredId(body['periodId'], 'periodId', 'Periode kurban', fieldErrors);
      const code = parseRequiredText(
        body['code'],
        'code',
        'Kode hewan kurban',
        CODE_MAX,
        fieldErrors,
      );
      const species = parseEnum(
        body['species'],
        QURBAN_SPECIES,
        'species',
        'Jenis hewan kurban harus cow, goat, atau sheep.',
        fieldErrors,
      );
      const maxShares =
        species === null ? null : validateMaxSharesForSpecies(species, body['maxShares'], fieldErrors);
      const pricePerShare =
        body['pricePerShare'] === undefined
          ? 0
          : parseIntInRange(
              body['pricePerShare'],
              'pricePerShare',
              'Harga per bagian',
              0,
              MAX_RUPIAH,
              fieldErrors,
            );
      const notes =
        body['notes'] === undefined
          ? ''
          : parseOptionalText(body['notes'], 'notes', 'Catatan hewan', NOTES_MAX, true, fieldErrors);

      if (
        Object.keys(fieldErrors).length > 0 ||
        periodId === null ||
        code === null ||
        species === null ||
        maxShares === null ||
        pricePerShare === null ||
        notes === null
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data hewan kurban tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const periodError = await resolveQurbanPeriodForWrite(c, masjidId, periodId);
      if (periodError !== null) return periodError;

      const animalId = newId();
      const createdAt = new Date().toISOString();
      const row: QurbanAnimalRow = {
        id: animalId,
        masjid_id: masjidId,
        period_id: periodId,
        code,
        species,
        max_shares: maxShares,
        price_per_share: pricePerShare,
        status: 'open',
        notes,
      };

      let writeResults: D1Result[];
      try {
        writeResults = await c.env.DB.batch([
          c.env.DB.prepare(
            `INSERT INTO qurban_animals (
               id, masjid_id, period_id, code, species, max_shares, price_per_share, status, notes
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, 'open', ?
             WHERE EXISTS (
               SELECT 1 FROM qurban_periods WHERE id = ? AND masjid_id = ? AND status = 'open'
             )`,
          ).bind(
            row.id,
            row.masjid_id,
            row.period_id,
            row.code,
            row.species,
            row.max_shares,
            row.price_per_share,
            row.notes,
            periodId,
            masjidId,
          ),
          buildAuditInsert(c.env.DB, {
            masjidId,
            actorUserId,
            module: 'qurban',
            action: 'create_qurban_animal',
            entityId: animalId,
            createdAt,
            existsClause: 'SELECT 1 FROM qurban_animals WHERE id = ? AND masjid_id = ?',
            existsBindings: [animalId, masjidId],
          }),
        ]);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return errorJson(
            c,
            409,
            'CONFLICT',
            'Kode hewan kurban sudah digunakan pada periode ini.',
            { fieldErrors: { code: 'Kode hewan kurban sudah dipakai pada periode ini.' } },
          );
        }
        throw err;
      }

      const insertResult = writeResults[0];
      if (insertResult === undefined || insertResult.meta.changes === 0) {
        const guard = await resolveQurbanPeriodForWrite(c, masjidId, periodId);
        if (guard !== null) return guard;
        return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyimpan hewan kurban.');
      }

      const response: QurbanAnimalWithParticipantsDto = {
        ...toQurbanAnimalDto(row),
        participantCount: 0,
        participants: [],
      };
      return okJson(c, response, 201);
    },
  );

  routes.patch(
    '/:id/qurban/animals/:animalId',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const animalId = c.req.param('animalId').trim();
      if (animalId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Hewan kurban tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;

      const existing = await c.env.DB.prepare(
        `SELECT a.*, p.status AS period_status,
                (SELECT COUNT(*) FROM qurban_participants qp WHERE qp.animal_id = a.id AND qp.masjid_id = a.masjid_id) AS participant_count
         FROM qurban_animals a
         JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
         WHERE a.id = ? AND a.masjid_id = ?`,
      )
        .bind(animalId, masjidId)
        .first<QurbanAnimalRow & { period_status: SeasonalPeriodStatus; participant_count: number }>();

      if (existing === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Hewan kurban tidak ditemukan.');
      }
      if (existing.period_status !== 'open') {
        return errorJson(
          c,
          409,
          'PERIOD_CLOSED',
          'Periode kurban sudah ditutup. Buka kembali periode untuk mengubah data hewan.',
        );
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const assignments: string[] = [];
      const bindings: unknown[] = [];

      let codePatch: string | undefined;
      let maxSharesPatch: number | undefined;
      let pricePatch: number | undefined;
      let statusPatch: QurbanAnimalStatus | undefined;
      let notesPatch: string | undefined;

      if (body['code'] !== undefined) {
        const code = parseRequiredText(
          body['code'],
          'code',
          'Kode hewan kurban',
          CODE_MAX,
          fieldErrors,
        );
        if (code !== null) codePatch = code;
      }

      if (body['maxShares'] !== undefined) {
        const maxShares = validateMaxSharesForSpecies(
          existing.species,
          body['maxShares'],
          fieldErrors,
        );
        if (maxShares !== null) maxSharesPatch = maxShares;
      }

      if (body['pricePerShare'] !== undefined) {
        const price = parseIntInRange(
          body['pricePerShare'],
          'pricePerShare',
          'Harga per bagian',
          0,
          MAX_RUPIAH,
          fieldErrors,
        );
        if (price !== null) pricePatch = price;
      }

      if (body['status'] !== undefined) {
        const status = parseEnum(
          body['status'],
          QURBAN_ANIMAL_STATUSES,
          'status',
          'Status hewan kurban harus open, full, slaughtered, atau distributed.',
          fieldErrors,
        );
        if (status !== null) statusPatch = status;
      }

      if (body['notes'] !== undefined) {
        const notes = parseOptionalText(
          body['notes'],
          'notes',
          'Catatan hewan',
          NOTES_MAX,
          false,
          fieldErrors,
        );
        if (notes !== null) notesPatch = notes;
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan hewan kurban tidak valid.', {
          fieldErrors,
        });
      }

      if (
        codePatch === undefined &&
        maxSharesPatch === undefined &&
        pricePatch === undefined &&
        statusPatch === undefined &&
        notesPatch === undefined
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const nextMaxShares = maxSharesPatch ?? existing.max_shares;
      if (maxSharesPatch !== undefined && maxSharesPatch < existing.participant_count) {
        return errorJson(
          c,
          400,
          'VALIDATION_ERROR',
          `Kuota peserta tidak boleh kurang dari jumlah peserta saat ini (${String(existing.participant_count)}).`,
          {
            fieldErrors: {
              maxShares: 'Kuota lebih kecil dari jumlah peserta yang sudah terdaftar.',
            },
          },
        );
      }

      if (statusPatch === 'open' && existing.participant_count >= nextMaxShares) {
        return errorJson(
          c,
          409,
          'ANIMAL_FULL',
          'Kuota peserta hewan kurban sudah penuh sehingga status tidak dapat dibuka kembali.',
        );
      }

      if (codePatch !== undefined) {
        assignments.push('code = ?');
        bindings.push(codePatch);
      }
      if (maxSharesPatch !== undefined) {
        assignments.push('max_shares = ?');
        bindings.push(maxSharesPatch);
      }
      if (pricePatch !== undefined) {
        assignments.push('price_per_share = ?');
        bindings.push(pricePatch);
      }

      if (statusPatch !== undefined) {
        assignments.push('status = ?');
        bindings.push(statusPatch);
      } else {
        // Compute automatic open/full sync atomically in SQL against committed participant count.
        assignments.push(
          `status = CASE
             WHEN status IN ('open', 'full') THEN
               CASE
                 WHEN (
                   SELECT COUNT(*) FROM qurban_participants qp
                   WHERE qp.animal_id = qurban_animals.id
                     AND qp.masjid_id = qurban_animals.masjid_id
                 ) >= ? THEN 'full'
                 ELSE 'open'
               END
             ELSE status
           END`,
        );
        bindings.push(nextMaxShares);
      }

      if (notesPatch !== undefined) {
        assignments.push('notes = ?');
        bindings.push(notesPatch);
      }

      const requiresOpenSlot = statusPatch === 'open' ? 1 : 0;
      const nowIso = new Date().toISOString();
      bindings.push(animalId, masjidId, nextMaxShares, requiresOpenSlot, nextMaxShares);

      let writeResults: D1Result[];
      try {
        writeResults = await c.env.DB.batch([
          buildAuditInsert(c.env.DB, {
            masjidId,
            actorUserId,
            module: 'qurban',
            action: 'update_qurban_animal',
            entityId: animalId,
            createdAt: nowIso,
            existsClause: `SELECT 1 FROM qurban_animals a
                           JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
                           WHERE a.id = ? AND a.masjid_id = ? AND p.status = 'open'
                             AND (SELECT COUNT(*) FROM qurban_participants qp WHERE qp.animal_id = a.id AND qp.masjid_id = a.masjid_id) <= ?
                             AND (? = 0 OR (SELECT COUNT(*) FROM qurban_participants qp WHERE qp.animal_id = a.id AND qp.masjid_id = a.masjid_id) < ?)`,
            existsBindings: [animalId, masjidId, nextMaxShares, requiresOpenSlot, nextMaxShares],
          }),
          c.env.DB.prepare(
            `UPDATE qurban_animals
             SET ${assignments.join(', ')}
             WHERE id = ? AND masjid_id = ?
               AND EXISTS (
                 SELECT 1 FROM qurban_periods p
                 WHERE p.id = qurban_animals.period_id
                   AND p.masjid_id = qurban_animals.masjid_id
                   AND p.status = 'open'
               )
               AND (
                 SELECT COUNT(*) FROM qurban_participants qp
                 WHERE qp.animal_id = qurban_animals.id
                   AND qp.masjid_id = qurban_animals.masjid_id
               ) <= ?
               AND (
                 ? = 0
                 OR (
                   SELECT COUNT(*) FROM qurban_participants qp
                   WHERE qp.animal_id = qurban_animals.id
                     AND qp.masjid_id = qurban_animals.masjid_id
                 ) < ?
               )`,
          ).bind(...bindings),
          c.env.DB.prepare(
            `SELECT ${QURBAN_ANIMAL_COLUMNS}
             FROM qurban_animals
             WHERE id = ? AND masjid_id = ?`,
          ).bind(animalId, masjidId),
          c.env.DB.prepare(
            `SELECT ${QURBAN_PARTICIPANT_COLUMNS}
             FROM qurban_participants
             WHERE masjid_id = ? AND animal_id = ?
             ORDER BY created_at ASC, rowid ASC`,
          ).bind(masjidId, animalId),
        ]);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return errorJson(
            c,
            409,
            'CONFLICT',
            'Kode hewan kurban sudah digunakan pada periode ini.',
            { fieldErrors: { code: 'Kode hewan kurban sudah dipakai pada periode ini.' } },
          );
        }
        throw err;
      }

      const updateResult = writeResults[1];
      const updatedAnimalRow = (writeResults[2]?.results[0] as QurbanAnimalRow | undefined) ?? null;
      if (
        updateResult === undefined ||
        updateResult.meta.changes === 0 ||
        updatedAnimalRow === null
      ) {
        const recheck = await c.env.DB.prepare(
          `SELECT p.status AS period_status,
                  (SELECT COUNT(*) FROM qurban_participants qp WHERE qp.animal_id = a.id AND qp.masjid_id = a.masjid_id) AS participant_count
           FROM qurban_animals a
           JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
           WHERE a.id = ? AND a.masjid_id = ?`,
        )
          .bind(animalId, masjidId)
          .first<{ period_status: SeasonalPeriodStatus; participant_count: number }>();

        if (recheck === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Hewan kurban tidak ditemukan.');
        }
        if (recheck.period_status !== 'open') {
          return errorJson(
            c,
            409,
            'PERIOD_CLOSED',
            'Periode kurban sudah ditutup. Buka kembali periode untuk mengubah data hewan.',
          );
        }
        if (recheck.participant_count > nextMaxShares) {
          return errorJson(
            c,
            400,
            'VALIDATION_ERROR',
            'Kuota peserta tidak boleh kurang dari jumlah peserta yang sudah terdaftar.',
            { fieldErrors: { maxShares: 'Kuota lebih kecil dari jumlah peserta saat ini.' } },
          );
        }
        if (statusPatch === 'open' && recheck.participant_count >= nextMaxShares) {
          return errorJson(
            c,
            409,
            'ANIMAL_FULL',
            'Kuota peserta hewan kurban sudah penuh sehingga status tidak dapat dibuka kembali.',
          );
        }
        return errorJson(c, 409, 'CONFLICT', 'Gagal memperbarui data hewan kurban.');
      }

      const participantRows = (writeResults[3]?.results ?? []) as QurbanParticipantRow[];
      const participants = participantRows.map(toQurbanParticipantDto);
      const updated: QurbanAnimalWithParticipantsDto = {
        ...toQurbanAnimalDto(updatedAnimalRow),
        participantCount: participants.length,
        participants,
      };
      return okJson(c, updated, 200);
    },
  );

  routes.post(
    '/:id/qurban/participants',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const animalId = parseRequiredId(body['animalId'], 'animalId', 'Hewan kurban', fieldErrors);
      const participantName = parseRequiredText(
        body['participantName'],
        'participantName',
        'Nama peserta kurban',
        PERSON_NAME_MAX,
        fieldErrors,
      );
      const onBehalfOf =
        body['onBehalfOf'] === undefined
          ? ''
          : parseOptionalText(
              body['onBehalfOf'],
              'onBehalfOf',
              'Atas nama',
              PERSON_NAME_MAX,
              true,
              fieldErrors,
            );
      const paidAmount =
        body['paidAmount'] === undefined
          ? 0
          : parseIntInRange(
              body['paidAmount'],
              'paidAmount',
              'Nominal setoran',
              0,
              MAX_RUPIAH,
              fieldErrors,
            );
      const paymentStatus =
        body['paymentStatus'] === undefined
          ? ('unpaid' as const)
          : parseEnum(
              body['paymentStatus'],
              QURBAN_PAYMENT_STATUSES,
              'paymentStatus',
              'Status pembayaran harus unpaid, partial, atau paid.',
              fieldErrors,
            );

      if (
        Object.keys(fieldErrors).length > 0 ||
        animalId === null ||
        participantName === null ||
        onBehalfOf === null ||
        paidAmount === null ||
        paymentStatus === null
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data peserta kurban tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const participantId = newId();
      const createdAt = new Date().toISOString();

      const row: QurbanParticipantRow = {
        id: participantId,
        masjid_id: masjidId,
        animal_id: animalId,
        participant_name: participantName,
        on_behalf_of: onBehalfOf,
        paid_amount: paidAmount,
        payment_status: paymentStatus,
        created_at: createdAt,
      };

      // Atomic share-cap guard inside D1 batch so parallel requests on the last remaining
      // share can strictly insert at most 1 participant without exceeding a.max_shares.
      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO qurban_participants (
             id, masjid_id, animal_id, participant_name, on_behalf_of,
             paid_amount, payment_status, created_at
           )
           SELECT ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1
             FROM qurban_animals a
             JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
             WHERE a.id = ?
               AND a.masjid_id = ?
               AND p.status = 'open'
               AND a.status IN ('open', 'full')
               AND (
                 SELECT COUNT(*)
                 FROM qurban_participants qp
                 WHERE qp.animal_id = a.id AND qp.masjid_id = a.masjid_id
               ) < a.max_shares
           )`,
        ).bind(
          row.id,
          row.masjid_id,
          row.animal_id,
          row.participant_name,
          row.on_behalf_of,
          row.paid_amount,
          row.payment_status,
          row.created_at,
          animalId,
          masjidId,
        ),
        c.env.DB.prepare(
          `UPDATE qurban_animals
           SET status = 'full'
           WHERE id = ?
             AND masjid_id = ?
             AND status = 'open'
             AND (
               SELECT COUNT(*)
               FROM qurban_participants qp
               WHERE qp.animal_id = qurban_animals.id
                 AND qp.masjid_id = qurban_animals.masjid_id
             ) >= max_shares`,
        ).bind(animalId, masjidId),
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'qurban',
          action: 'create_qurban_participant',
          entityId: participantId,
          createdAt,
          existsClause: 'SELECT 1 FROM qurban_participants WHERE id = ? AND masjid_id = ?',
          existsBindings: [participantId, masjidId],
        }),
      ]);

      const insertResult = results[0];
      if (insertResult === undefined || insertResult.meta.changes === 0) {
        const state = await c.env.DB.prepare(
          `SELECT a.status AS animal_status, a.max_shares, p.status AS period_status,
                  (SELECT COUNT(*) FROM qurban_participants qp WHERE qp.animal_id = a.id AND qp.masjid_id = a.masjid_id) AS participant_count
           FROM qurban_animals a
           JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
           WHERE a.id = ? AND a.masjid_id = ?`,
        )
          .bind(animalId, masjidId)
          .first<{
            animal_status: QurbanAnimalStatus;
            max_shares: number;
            period_status: SeasonalPeriodStatus;
            participant_count: number;
          }>();

        if (state === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Hewan kurban tidak ditemukan.');
        }
        if (state.period_status !== 'open') {
          return errorJson(
            c,
            409,
            'PERIOD_CLOSED',
            'Periode kurban sudah ditutup. Buka kembali periode untuk menambah peserta.',
          );
        }
        if (state.animal_status !== 'open' && state.animal_status !== 'full') {
          return errorJson(
            c,
            409,
            'CONFLICT',
            'Hewan kurban sudah disembelih atau disalurkan sehingga tidak dapat menerima peserta baru.',
          );
        }
        if (state.participant_count >= state.max_shares) {
          return errorJson(
            c,
            409,
            'ANIMAL_FULL',
            'Kuota peserta hewan kurban ini sudah penuh.',
            { fieldErrors: { animalId: 'Kuota peserta hewan kurban sudah penuh.' } },
          );
        }
        return errorJson(c, 409, 'CONFLICT', 'Gagal menambahkan peserta kurban.');
      }

      return okJson(c, toQurbanParticipantDto(row), 201);
    },
  );

  routes.patch(
    '/:id/qurban/participants/:participantId',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const participantId = c.req.param('participantId').trim();
      if (participantId.length === 0) {
        return errorJson(c, 404, 'NOT_FOUND', 'Peserta kurban tidak ditemukan.');
      }

      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const assignments: string[] = [];
      const bindings: unknown[] = [];

      if (body['participantName'] !== undefined) {
        const participantName = parseRequiredText(
          body['participantName'],
          'participantName',
          'Nama peserta kurban',
          PERSON_NAME_MAX,
          fieldErrors,
        );
        if (participantName !== null) {
          assignments.push('participant_name = ?');
          bindings.push(participantName);
        }
      }

      if (body['onBehalfOf'] !== undefined) {
        const onBehalfOf = parseOptionalText(
          body['onBehalfOf'],
          'onBehalfOf',
          'Atas nama',
          PERSON_NAME_MAX,
          false,
          fieldErrors,
        );
        if (onBehalfOf !== null) {
          assignments.push('on_behalf_of = ?');
          bindings.push(onBehalfOf);
        }
      }

      if (body['paidAmount'] !== undefined) {
        const paidAmount = parseIntInRange(
          body['paidAmount'],
          'paidAmount',
          'Nominal setoran',
          0,
          MAX_RUPIAH,
          fieldErrors,
        );
        if (paidAmount !== null) {
          assignments.push('paid_amount = ?');
          bindings.push(paidAmount);
        }
      }

      if (body['paymentStatus'] !== undefined) {
        const paymentStatus = parseEnum(
          body['paymentStatus'],
          QURBAN_PAYMENT_STATUSES,
          'paymentStatus',
          'Status pembayaran harus unpaid, partial, atau paid.',
          fieldErrors,
        );
        if (paymentStatus !== null) {
          assignments.push('payment_status = ?');
          bindings.push(paymentStatus);
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan peserta kurban tidak valid.', {
          fieldErrors,
        });
      }

      if (assignments.length === 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;

      const existing = await c.env.DB.prepare(
        `SELECT qp.id, p.status AS period_status
         FROM qurban_participants qp
         JOIN qurban_animals a ON a.id = qp.animal_id AND a.masjid_id = qp.masjid_id
         JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
         WHERE qp.id = ? AND qp.masjid_id = ?`,
      )
        .bind(participantId, masjidId)
        .first<{ id: string; period_status: SeasonalPeriodStatus }>();

      if (existing === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Peserta kurban tidak ditemukan.');
      }
      if (existing.period_status !== 'open') {
        return errorJson(
          c,
          409,
          'PERIOD_CLOSED',
          'Periode kurban sudah ditutup. Buka kembali periode untuk mengubah peserta.',
        );
      }

      const nowIso = new Date().toISOString();
      bindings.push(participantId, masjidId);

      const results = await c.env.DB.batch([
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'qurban',
          action: 'update_qurban_participant',
          entityId: participantId,
          createdAt: nowIso,
          existsClause: `SELECT 1 FROM qurban_participants qp
                         JOIN qurban_animals a ON a.id = qp.animal_id AND a.masjid_id = qp.masjid_id
                         JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
                         WHERE qp.id = ? AND qp.masjid_id = ? AND p.status = 'open'`,
          existsBindings: [participantId, masjidId],
        }),
        c.env.DB.prepare(
          `UPDATE qurban_participants
           SET ${assignments.join(', ')}
           WHERE id = ? AND masjid_id = ?
             AND EXISTS (
               SELECT 1 FROM qurban_animals a
               JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
               WHERE a.id = qurban_participants.animal_id
                 AND a.masjid_id = qurban_participants.masjid_id
                 AND p.status = 'open'
             )`,
        ).bind(...bindings),
        c.env.DB.prepare(
          `SELECT ${QURBAN_PARTICIPANT_COLUMNS}
           FROM qurban_participants
           WHERE id = ? AND masjid_id = ?`,
        ).bind(participantId, masjidId),
      ]);

      const updateResult = results[1];
      const updatedRow = (results[2]?.results[0] as QurbanParticipantRow | undefined) ?? null;
      if (updateResult === undefined || updateResult.meta.changes === 0 || updatedRow === null) {
        const recheck = await c.env.DB.prepare(
          `SELECT p.status AS period_status
           FROM qurban_participants qp
           JOIN qurban_animals a ON a.id = qp.animal_id AND a.masjid_id = qp.masjid_id
           JOIN qurban_periods p ON p.id = a.period_id AND p.masjid_id = a.masjid_id
           WHERE qp.id = ? AND qp.masjid_id = ?`,
        )
          .bind(participantId, masjidId)
          .first<{ period_status: SeasonalPeriodStatus }>();
        if (recheck === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Peserta kurban tidak ditemukan.');
        }
        return errorJson(
          c,
          409,
          'PERIOD_CLOSED',
          'Periode kurban sudah ditutup. Buka kembali periode untuk mengubah peserta.',
        );
      }

      return okJson(c, toQurbanParticipantDto(updatedRow), 200);
    },
  );

  routes.get(
    '/:id/qurban/distributions',
    requireUser,
    requireMasjidRole('ledger:read'),
    async (c) => {
      const masjidId = c.get('masjidId');
      const periodIdRaw = c.req.query('periodId')?.trim() ?? '';

      if (periodIdRaw.length > 0) {
        const period = await c.env.DB.prepare(
          `SELECT id FROM qurban_periods WHERE id = ? AND masjid_id = ?`,
        )
          .bind(periodIdRaw, masjidId)
          .first<{ id: string }>();
        if (period === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Periode kurban tidak ditemukan.');
        }
      }

      const rows =
        periodIdRaw.length > 0
          ? await c.env.DB.prepare(
              `SELECT ${QURBAN_DISTRIBUTION_COLUMNS}
               FROM qurban_distributions
               WHERE masjid_id = ? AND period_id = ?
               ORDER BY distributed_at DESC, rowid DESC`,
            )
              .bind(masjidId, periodIdRaw)
              .all<QurbanDistributionRow>()
          : await c.env.DB.prepare(
              `SELECT ${QURBAN_DISTRIBUTION_COLUMNS}
               FROM qurban_distributions
               WHERE masjid_id = ?
               ORDER BY distributed_at DESC, rowid DESC`,
            )
              .bind(masjidId)
              .all<QurbanDistributionRow>();

      return okJson(c, rows.results.map(toQurbanDistributionDto), 200);
    },
  );

  routes.post(
    '/:id/qurban/distributions',
    requireUser,
    requireMasjidRole('seasonal:write'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};

      const periodId = parseRequiredId(body['periodId'], 'periodId', 'Periode kurban', fieldErrors);
      const recipientGroup = parseRequiredText(
        body['recipientGroup'],
        'recipientGroup',
        'Kelompok penerima daging',
        PERSON_NAME_MAX,
        fieldErrors,
      );
      const packetCount = parseIntInRange(
        body['packetCount'],
        'packetCount',
        'Jumlah kantong daging',
        1,
        MAX_PACKET_COUNT,
        fieldErrors,
      );
      const nowIso = new Date().toISOString();
      const distributedAt =
        body['distributedAt'] === undefined
          ? nowIso
          : parseDistributedAt(body['distributedAt'], fieldErrors);
      const note =
        body['note'] === undefined
          ? ''
          : parseOptionalText(body['note'], 'note', 'Catatan distribusi', NOTES_MAX, true, fieldErrors);

      if (
        Object.keys(fieldErrors).length > 0 ||
        periodId === null ||
        recipientGroup === null ||
        packetCount === null ||
        distributedAt === null ||
        note === null
      ) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data distribusi kurban tidak valid.', {
          fieldErrors,
        });
      }

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const periodError = await resolveQurbanPeriodForWrite(c, masjidId, periodId);
      if (periodError !== null) return periodError;

      const distributionId = newId();
      const row: QurbanDistributionRow = {
        id: distributionId,
        masjid_id: masjidId,
        period_id: periodId,
        recipient_group: recipientGroup,
        packet_count: packetCount,
        distributed_at: distributedAt,
        note,
      };

      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO qurban_distributions (
             id, masjid_id, period_id, recipient_group, packet_count, distributed_at, note
           )
           SELECT ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM qurban_periods WHERE id = ? AND masjid_id = ? AND status = 'open'
           )`,
        ).bind(
          row.id,
          row.masjid_id,
          row.period_id,
          row.recipient_group,
          row.packet_count,
          row.distributed_at,
          row.note,
          periodId,
          masjidId,
        ),
        buildAuditInsert(c.env.DB, {
          masjidId,
          actorUserId,
          module: 'qurban',
          action: 'create_qurban_distribution',
          entityId: distributionId,
          createdAt: nowIso,
          existsClause: 'SELECT 1 FROM qurban_distributions WHERE id = ? AND masjid_id = ?',
          existsBindings: [distributionId, masjidId],
        }),
      ]);

      const insertResult = results[0];
      if (insertResult === undefined || insertResult.meta.changes === 0) {
        const guard = await resolveQurbanPeriodForWrite(c, masjidId, periodId);
        if (guard !== null) return guard;
        return errorJson(c, 500, 'INTERNAL_ERROR', 'Gagal menyimpan distribusi kurban.');
      }

      return okJson(c, toQurbanDistributionDto(row), 201);
    },
  );

  return routes;
}
