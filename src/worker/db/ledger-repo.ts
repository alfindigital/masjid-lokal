import { NAME_MAX } from '../../domain/limits';
import type {
  AuditAction,
  AuditEvent,
  Category,
  Dataset,
  Entry,
  EntryKind,
  LocalDate,
  Master,
  Posting,
  TimeZone,
} from '../../domain/model';
import type { FridayWeekMode } from '../../domain/report-modes';
import type {
  AccountDto,
  AuditEventDto,
  CategoryDto,
  EntryDto,
  FundDto,
  MasjidDto,
} from '../../shared/contracts';
import { newId } from '../auth/crypto';
import { isUniqueConstraintError } from '../lib/response';

const DOMAIN_AUDIT_ACTIONS: ReadonlySet<string> = new Set<AuditAction>([
  'create_book',
  'post',
  'correct',
  'import',
  'restore',
  'add_master',
  'archive_master',
  'adjust_opening',
  'restore_snapshot',
]);

const NON_ENTRY_DOMAIN_AUDIT_ACTIONS: ReadonlySet<string> = new Set<AuditAction>([
  'create_book',
  'add_master',
  'archive_master',
]);

interface MasjidRow {
  id: string;
  slug: string;
  name: string;
  city: string;
  address: string;
  time_zone: TimeZone;
  friday_week_mode: FridayWeekMode;
  start_date: LocalDate;
  ledger_revision: number;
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

interface FundRow {
  id: string;
  name: string;
  is_restricted: number;
  archived: number;
  sort_order: number;
}

interface AccountRow {
  id: string;
  name: string;
  archived: number;
  sort_order: number;
}

interface CategoryRow {
  id: string;
  name: string;
  kind: 'income' | 'expense';
  icon: string;
  color: string;
  archived: number;
  sort_order: number;
}

interface EntryRow {
  id: string;
  command_id: string;
  kind: EntryKind;
  date: LocalDate;
  category_id: string | null;
  public_note: string;
  private_note: string;
  reversal_of: string | null;
  replaces_id: string | null;
  adjustment_of: string | null;
  reason: string | null;
  donor_name: string;
  created_by_user_id: string;
  created_at: string;
}

interface PostingRow {
  id: string;
  entry_id: string;
  fund_id: string;
  account_id: string;
  amount: number;
}

interface AuditRow {
  id: string;
  masjid_id: string;
  actor_user_id: string;
  module: string;
  action: string;
  entity_ids_json: string;
  reason: string;
  command_id: string;
  revision_after: number | null;
  created_at: string;
}

export interface FundMeta {
  isRestricted: boolean;
  sortOrder: number;
}

export interface AccountMeta {
  sortOrder: number;
}

export interface CategoryMeta {
  icon: string;
  color: string;
  sortOrder: number;
}

export interface EntryMeta {
  donorName: string;
  createdByUserId: string;
}

export interface MasjidDatasetEnvelope {
  masjid: MasjidDto;
  dataset: Dataset;
  funds: FundDto[];
  accounts: AccountDto[];
  categories: CategoryDto[];
  entries: EntryDto[];
  auditEvents: AuditEventDto[];
  fundsMeta: ReadonlyMap<string, FundMeta>;
  accountsMeta: ReadonlyMap<string, AccountMeta>;
  categoriesMeta: ReadonlyMap<string, CategoryMeta>;
  entriesMeta: ReadonlyMap<string, EntryMeta>;
}

function mapMasjidRow(row: MasjidRow): MasjidDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    city: row.city,
    address: row.address,
    timeZone: row.time_zone,
    fridayWeekMode: row.friday_week_mode,
    startDate: row.start_date,
    ledgerRevision: row.ledger_revision,
    logoDataUrl: row.logo_data_url,
    qrisDataUrl: row.qris_data_url,
    qrisLabel: row.qris_label,
    publicEnabled: row.public_enabled === 1,
    publicShowCash: row.public_show_cash === 1,
    publicShowTargets: row.public_show_targets === 1,
    publicShowSchedules: row.public_show_schedules === 1,
    publicShowSeasonal: row.public_show_seasonal === 1,
    createdAt: row.created_at,
  };
}

function toBookName(name: string): string {
  const trimmed = name.trim();
  const chars = Array.from(trimmed);
  return chars.length <= NAME_MAX ? trimmed : chars.slice(0, NAME_MAX).join('');
}

