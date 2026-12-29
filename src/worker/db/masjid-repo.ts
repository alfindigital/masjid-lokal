import type { Currency } from '../../domain/money';
import type { LocalDate, TimeZone } from '../../domain/model';
import type { FridayWeekMode } from '../../domain/report-modes';
import type {
  InviteDto,
  InvitePreviewDto,
  MasjidDto,
  MasjidMembershipSummaryDto,
  MemberDto,
  MembershipStatus,
} from '../../shared/contracts';
import type { Role } from '../../shared/rbac';
import { newId, randomToken, sha256Hex } from '../auth/crypto';

const DEFAULT_FUNDS = [
  { name: 'Operasional', isRestricted: 0, sortOrder: 1 },
  { name: 'Pembangunan', isRestricted: 1, sortOrder: 2 },
] as const;

const DEFAULT_ACCOUNTS = [
  { name: 'Kas', sortOrder: 1 },
  { name: 'Bank', sortOrder: 2 },
] as const;

const DEFAULT_CATEGORIES = [
  { name: 'Kotak Jumat', kind: 'income', icon: 'inbox', color: 'emerald', sortOrder: 1 },
  { name: 'Infak & Donasi', kind: 'income', icon: 'heart', color: 'teal', sortOrder: 2 },
  { name: 'Listrik & Air', kind: 'expense', icon: 'zap', color: 'amber', sortOrder: 3 },
  { name: 'Operasional Masjid', kind: 'expense', icon: 'building', color: 'slate', sortOrder: 4 },
  { name: 'Honor Petugas', kind: 'expense', icon: 'users', color: 'blue', sortOrder: 5 },
  { name: 'Sosial & Kegiatan', kind: 'expense', icon: 'gift', color: 'rose', sortOrder: 6 },
] as const;