function parseEntityIds(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function batchResults<T>(result: D1Result | undefined): T[] {
  if (result === undefined) return [];
  return result.results as T[];
}

export async function loadMasjidDataset(
  db: D1Database,
  masjidId: string,
): Promise<MasjidDatasetEnvelope | null> {
  const results = await db.batch([
    db
      .prepare(
        `SELECT id, slug, name, city, address, time_zone, friday_week_mode, start_date,
                ledger_revision, logo_data_url, qris_data_url, qris_label,
                public_enabled, public_show_cash, public_show_targets,
                public_show_schedules, public_show_seasonal, created_at
         FROM masjids
         WHERE id = ?`,
      )
      .bind(masjidId),
    db
      .prepare(
        `SELECT id, name, is_restricted, archived, sort_order
         FROM funds
         WHERE masjid_id = ?
         ORDER BY sort_order ASC, rowid ASC`,
      )
      .bind(masjidId),
    db
      .prepare(
        `SELECT id, name, archived, sort_order
         FROM accounts
         WHERE masjid_id = ?
         ORDER BY sort_order ASC, rowid ASC`,
      )
      .bind(masjidId),
    db
      .prepare(
        `SELECT id, name, kind, icon, color, archived, sort_order
         FROM categories
         WHERE masjid_id = ?
         ORDER BY sort_order ASC, rowid ASC`,
      )
      .bind(masjidId),
    db
      .prepare(
        `SELECT id, command_id, kind, date, category_id, public_note, private_note,
                reversal_of, replaces_id, adjustment_of, reason, donor_name,
                created_by_user_id, created_at
         FROM entries
         WHERE masjid_id = ?
         ORDER BY rowid ASC`,
      )
      .bind(masjidId),
    db
      .prepare(
        `SELECT id, entry_id, fund_id, account_id, amount
         FROM postings
         WHERE masjid_id = ?
         ORDER BY rowid ASC`,
      )
      .bind(masjidId),
    db
      .prepare(
        `SELECT id, masjid_id, actor_user_id, module, action, entity_ids_json,
                reason, command_id, revision_after, created_at
         FROM audit_events
         WHERE masjid_id = ?
         ORDER BY rowid ASC`,
      )
      .bind(masjidId),
  ]);

  const masjidRows = batchResults<MasjidRow>(results[0]);
  const masjidRow = masjidRows[0];
  if (masjidRow === undefined) {
    return null;
  }

  const masjid = mapMasjidRow(masjidRow);
  const fundRows = batchResults<FundRow>(results[1]);
  const accountRows = batchResults<AccountRow>(results[2]);
  const categoryRows = batchResults<CategoryRow>(results[3]);
  const entryRows = batchResults<EntryRow>(results[4]);
  const postingRows = batchResults<PostingRow>(results[5]);
  const auditRows = batchResults<AuditRow>(results[6]);

  const fundsMeta = new Map<string, FundMeta>();
  const funds: FundDto[] = [];
  const domainFunds: Master[] = [];
  for (const row of fundRows) {
    const isRestricted = row.is_restricted === 1;
    const archived = row.archived === 1;
    fundsMeta.set(row.id, { isRestricted, sortOrder: row.sort_order });
    funds.push({
      id: row.id,
      name: row.name,
      isRestricted,
      archived,
      sortOrder: row.sort_order,
    });
    domainFunds.push({ id: row.id, name: row.name, archived });
  }

  const accountsMeta = new Map<string, AccountMeta>();
  const accounts: AccountDto[] = [];
  const domainAccounts: Master[] = [];
  for (const row of accountRows) {
    const archived = row.archived === 1;
    accountsMeta.set(row.id, { sortOrder: row.sort_order });
    accounts.push({
      id: row.id,
      name: row.name,
      archived,
      sortOrder: row.sort_order,
    });
    domainAccounts.push({ id: row.id, name: row.name, archived });
  }

  const categoriesMeta = new Map<string, CategoryMeta>();
  const categories: CategoryDto[] = [];
  const domainCategories: Category[] = [];
  for (const row of categoryRows) {
    const archived = row.archived === 1;
    categoriesMeta.set(row.id, { icon: row.icon, color: row.color, sortOrder: row.sort_order });
    categories.push({
      id: row.id,
      name: row.name,
      kind: row.kind,
      icon: row.icon,
      color: row.color,
      archived,
      sortOrder: row.sort_order,
    });
    domainCategories.push({ id: row.id, name: row.name, kind: row.kind, archived });
  }

  const postingsByEntry = new Map<string, Posting[]>();
  for (const row of postingRows) {
    const list = postingsByEntry.get(row.entry_id);
    const posting: Posting = {
      fundId: row.fund_id,
      accountId: row.account_id,
      amount: row.amount,
    };
    if (list === undefined) {
      postingsByEntry.set(row.entry_id, [posting]);
    } else {
      list.push(posting);
    }
  }

  const entriesMeta = new Map<string, EntryMeta>();
  const entries: EntryDto[] = [];
  const domainEntries: Entry[] = [];
  for (const row of entryRows) {
    const entryPostings = postingsByEntry.get(row.id) ?? [];
    entriesMeta.set(row.id, {
      donorName: row.donor_name,
      createdByUserId: row.created_by_user_id,
    });
    const domainEntry: Entry = {
      id: row.id,
      commandId: row.command_id,
      kind: row.kind,
      date: row.date,
      categoryId: row.category_id,
      publicNote: row.public_note,
      privateNote: row.private_note,
      postings: entryPostings,
      reversalOf: row.reversal_of,
      replacesId: row.replaces_id,
      adjustmentOf: row.adjustment_of,
      reason: row.reason,
      createdAt: row.created_at,
    };
    domainEntries.push(domainEntry);
    entries.push({
      ...domainEntry,
      donorName: row.donor_name,
      createdByUserId: row.created_by_user_id,
    });
  }

  const auditEvents: AuditEventDto[] = [];
  const domainAuditEvents: AuditEvent[] = [];
  for (const row of auditRows) {
    const entityIds = parseEntityIds(row.entity_ids_json);
    auditEvents.push({
      id: row.id,
      masjidId: row.masjid_id,
      actorUserId: row.actor_user_id,
      module: row.module,
      action: row.action,
      entityIds,
      reason: row.reason,
      commandId: row.command_id,
      revisionAfter: row.revision_after,
      createdAt: row.created_at,
    });
    if (DOMAIN_AUDIT_ACTIONS.has(row.action)) {
      domainAuditEvents.push({
        id: row.id,
        at: row.created_at,
        action: row.action as AuditAction,
        entryIds: NON_ENTRY_DOMAIN_AUDIT_ACTIONS.has(row.action) ? [] : entityIds,
        reason: row.reason,
        commandId: row.command_id,
      });
    }
  }

  const dataset: Dataset = {
    book: {
      id: masjid.id,
      name: toBookName(masjid.name),
      startDate: masjid.startDate,
      timeZone: masjid.timeZone,
      currency: 'IDR',
      createdAt: masjid.createdAt,
    },
    revision: masjid.ledgerRevision,
    funds: domainFunds,
    accounts: domainAccounts,
    categories: domainCategories,
    entries: domainEntries,
    auditEvents: domainAuditEvents,
  };

  return {
    masjid,
    dataset,
    funds,
    accounts,
    categories,
    entries,
    auditEvents,
    fundsMeta,
    accountsMeta,
    categoriesMeta,
    entriesMeta,
  };
}

export type CommitResult =
  | { ok: true; revision: number }
  | { ok: false; reason: 'cas_failed' | 'unique_violation' };

interface CasAuditParams {
  masjidId: string;
  actorUserId: string;
  expectedRevision: number;
  auditId: string;
  module: 'ledger' | 'masters';
  action: string;
  entityIds: readonly string[];
  reason: string;
  commandId: string;
  createdAt: string;
}

function buildCasPrefixStatements(
  db: D1Database,
  params: CasAuditParams,
): { statements: D1PreparedStatement[]; nextRevision: number } {
  const nextRevision = params.expectedRevision + 1;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE masjids
         SET ledger_revision = ledger_revision + 1
         WHERE id = ?
           AND ledger_revision = ?
           AND NOT EXISTS (
             SELECT 1 FROM audit_events WHERE masjid_id = ? AND command_id = ?
           )
           AND NOT EXISTS (
             SELECT 1 FROM audit_events WHERE masjid_id = ? AND revision_after = ?
           )`,
      )
      .bind(
        params.masjidId,
        params.expectedRevision,
        params.masjidId,
        params.commandId,
        params.masjidId,
        nextRevision,
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM masjids WHERE id = ? AND ledger_revision = ?
         )
           AND NOT EXISTS (
             SELECT 1 FROM audit_events WHERE masjid_id = ? AND revision_after = ?
           )
           AND NOT EXISTS (
             SELECT 1 FROM audit_events WHERE masjid_id = ? AND command_id = ?
           )`,
      )
      .bind(
        params.auditId,
        params.masjidId,
        params.actorUserId,
        params.module,
        params.action,
        JSON.stringify(params.entityIds),
        params.reason,
        params.commandId,
        nextRevision,
        params.createdAt,
        params.masjidId,
        nextRevision,
        params.masjidId,
        nextRevision,
        params.masjidId,
        params.commandId,
      ),
  ];
  return { statements, nextRevision };
}