interface MasjidRow {
  currency: Currency;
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

interface MembershipSummaryRow {
  currency: Currency;
  masjid_id: string;
  slug: string;
  name: string;
  city: string;
  role: Role;
  status: MembershipStatus;
}

interface MemberRow {
  id: string;
  masjid_id: string;
  user_id: string;
  name: string;
  email: string;
  role: Role;
  status: MembershipStatus;
  created_at: string;
}

interface InviteRow {
  id: string;
  masjid_id: string;
  role: Role;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface InviteLookupRow extends InviteRow {
  masjid_name: string;
  masjid_city: string;
  masjid_slug: string;
  currency: Currency;
}

function mapMasjidRow(row: MasjidRow): MasjidDto {
  return {
    id: row.id,
    slug: row.slug,
    currency: row.currency,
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

function mapMemberRow(row: MemberRow): MemberDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    userId: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
  };
}

function mapInviteRow(row: InviteRow): InviteDto {
  return {
    id: row.id,
    masjidId: row.masjid_id,
    role: row.role,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export async function listUserMemberships(
  db: D1Database,
  userId: string,
  moneyVersion?: string,
): Promise<MasjidMembershipSummaryDto[]> {
  const rows = await db
    .prepare(
      `SELECT m.masjid_id, ms.currency, ms.slug, ms.name, ms.city, m.role, m.status
       FROM memberships m
       INNER JOIN masjids ms ON ms.id = m.masjid_id
       WHERE m.user_id = ? AND m.status = 'active'
       ORDER BY ms.created_at ASC, ms.id ASC`,
    )
    .bind(userId)
    .all<MembershipSummaryRow>();

  return rows.results.filter(row => row.currency === 'IDR' || moneyVersion === '2').map((row) => ({
    masjidId: row.masjid_id,
    slug: row.slug,
    currency: row.currency,
    name: row.name,
    city: row.city,
    role: row.role,
    status: row.status,
  }));
}

export async function findMasjidById(
  db: D1Database,
  masjidId: string,
): Promise<MasjidDto | null> {
  const row = await db
    .prepare(
      `SELECT id, slug, name, city, address, currency, time_zone, friday_week_mode, start_date,
              ledger_revision, logo_data_url, qris_data_url, qris_label,
              public_enabled, public_show_cash, public_show_targets,
              public_show_schedules, public_show_seasonal, created_at
       FROM masjids
       WHERE id = ?`,
    )
    .bind(masjidId)
    .first<MasjidRow>();

  return row === null ? null : mapMasjidRow(row);
}

export async function slugExists(
  db: D1Database,
  slug: string,
  excludeMasjidId?: string,
): Promise<boolean> {
  if (excludeMasjidId !== undefined) {
    const row = await db
      .prepare('SELECT id FROM masjids WHERE slug = ? AND id != ?')
      .bind(slug, excludeMasjidId)
      .first<{ id: string }>();
    return row !== null;
  }
  const row = await db
    .prepare('SELECT id FROM masjids WHERE slug = ?')
    .bind(slug)
    .first<{ id: string }>();
  return row !== null;
}

export interface CreateMasjidInput {
  actorUserId: string;
  name: string;
  slug: string;
  city: string;
  address: string;
  currency?: Currency;
  timeZone: TimeZone;
  fridayWeekMode: FridayWeekMode;
  startDate: LocalDate;
  logoDataUrl: string | null;
  qrisDataUrl: string | null;
  qrisLabel: string;
}

export async function createMasjidWithDefaults(
  db: D1Database,
  input: CreateMasjidInput,
): Promise<MasjidDto | null> {
  const masjidId = newId();
  const membershipId = newId();
  const auditId = newId();
  const commandId = newId();
  const createdAt = new Date().toISOString();

  // Each seed inserts one row only if the previous insert succeeded in this batch.
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO masjids (
           id, slug, name, city, address, currency, time_zone, friday_week_mode, start_date,
           ledger_revision, logo_data_url, qris_data_url, qris_label,
           public_enabled, public_show_cash, public_show_targets,
           public_show_schedules, public_show_seasonal, created_at
         ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 1, 1, 1, 1, 0, ?
         WHERE (SELECT COUNT(*) FROM (
           SELECT masjid_id FROM audit_events WHERE actor_user_id = ? AND action = 'create_masjid'
           UNION
           SELECT masjid_id FROM memberships WHERE user_id = ? AND role = 'admin' AND status = 'active'
         )) < 5`,
      )
      .bind(
        masjidId,
        input.slug,
        input.name,
        input.city,
        input.address,
        input.currency ?? 'IDR',
        input.timeZone,
        input.fridayWeekMode,
        input.startDate,
        input.logoDataUrl,
        input.qrisDataUrl,
        input.qrisLabel,
        createdAt,
        input.actorUserId,
        input.actorUserId,
      ),
    db
      .prepare(
        `INSERT INTO memberships (id, masjid_id, user_id, role, status, created_at)
         SELECT ?, ?, ?, 'admin', 'active', ? WHERE changes() = 1`,
      )
      .bind(membershipId, masjidId, input.actorUserId, createdAt),
  ];

  for (const fund of DEFAULT_FUNDS) {
    statements.push(
      db
        .prepare(
          `INSERT INTO funds (id, masjid_id, name, is_restricted, archived, sort_order)
           SELECT ?, ?, ?, ?, 0, ? WHERE changes() = 1`,
        )
        .bind(newId(), masjidId, fund.name, fund.isRestricted, fund.sortOrder),
    );
  }

  for (const account of DEFAULT_ACCOUNTS) {
    statements.push(
      db
        .prepare(
          `INSERT INTO accounts (id, masjid_id, name, archived, sort_order)
           SELECT ?, ?, ?, 0, ? WHERE changes() = 1`,
        )
        .bind(newId(), masjidId, account.name, account.sortOrder),
    );
  }

  for (const category of DEFAULT_CATEGORIES) {
    statements.push(
      db
        .prepare(
          `INSERT INTO categories (id, masjid_id, name, kind, icon, color, archived, sort_order)
           SELECT ?, ?, ?, ?, ?, ?, 0, ? WHERE changes() = 1`,
        )
        .bind(
          newId(),
          masjidId,
          category.name,
          category.kind,
          category.icon,
          category.color,
          category.sortOrder,
        ),
    );
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         ) SELECT ?, ?, ?, 'masjid', 'create_masjid', ?, '', ?, 1, ? WHERE changes() = 1`,
      )
      .bind(auditId, masjidId, input.actorUserId, JSON.stringify([masjidId]), commandId, createdAt),
  );

  const results = await db.batch(statements);
  if (results[0]?.meta.changes === 0) return null;

  return {
    id: masjidId,
    slug: input.slug,
    name: input.name,
    city: input.city,
    address: input.address,
    currency: input.currency ?? 'IDR',
    timeZone: input.timeZone,
    fridayWeekMode: input.fridayWeekMode,
    startDate: input.startDate,
    ledgerRevision: 1,
    logoDataUrl: input.logoDataUrl,
    qrisDataUrl: input.qrisDataUrl,
    qrisLabel: input.qrisLabel,
    publicEnabled: true,
    publicShowCash: true,
    publicShowTargets: true,
    publicShowSchedules: true,
    publicShowSeasonal: false,
    createdAt,
  };
}

export interface UpdateMasjidPatch {
  name?: string;
  slug?: string;
  city?: string;
  address?: string;
  timeZone?: TimeZone;
  fridayWeekMode?: FridayWeekMode;
  logoDataUrl?: string | null;
  qrisDataUrl?: string | null;
  qrisLabel?: string;
  publicEnabled?: boolean;
  publicShowCash?: boolean;
  publicShowTargets?: boolean;
  publicShowSchedules?: boolean;
  publicShowSeasonal?: boolean;
}

export async function updateMasjidProfile(
  db: D1Database,
  masjidId: string,
  actorUserId: string,
  patch: UpdateMasjidPatch,
): Promise<MasjidDto | null> {
  const assignments: string[] = [];
  const bindings: unknown[] = [];

  if (patch.name !== undefined) {
    assignments.push('name = ?');
    bindings.push(patch.name);
  }
  if (patch.slug !== undefined) {
    assignments.push('slug = ?');
    bindings.push(patch.slug);
  }
  if (patch.city !== undefined) {
    assignments.push('city = ?');
    bindings.push(patch.city);
  }
  if (patch.address !== undefined) {
    assignments.push('address = ?');
    bindings.push(patch.address);
  }
  if (patch.timeZone !== undefined) {
    assignments.push('time_zone = ?');
    bindings.push(patch.timeZone);
  }
  if (patch.fridayWeekMode !== undefined) {
    assignments.push('friday_week_mode = ?');
    bindings.push(patch.fridayWeekMode);
  }
  if (patch.logoDataUrl !== undefined) {
    assignments.push('logo_data_url = ?');
    bindings.push(patch.logoDataUrl);
  }
  if (patch.qrisDataUrl !== undefined) {
    assignments.push('qris_data_url = ?');
    bindings.push(patch.qrisDataUrl);
  }
  if (patch.qrisLabel !== undefined) {
    assignments.push('qris_label = ?');
    bindings.push(patch.qrisLabel);
  }
  if (patch.publicEnabled !== undefined) {
    assignments.push('public_enabled = ?');
    bindings.push(patch.publicEnabled ? 1 : 0);
  }
  if (patch.publicShowCash !== undefined) {
    assignments.push('public_show_cash = ?');
    bindings.push(patch.publicShowCash ? 1 : 0);
  }
  if (patch.publicShowTargets !== undefined) {
    assignments.push('public_show_targets = ?');
    bindings.push(patch.publicShowTargets ? 1 : 0);
  }
  if (patch.publicShowSchedules !== undefined) {
    assignments.push('public_show_schedules = ?');
    bindings.push(patch.publicShowSchedules ? 1 : 0);
  }
  if (patch.publicShowSeasonal !== undefined) {
    assignments.push('public_show_seasonal = ?');
    bindings.push(patch.publicShowSeasonal ? 1 : 0);
  }

  if (assignments.length === 0) {
    return findMasjidById(db, masjidId);
  }

  const nowIso = new Date().toISOString();
  const sql = `UPDATE masjids SET ${assignments.join(', ')} WHERE id = ?`;
  bindings.push(masjidId);

  const results = await db.batch([
    db.prepare(sql).bind(...bindings),
    db
      .prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         ) VALUES (?, ?, ?, 'masjid', 'update_masjid', ?, '', ?, NULL, ?)`,
      )
      .bind(newId(), masjidId, actorUserId, JSON.stringify([masjidId]), newId(), nowIso),
  ]);

  const updateResult = results[0];
  if (updateResult === undefined || updateResult.meta.changes === 0) {
    return null;
  }
  return findMasjidById(db, masjidId);
}

export async function listMasjidMembers(
  db: D1Database,
  masjidId: string,
): Promise<MemberDto[]> {
  const rows = await db
    .prepare(
      `SELECT m.id, m.masjid_id, m.user_id, u.name, u.email, m.role, m.status, m.created_at
       FROM memberships m
       INNER JOIN users u ON u.id = m.user_id
       WHERE m.masjid_id = ?
       ORDER BY m.created_at ASC, m.id ASC`,
    )
    .bind(masjidId)
    .all<MemberRow>();

  return rows.results.map(mapMemberRow);
}

export async function findMasjidMember(
  db: D1Database,
  masjidId: string,
  memberId: string,
): Promise<MemberDto | null> {
  const row = await db
    .prepare(
      `SELECT m.id, m.masjid_id, m.user_id, u.name, u.email, m.role, m.status, m.created_at
       FROM memberships m
       INNER JOIN users u ON u.id = m.user_id
       WHERE m.masjid_id = ? AND m.id = ?`,
    )
    .bind(masjidId, memberId)
    .first<MemberRow>();

  return row === null ? null : mapMemberRow(row);
}

export type UpdateMemberResult =
  | { ok: true; member: MemberDto }
  | { ok: false; reason: 'not_found' | 'last_admin' };

export async function updateMasjidMember(
  db: D1Database,
  masjidId: string,
  memberId: string,
  actorUserId: string,
  patch: { role?: Role; status?: MembershipStatus },
): Promise<UpdateMemberResult> {
  const patchRole = patch.role ?? null;
  const patchStatus = patch.status ?? null;
  const nowIso = new Date().toISOString();
  const auditId = newId();
  const commandId = newId();
  const entityIdsJson = JSON.stringify([memberId]);

  // Atomic conditional UPDATE with COALESCE preserves concurrent partial patches and prevents
  // demoting/revoking the last active admin, paired with a gated audit insert in the same batch.
  const results = await db.batch([
    db
      .prepare(
        `UPDATE memberships
         SET role = COALESCE(?, role),
             status = COALESCE(?, status)
         WHERE id = ? AND masjid_id = ?
           AND (
             role != 'admin' OR status != 'active'
             OR (COALESCE(?, role) = 'admin' AND COALESCE(?, status) = 'active')
             OR (
               SELECT COUNT(*) FROM memberships
               WHERE masjid_id = ? AND role = 'admin' AND status = 'active' AND id != ?
             ) >= 1
           )`,
      )
      .bind(patchRole, patchStatus, memberId, masjidId, patchRole, patchStatus, masjidId, memberId),
    db
      .prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         )
         SELECT ?, ?, ?, 'members', 'update_member', ?, '', ?, NULL, ?
         FROM memberships
         WHERE id = ? AND masjid_id = ?
           AND (? IS NULL OR role = ?)
           AND (? IS NULL OR status = ?)`,
      )
      .bind(
        auditId,
        masjidId,
        actorUserId,
        entityIdsJson,
        commandId,
        nowIso,
        memberId,
        masjidId,
        patchRole,
        patchRole,
        patchStatus,
        patchStatus,
      ),
  ]);

  const updateRes = results[0];
  if (updateRes === undefined || updateRes.meta.changes === 0) {
    const existing = await findMasjidMember(db, masjidId, memberId);
    if (existing === null) {
      return { ok: false, reason: 'not_found' };
    }
    return { ok: false, reason: 'last_admin' };
  }

  const updated = await findMasjidMember(db, masjidId, memberId);
  if (updated === null) {
    return { ok: false, reason: 'not_found' };
  }
  return { ok: true, member: updated };
}

export async function listMasjidInvites(
  db: D1Database,
  masjidId: string,
): Promise<InviteDto[]> {
  const rows = await db
    .prepare(
      `SELECT id, masjid_id, role, expires_at, used_at, revoked_at, created_at
       FROM invites
       WHERE masjid_id = ?
       ORDER BY created_at DESC, id DESC`,
    )
    .bind(masjidId)
    .all<InviteRow>();

  return rows.results.map(mapInviteRow);
}

export interface CreatedInviteResult {
  invite: InviteDto & { token: string; invitePath: string };
}

export async function createMasjidInvite(
  db: D1Database,
  input: {
    masjidId: string;
    actorUserId: string;
    role: Role;
    expiresInDays: number;
    nowMs?: number;
  },
): Promise<CreatedInviteResult> {
  const nowMs = input.nowMs ?? Date.now();
  const id = newId();
  const rawToken = randomToken();
  const tokenHash = await sha256Hex(rawToken);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + input.expiresInDays * 24 * 60 * 60 * 1000).toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO invites (
           id, masjid_id, token_hash, role, created_by_user_id, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, input.masjidId, tokenHash, input.role, input.actorUserId, expiresAt, createdAt),
    db
      .prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         ) VALUES (?, ?, ?, 'members', 'create_invite', ?, '', ?, NULL, ?)`,
      )
      .bind(
        newId(),
        input.masjidId,
        input.actorUserId,
        JSON.stringify([id]),
        newId(),
        createdAt,
      ),
  ]);

  return {
    invite: {
      id,
      masjidId: input.masjidId,
      role: input.role,
      expiresAt,
      usedAt: null,
      revokedAt: null,
      createdAt,
      token: rawToken,
      invitePath: `/gabung/${rawToken}`,
    },
  };
}

export type RevokeInviteResult =
  | { ok: true; invite: InviteDto }
  | { ok: false; reason: 'not_found' | 'used' };

export async function revokeMasjidInvite(
  db: D1Database,
  masjidId: string,
  inviteId: string,
  actorUserId: string,
): Promise<RevokeInviteResult> {
  const row = await db
    .prepare(
      `SELECT id, masjid_id, role, expires_at, used_at, revoked_at, created_at
       FROM invites
       WHERE id = ? AND masjid_id = ?`,
    )
    .bind(inviteId, masjidId)
    .first<InviteRow>();

  if (row === null) {
    return { ok: false, reason: 'not_found' };
  }
  if (row.used_at !== null) {
    return { ok: false, reason: 'used' };
  }
  if (row.revoked_at !== null) {
    return { ok: true, invite: mapInviteRow(row) };
  }

  const revokedAt = new Date().toISOString();
  const auditId = newId();
  const commandId = newId();
  const entityIdsJson = JSON.stringify([inviteId]);

  const results = await db.batch([
    db
      .prepare(
        `UPDATE invites
         SET revoked_at = ?
         WHERE id = ? AND masjid_id = ? AND used_at IS NULL AND revoked_at IS NULL`,
      )
      .bind(revokedAt, inviteId, masjidId),
    db
      .prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         )
         SELECT ?, ?, ?, 'members', 'revoke_invite', ?, '', ?, NULL, ?
         WHERE EXISTS (
           SELECT 1 FROM invites WHERE id = ? AND masjid_id = ? AND revoked_at = ?
         )
           AND NOT EXISTS (
             SELECT 1 FROM audit_events
             WHERE masjid_id = ? AND action = 'revoke_invite' AND entity_ids_json = ?
           )`,
      )
      .bind(
        auditId,
        masjidId,
        actorUserId,
        entityIdsJson,
        commandId,
        revokedAt,
        inviteId,
        masjidId,
        revokedAt,
        masjidId,
        entityIdsJson,
      ),
  ]);

  const updateRes = results[0];
  if (updateRes === undefined || updateRes.meta.changes === 0) {
    const latest = await db
      .prepare(
        `SELECT id, masjid_id, role, expires_at, used_at, revoked_at, created_at
         FROM invites
         WHERE id = ? AND masjid_id = ?`,
      )
      .bind(inviteId, masjidId)
      .first<InviteRow>();
    if (latest === null) return { ok: false, reason: 'not_found' };
    if (latest.used_at !== null) return { ok: false, reason: 'used' };
    return { ok: true, invite: mapInviteRow(latest) };
  }

  return {
    ok: true,
    invite: mapInviteRow({ ...row, revoked_at: revokedAt }),
  };
}