function buildEntryInsertStatements(
  db: D1Database,
  masjidId: string,
  auditId: string,
  entry: EntryDto,
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO entries (
           id, masjid_id, command_id, kind, date, category_id, public_note, private_note,
           reversal_of, replaces_id, adjustment_of, reason, donor_name,
           created_by_user_id, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
         )`,
      )
      .bind(
        entry.id,
        masjidId,
        entry.commandId,
        entry.kind,
        entry.date,
        entry.categoryId,
        entry.publicNote,
        entry.privateNote,
        entry.reversalOf,
        entry.replacesId,
        entry.adjustmentOf,
        entry.reason,
        entry.donorName,
        entry.createdByUserId,
        entry.createdAt,
        auditId,
        masjidId,
      ),
  ];

  for (const posting of entry.postings) {
    statements.push(
      db
        .prepare(
          `INSERT INTO postings (id, masjid_id, entry_id, fund_id, account_id, amount)
           SELECT ?, ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
           )`,
        )
        .bind(
          newId(),
          masjidId,
          entry.id,
          posting.fundId,
          posting.accountId,
          posting.amount,
          auditId,
          masjidId,
        ),
    );
  }

  return statements;
}

async function executeCasBatch(
  db: D1Database,
  statements: D1PreparedStatement[],
  nextRevision: number,
): Promise<CommitResult> {
  try {
    const results = await db.batch(statements);
    const revResult = results[0];
    const auditResult = results[1];
    if (
      revResult === undefined ||
      auditResult === undefined ||
      revResult.meta.changes !== 1 ||
      auditResult.meta.changes !== 1
    ) {
      return { ok: false, reason: 'cas_failed' };
    }
    return { ok: true, revision: nextRevision };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return { ok: false, reason: 'unique_violation' };
    }
    throw err;
  }
}

export interface CommitEntriesInput {
  masjidId: string;
  actorUserId: string;
  expectedRevision: number;
  auditId: string;
  action: 'post' | 'correct' | 'adjust_opening';
  reason: string;
  commandId: string;
  createdAt: string;
  entries: readonly EntryDto[];
}

export async function commitEntriesAtomic(
  db: D1Database,
  input: CommitEntriesInput,
): Promise<CommitResult> {
  const { statements, nextRevision } = buildCasPrefixStatements(db, {
    masjidId: input.masjidId,
    actorUserId: input.actorUserId,
    expectedRevision: input.expectedRevision,
    auditId: input.auditId,
    module: 'ledger',
    action: input.action,
    entityIds: input.entries.map((entry) => entry.id),
    reason: input.reason,
    commandId: input.commandId,
    createdAt: input.createdAt,
  });

  for (const entry of input.entries) {
    statements.push(...buildEntryInsertStatements(db, input.masjidId, input.auditId, entry));
  }

  return executeCasBatch(db, statements, nextRevision);
}

export type CommitAddMasterInput =
  | {
      masjidId: string;
      actorUserId: string;
      expectedRevision: number;
      auditId: string;
      commandId: string;
      createdAt: string;
      collection: 'funds';
      item: FundDto;
    }
  | {
      masjidId: string;
      actorUserId: string;
      expectedRevision: number;
      auditId: string;
      commandId: string;
      createdAt: string;
      collection: 'accounts';
      item: AccountDto;
    }
  | {
      masjidId: string;
      actorUserId: string;
      expectedRevision: number;
      auditId: string;
      commandId: string;
      createdAt: string;
      collection: 'categories';
      item: CategoryDto;
    };

export async function commitAddMasterAtomic(
  db: D1Database,
  input: CommitAddMasterInput,
): Promise<CommitResult> {
  const { statements, nextRevision } = buildCasPrefixStatements(db, {
    masjidId: input.masjidId,
    actorUserId: input.actorUserId,
    expectedRevision: input.expectedRevision,
    auditId: input.auditId,
    module: 'masters',
    action: 'add_master',
    entityIds: [input.item.id],
    reason: `${input.collection}:${input.item.id}`,
    commandId: input.commandId,
    createdAt: input.createdAt,
  });

  switch (input.collection) {
    case 'funds':
      statements.push(
        db
          .prepare(
            `INSERT INTO funds (id, masjid_id, name, is_restricted, archived, sort_order)
             SELECT ?, ?, ?, ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
             )`,
          )
          .bind(
            input.item.id,
            input.masjidId,
            input.item.name,
            input.item.isRestricted ? 1 : 0,
            input.item.archived ? 1 : 0,
            input.item.sortOrder,
            input.auditId,
            input.masjidId,
          ),
      );
      break;
    case 'accounts':
      statements.push(
        db
          .prepare(
            `INSERT INTO accounts (id, masjid_id, name, archived, sort_order)
             SELECT ?, ?, ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
             )`,
          )
          .bind(
            input.item.id,
            input.masjidId,
            input.item.name,
            input.item.archived ? 1 : 0,
            input.item.sortOrder,
            input.auditId,
            input.masjidId,
          ),
      );
      break;
    case 'categories':
      statements.push(
        db
          .prepare(
            `INSERT INTO categories (id, masjid_id, name, kind, icon, color, archived, sort_order)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
             )`,
          )
          .bind(
            input.item.id,
            input.masjidId,
            input.item.name,
            input.item.kind,
            input.item.icon,
            input.item.color,
            input.item.archived ? 1 : 0,
            input.item.sortOrder,
            input.auditId,
            input.masjidId,
          ),
      );
      break;
  }

  return executeCasBatch(db, statements, nextRevision);
}

export type CommitUpdateMasterInput =
  | {
      masjidId: string;
      actorUserId: string;
      expectedRevision: number;
      auditId: string;
      action: 'archive_master' | 'update_master';
      commandId: string;
      createdAt: string;
      collection: 'funds';
      item: FundDto;
    }
  | {
      masjidId: string;
      actorUserId: string;
      expectedRevision: number;
      auditId: string;
      action: 'archive_master' | 'update_master';
      commandId: string;
      createdAt: string;
      collection: 'accounts';
      item: AccountDto;
    }
  | {
      masjidId: string;
      actorUserId: string;
      expectedRevision: number;
      auditId: string;
      action: 'archive_master' | 'update_master';
      commandId: string;
      createdAt: string;
      collection: 'categories';
      item: CategoryDto;
    };

export async function commitUpdateMasterAtomic(
  db: D1Database,
  input: CommitUpdateMasterInput,
): Promise<CommitResult> {
  const { statements, nextRevision } = buildCasPrefixStatements(db, {
    masjidId: input.masjidId,
    actorUserId: input.actorUserId,
    expectedRevision: input.expectedRevision,
    auditId: input.auditId,
    module: 'masters',
    action: input.action,
    entityIds: [input.item.id],
    reason: `${input.collection}:${input.item.id}`,
    commandId: input.commandId,
    createdAt: input.createdAt,
  });

  switch (input.collection) {
    case 'funds': {
      const fund = input.item;
      statements.push(
        db
          .prepare(
            `UPDATE funds
             SET name = ?, is_restricted = ?, archived = ?, sort_order = ?
             WHERE id = ? AND masjid_id = ?
               AND EXISTS (
                 SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
               )`,
          )
          .bind(
            fund.name,
            fund.isRestricted ? 1 : 0,
            fund.archived ? 1 : 0,
            fund.sortOrder,
            fund.id,
            input.masjidId,
            input.auditId,
            input.masjidId,
          ),
      );
      break;
    }
    case 'accounts': {
      const account = input.item;
      statements.push(
        db
          .prepare(
            `UPDATE accounts
             SET name = ?, archived = ?, sort_order = ?
             WHERE id = ? AND masjid_id = ?
               AND EXISTS (
                 SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
               )`,
          )
          .bind(
            account.name,
            account.archived ? 1 : 0,
            account.sortOrder,
            account.id,
            input.masjidId,
            input.auditId,
            input.masjidId,
          ),
      );
      break;
    }
    case 'categories': {
      const category = input.item;
      statements.push(
        db
          .prepare(
            `UPDATE categories
             SET name = ?, icon = ?, color = ?, archived = ?, sort_order = ?
             WHERE id = ? AND masjid_id = ?
               AND EXISTS (
                 SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
               )`,
          )
          .bind(
            category.name,
            category.icon,
            category.color,
            category.archived ? 1 : 0,
            category.sortOrder,
            category.id,
            input.masjidId,
            input.auditId,
            input.masjidId,
          ),
      );
      break;
    }
  }

  return executeCasBatch(db, statements, nextRevision);
}