export type InviteFailureReason = 'not_found' | 'revoked' | 'used' | 'expired';

function checkInviteAvailability(
  row: InviteLookupRow | null,
  nowMs: number,
): InviteFailureReason | null {
  if (row === null) return 'not_found';
  if (row.revoked_at !== null) return 'revoked';
  if (row.used_at !== null) return 'used';
  const expiresMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return 'expired';
  return null;
}

async function lookupInviteByHash(
  db: D1Database,
  tokenHash: string,
): Promise<InviteLookupRow | null> {
  return db
    .prepare(
      `SELECT i.id, i.masjid_id, i.role, i.expires_at, i.used_at, i.revoked_at, i.created_at,
              m.name AS masjid_name, m.city AS masjid_city, m.currency, m.slug AS masjid_slug
       FROM invites i
       INNER JOIN masjids m ON m.id = i.masjid_id
       WHERE i.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<InviteLookupRow>();
}

export type InvitePreviewResult =
  | { ok: true; preview: InvitePreviewDto }
  | { ok: false; reason: InviteFailureReason };

export async function getInvitePreviewByToken(
  db: D1Database,
  rawToken: string,
  nowMs = Date.now(),
): Promise<InvitePreviewResult> {
  const tokenHash = await sha256Hex(rawToken);
  const row = await lookupInviteByHash(db, tokenHash);
  const failure = checkInviteAvailability(row, nowMs);
  if (failure !== null || row === null) {
    return { ok: false, reason: failure ?? 'not_found' };
  }

  return {
    ok: true,
    preview: {
      masjidName: row.masjid_name,
      masjidCity: row.masjid_city,
      role: row.role,
      expiresAt: row.expires_at,
    },
  };
}

export type AcceptInviteResult =
  | { ok: true; membership: MasjidMembershipSummaryDto }
  | { ok: false; reason: InviteFailureReason | 'already_member' };

export async function acceptInviteByToken(
  db: D1Database,
  rawToken: string,
  userId: string,
  nowMs = Date.now(),
): Promise<AcceptInviteResult> {
  const tokenHash = await sha256Hex(rawToken);
  const row = await lookupInviteByHash(db, tokenHash);
  const failure = checkInviteAvailability(row, nowMs);
  if (failure !== null || row === null) {
    return { ok: false, reason: failure ?? 'not_found' };
  }

  const existingMember = await db
    .prepare('SELECT id, status FROM memberships WHERE masjid_id = ? AND user_id = ?')
    .bind(row.masjid_id, userId)
    .first<{ id: string; status: string }>();

  if (existingMember?.status === 'active') {
    return { ok: false, reason: 'already_member' };
  }

  const nowIso = new Date(nowMs).toISOString();
  const membershipId = newId();
  const auditId = newId();
  const commandId = newId();
  const entityIdsJson = JSON.stringify([row.id]);

  // Atomic single-use claim + membership upsert + audit event in one D1 batch transaction.
  const results = await db.batch([
    db
      .prepare(
        `UPDATE invites
         SET used_by_user_id = ?, used_at = ?
         WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?
           AND NOT EXISTS (
             SELECT 1 FROM memberships
             WHERE masjid_id = invites.masjid_id AND user_id = ? AND status = 'active'
           )`,
      )
      .bind(userId, nowIso, row.id, nowIso, userId),
    db
      .prepare(
        `INSERT INTO memberships (id, masjid_id, user_id, role, status, created_at)
         SELECT ?, masjid_id, ?, role, 'active', ?
         FROM invites
         WHERE id = ? AND used_by_user_id = ? AND used_at = ?
           AND NOT EXISTS (
             SELECT 1 FROM memberships WHERE masjid_id = invites.masjid_id AND user_id = ? AND status = 'active'
           )
         ON CONFLICT(masjid_id, user_id) DO UPDATE SET role = excluded.role, status = 'active'`,
      )
      .bind(membershipId, userId, nowIso, row.id, userId, nowIso, userId),
    db
      .prepare(
        `INSERT INTO audit_events (
           id, masjid_id, actor_user_id, module, action, entity_ids_json,
           reason, command_id, revision_after, created_at
         )
         SELECT ?, ?, ?, 'members', 'accept_invite', ?, '', ?, NULL, ?
         WHERE EXISTS (
           SELECT 1 FROM invites WHERE id = ? AND used_by_user_id = ? AND used_at = ?
         )
           AND NOT EXISTS (
             SELECT 1 FROM audit_events
             WHERE masjid_id = ? AND action = 'accept_invite' AND entity_ids_json = ?
           )`,
      )
      .bind(
        auditId,
        row.masjid_id,
        userId,
        entityIdsJson,
        commandId,
        nowIso,
        row.id,
        userId,
        nowIso,
        row.masjid_id,
        entityIdsJson,
      ),
  ]);

  const claimResult = results[0];
  if (claimResult === undefined || claimResult.meta.changes === 0) {
    const activeMembership = await db
      .prepare(
        "SELECT id FROM memberships WHERE masjid_id = ? AND user_id = ? AND status = 'active'",
      )
      .bind(row.masjid_id, userId)
      .first<{ id: string }>();
    if (activeMembership !== null) {
      return { ok: false, reason: 'already_member' };
    }
    const latest = await lookupInviteByHash(db, tokenHash);
    return { ok: false, reason: checkInviteAvailability(latest, Date.now()) ?? 'used' };
  }

  return {
    ok: true,
    membership: {
      masjidId: row.masjid_id,
      slug: row.masjid_slug,
      currency: row.currency,
      name: row.masjid_name,
      city: row.masjid_city,
      role: row.role,
      status: 'active',
    },
  };
}
