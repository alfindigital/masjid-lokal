import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import type {
  ApiResult,
  InventoryItemDto,
  InventoryListResponseDto,
  InventoryLogDto,
  InviteDto,
  MasjidDto,
  MeDto,
} from '../../src/shared/contracts';
import type { Role } from '../../src/shared/rbac';
import { createWorkerApp } from '../../src/worker/app';
import type { WorkerEnv } from '../../src/worker/env';
import { createTestDb } from './support/test-db';

interface CreatedInviteDto extends InviteDto {
  token: string;
}

interface InventoryMutationDto {
  item: InventoryItemDto;
  log: InventoryLogDto;
}

interface AuditRowSnapshot {
  id: string;
  masjid_id: string;
  actor_user_id: string;
  module: string;
  action: string;
  entity_ids_json: string;
  reason: string;
  revision_after: number | null;
}

interface InventoryCountsSnapshot {
  items: number;
  logs: number;
  audits: number;
}

async function registerUser(
  app: ReturnType<typeof createWorkerApp>,
  env: WorkerEnv,
  input: { name: string; email: string; password: string },
  ip: string,
): Promise<{ cookie: string; userId: string }> {
  const res = await app.fetch(
    new Request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: JSON.stringify(input),
    }),
    env,
  );
  expect(res.status).toBe(201);
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const body = (await res.json()) as ApiResult<MeDto>;
  if (!body.ok) throw new Error('register failed');
  return { cookie, userId: body.data.user.id };
}

async function createMasjid(
  app: ReturnType<typeof createWorkerApp>,
  env: WorkerEnv,
  cookie: string,
  input: { name: string; slug: string },
): Promise<MasjidDto> {
  const res = await app.fetch(
    new Request('http://localhost/api/masjids', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        city: 'Bekasi',
        timeZone: 'Asia/Jakarta',
        startDate: '2026-10-01',
        ...input,
      }),
    }),
    env,
  );
  expect(res.status).toBe(201);
  const body = (await res.json()) as ApiResult<MasjidDto>;
  if (!body.ok) throw new Error('createMasjid failed');
  return body.data;
}

async function inviteAndJoin(
  app: ReturnType<typeof createWorkerApp>,
  env: WorkerEnv,
  adminCookie: string,
  masjidId: string,
  memberCookie: string,
  role: Role,
): Promise<void> {
  const invRes = await app.fetch(
    new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ role }),
    }),
    env,
  );
  expect(invRes.status).toBe(201);
  const invBody = (await invRes.json()) as ApiResult<CreatedInviteDto>;
  if (!invBody.ok) throw new Error('invite failed');

  const acceptRes = await app.fetch(
    new Request(`http://localhost/api/invites/${invBody.data.token}/accept`, {
      method: 'POST',
      headers: { cookie: memberCookie },
    }),
    env,
  );
  expect(acceptRes.status).toBe(200);
}

async function requestJson<T>(
  app: ReturnType<typeof createWorkerApp>,
  env: WorkerEnv,
  path: string,
  cookie: string | null,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
  payload?: unknown,
): Promise<{ res: Response; body: ApiResult<T>; rawText: string }> {
  const headers: Record<string, string> = {};
  if (cookie !== null) headers.cookie = cookie;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    }),
    env,
  );
  const rawText = await res.text();
  const body = JSON.parse(rawText) as ApiResult<T>;
  return { res, body, rawText };
}

async function countInventoryAndAudits(
  db: D1Database,
  masjidId: string,
): Promise<InventoryCountsSnapshot> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM inventory_items WHERE masjid_id = ?) AS items,
         (SELECT COUNT(*) FROM inventory_logs WHERE masjid_id = ?) AS logs,
         (SELECT COUNT(*) FROM audit_events WHERE masjid_id = ? AND module = 'inventory') AS audits`,
    )
    .bind(masjidId, masjidId, masjidId)
    .first<{ items: number; logs: number; audits: number }>();
  return {
    items: row?.items ?? -1,
    logs: row?.logs ?? -1,
    audits: row?.audits ?? -1,
  };
}

async function readInventoryAudits(db: D1Database, masjidId: string): Promise<AuditRowSnapshot[]> {
  const result = await db
    .prepare(
      `SELECT id, masjid_id, actor_user_id, module, action, entity_ids_json, reason, revision_after
       FROM audit_events
       WHERE masjid_id = ? AND module = 'inventory'
       ORDER BY rowid ASC`,
    )
    .bind(masjidId)
    .all<AuditRowSnapshot>();
  return result.results;
}

function assertCleanIndonesianError(resBody: ApiResult<unknown>, expectedCode: string): void {
  expect(resBody.ok).toBe(false);
  if (resBody.ok) return;
  expect(resBody.error.code).toBe(expectedCode);
  expect(resBody.error.message).not.toContain('—');
  expect(resBody.error.message.trim().length).toBeGreaterThan(0);
  if (resBody.error.fieldErrors !== undefined) {
    for (const msg of Object.values(resBody.error.fieldErrors)) {
      expect(msg).not.toContain('—');
      expect(msg.trim().length).toBeGreaterThan(0);
    }
  }
}

describe('Worker Wave 2 Modul C API: Inventory Items & History Logs (FR-12)', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test('supports create, partial PATCH, automatic log classification, disposal without hard delete, and preserves ledger_revision and GET /ledger', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      { name: 'Ketua Masjid', email: 'ketua-inv@masjid.id', password: 'password-ketua-kuat' },
      '198.51.100.1',
    );
    const secretary = await registerUser(
      app,
      env,
      {
        name: 'Sekretaris DKM',
        email: 'sekretaris-inv@masjid.id',
        password: 'password-sekretaris-kuat',
      },
      '198.51.100.2',
    );
    const treasurer = await registerUser(
      app,
      env,
      {
        name: 'Bendahara DKM',
        email: 'bendahara-inv@masjid.id',
        password: 'password-bendahara-kuat',
      },
      '198.51.100.3',
    );
    const auditor = await registerUser(
      app,
      env,
      { name: 'Pengawas DKM', email: 'auditor-inv@masjid.id', password: 'password-auditor-kuat' },
      '198.51.100.4',
    );

    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Falah',
      slug: 'al-falah-inv',
    });
    await inviteAndJoin(app, env, admin.cookie, masjid.id, secretary.cookie, 'secretary');
    await inviteAndJoin(app, env, admin.cookie, masjid.id, treasurer.cookie, 'treasurer');
    await inviteAndJoin(app, env, admin.cookie, masjid.id, auditor.cookie, 'auditor');

    // 1. Secretary creates asset with minimal defaults
    const createMinimal = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory`,
      secretary.cookie,
      'POST',
      {
        code: 'INV-001',
        name: 'Karpet Sajadah Turki',
        quantity: 10,
      },
    );
    expect(createMinimal.res.status).toBe(201);
    expect(createMinimal.body.ok).toBe(true);
    if (!createMinimal.body.ok) throw new Error('createMinimal failed');
    const itemId1 = createMinimal.body.data.item.id;
    expect(createMinimal.body.data.item).toMatchObject({
      masjidId: masjid.id,
      code: 'INV-001',
      name: 'Karpet Sajadah Turki',
      category: '',
      quantity: 10,
      unit: 'unit',
      location: '',
      condition: 'good',
      acquiredYear: null,
      source: 'beli',
      notes: '',
    });
    expect(createMinimal.body.data.log).toMatchObject({
      masjidId: masjid.id,
      itemId: itemId1,
      actorUserId: secretary.userId,
      actorName: 'Sekretaris DKM',
      action: 'create',
      deltaQty: 10,
      conditionAfter: 'good',
      note: 'Aset baru dicatat.',
    });

    // 2. Admin creates full asset with wakaf source & acquiredYear
    const createFull = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory`,
      admin.cookie,
      'POST',
      {
        code: 'INV-002',
        name: 'Sound System Utama',
        category: 'Elektronik',
        quantity: 2,
        unit: 'set',
        location: 'Ruang Imam',
        condition: 'good',
        acquiredYear: 2024,
        source: 'wakaf',
        notes: 'Wakaf Hamba Allah',
        logNote: 'Serah terima audio jamaah',
      },
    );
    expect(createFull.res.status).toBe(201);
    if (!createFull.body.ok) throw new Error('createFull failed');
    const itemId2 = createFull.body.data.item.id;
    expect(createFull.body.data.item).toMatchObject({
      code: 'INV-002',
      category: 'Elektronik',
      unit: 'set',
      location: 'Ruang Imam',
      acquiredYear: 2024,
      source: 'wakaf',
      notes: 'Wakaf Hamba Allah',
    });
    expect(createFull.body.data.log).toMatchObject({
      actorUserId: admin.userId,
      actorName: 'Ketua Masjid',
      action: 'create',
      deltaQty: 2,
      conditionAfter: 'good',
      note: 'Serah terima audio jamaah',
    });

    // 3. PATCH quantity 10 -> 8 => action: 'adjust_qty', deltaQty: -2
    const patchQtyDown = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory/${itemId1}`,
      admin.cookie,
      'PATCH',
      { quantity: 8, logNote: 'Dipindah 2 gulung ke musala' },
    );
    expect(patchQtyDown.res.status).toBe(200);
    if (!patchQtyDown.body.ok) throw new Error('patchQtyDown failed');
    expect(patchQtyDown.body.data.item.quantity).toBe(8);
    expect(patchQtyDown.body.data.log).toMatchObject({
      actorUserId: admin.userId,
      actorName: 'Ketua Masjid',
      action: 'adjust_qty',
      deltaQty: -2,
      conditionAfter: 'good',
      note: 'Dipindah 2 gulung ke musala',
    });

    // 4. PATCH condition good -> needs_repair => action: 'condition_change', deltaQty: 0
    const patchCond = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory/${itemId1}`,
      secretary.cookie,
      'PATCH',
      { condition: 'needs_repair', logNote: 'Pinggiran jahitan lepas' },
    );
    expect(patchCond.res.status).toBe(200);
    if (!patchCond.body.ok) throw new Error('patchCond failed');
    expect(patchCond.body.data.item.condition).toBe('needs_repair');
    expect(patchCond.body.data.log).toMatchObject({
      actorName: 'Sekretaris DKM',
      action: 'condition_change',
      deltaQty: 0,
      conditionAfter: 'needs_repair',
      note: 'Pinggiran jahitan lepas',
    });

    // 5. PATCH metadata only => action: 'update', deltaQty: 0
    const patchMeta = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory/${itemId1}`,
      secretary.cookie,
      'PATCH',
      { location: 'Gudang Utara', notes: 'Perlu dijahit ulang' },
    );
    expect(patchMeta.res.status).toBe(200);
    if (!patchMeta.body.ok) throw new Error('patchMeta failed');
    expect(patchMeta.body.data.item.location).toBe('Gudang Utara');
    expect(patchMeta.body.data.log).toMatchObject({
      action: 'update',
      deltaQty: 0,
      conditionAfter: 'needs_repair',
    });

    // 6. Dispose item (condition: 'disposed', quantity: 0) => condition_change, deltaQty: -8, row & logs preserved
    const patchDispose = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory/${itemId1}`,
      admin.cookie,
      'PATCH',
      { condition: 'disposed', quantity: 0, logNote: 'Sudah lapuk dan dihapusbukukan' },
    );
    expect(patchDispose.res.status).toBe(200);
    if (!patchDispose.body.ok) throw new Error('patchDispose failed');
    expect(patchDispose.body.data.item).toMatchObject({
      condition: 'disposed',
      quantity: 0,
    });
    expect(patchDispose.body.data.log).toMatchObject({
      action: 'condition_change',
      deltaQty: -8,
      conditionAfter: 'disposed',
      note: 'Sudah lapuk dan dihapusbukukan',
    });

    // 7. GET /logs ordered newest first with actorName
    for (const readerCookie of [admin.cookie, secretary.cookie, treasurer.cookie, auditor.cookie]) {
      const logsRes = await requestJson<InventoryLogDto[]>(
        app,
        env,
        `/api/masjids/${masjid.id}/inventory/${itemId1}/logs`,
        readerCookie,
      );
      expect(logsRes.res.status).toBe(200);
      if (!logsRes.body.ok) throw new Error('logsRes failed');
      expect(logsRes.body.data).toHaveLength(5);
      expect(logsRes.body.data.map((l) => l.action)).toEqual([
        'condition_change',
        'update',
        'condition_change',
        'adjust_qty',
        'create',
      ]);
      expect(logsRes.body.data[0]?.actorName).toBe('Ketua Masjid');
      expect(logsRes.body.data[4]?.actorName).toBe('Sekretaris DKM');
    }

    // 8. Audit events written with module='inventory' and revision_after=null; ledger_revision & GET /ledger unaffected
    const audits = await readInventoryAudits(ctx.db, masjid.id);
    expect(audits).toHaveLength(6);
    expect(audits[0]).toMatchObject({
      module: 'inventory',
      action: 'create_inventory_item',
      entity_ids_json: JSON.stringify([itemId1]),
      revision_after: null,
    });
    expect(audits[1]).toMatchObject({
      module: 'inventory',
      action: 'create_inventory_item',
      entity_ids_json: JSON.stringify([itemId2]),
      revision_after: null,
    });
    expect(audits[2]?.action).toBe('update_inventory_item');

    const masjidRow = await ctx.db
      .prepare('SELECT ledger_revision FROM masjids WHERE id = ?')
      .bind(masjid.id)
      .first<{ ledger_revision: number }>();
    expect(masjidRow?.ledger_revision).toBe(1);

    const ledgerRes = await requestJson<{ revision: number; totalEntries: number }>(
      app,
      env,
      `/api/masjids/${masjid.id}/ledger`,
      treasurer.cookie,
    );
    expect(ledgerRes.res.status).toBe(200);
    if (!ledgerRes.body.ok) throw new Error('ledgerRes failed');
    expect(ledgerRes.body.data.revision).toBe(1);
    expect(ledgerRes.body.data.totalEntries).toBe(0);
  });

  test('lists items ordered cleanly, filters by q/condition/source/location, and computes summary across ALL items of the masjid', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      { name: 'Ketua Filter', email: 'ketua-filter-inv@masjid.id', password: 'password-ketua-kuat' },
      '198.51.100.10',
    );
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Filter',
      slug: 'masjid-filter-inv',
    });

    const seedPayloads = [
      {
        code: 'INV-010',
        name: 'Kipas Angin 100%',
        category: 'Elektronik',
        quantity: 4,
        location: 'Ruang Utama',
        condition: 'good',
        source: 'beli',
        notes: 'Stok 100% baru',
      },
      {
        code: 'INV-011',
        name: 'Mic Wireless Mimbar',
        category: 'Audio',
        quantity: 2,
        location: 'Mimbar Utama',
        condition: 'needs_repair',
        source: 'wakaf',
        notes: 'Baterai perlu diganti',
      },
      {
        code: 'INV-012',
        name: 'Tenda Terpal',
        category: 'Perlengkapan',
        quantity: 1,
        location: 'Gudang Belakang',
        condition: 'damaged',
        source: 'hibah',
        notes: 'Sobek bagian sudut',
      },
      {
        code: 'INV-009',
        name: 'Ampli Lama',
        category: 'Audio',
        quantity: 0,
        location: 'Gudang Belakang',
        condition: 'disposed',
        source: 'beli',
        notes: 'Tidak terpakai',
      },
    ];
    for (const payload of seedPayloads) {
      const res = await requestJson<InventoryMutationDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/inventory`,
        admin.cookie,
        'POST',
        payload,
      );
      expect(res.res.status).toBe(201);
    }

    const expectedSummary = {
      totalTypes: 4,
      activeTypes: 3,
      totalActiveUnits: 7,
      byCondition: { good: 1, needs_repair: 1, damaged: 1, disposed: 1 },
      bySource: { wakaf: 1, beli: 2, hibah: 1 },
    };

    // Unfiltered: disposed sorted after active, active sorted by name ASC, code ASC
    const allRes = await requestJson<InventoryListResponseDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory`,
      admin.cookie,
    );
    expect(allRes.res.status).toBe(200);
    if (!allRes.body.ok) throw new Error('allRes failed');
    expect(allRes.body.data.summary).toEqual(expectedSummary);
    expect(allRes.body.data.items.map((i) => i.code)).toEqual([
      'INV-010',
      'INV-011',
      'INV-012',
      'INV-009',
    ]);

    // Filter by condition=damaged => items filtered, summary STILL covers all 4 items!
    const damagedRes = await requestJson<InventoryListResponseDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory?condition=damaged`,
      admin.cookie,
    );
    expect(damagedRes.res.status).toBe(200);
    if (!damagedRes.body.ok) throw new Error('damagedRes failed');
    expect(damagedRes.body.data.items.map((i) => i.code)).toEqual(['INV-012']);
    expect(damagedRes.body.data.summary).toEqual(expectedSummary);

    // Filter by source=wakaf + location=mimbar
    const wakafRes = await requestJson<InventoryListResponseDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory?source=wakaf&location=mimbar`,
      admin.cookie,
    );
    expect(wakafRes.res.status).toBe(200);
    if (!wakafRes.body.ok) throw new Error('wakafRes failed');
    expect(wakafRes.body.data.items.map((i) => i.code)).toEqual(['INV-011']);
    expect(wakafRes.body.data.summary).toEqual(expectedSummary);

    // Filter by q containing literal '%' (must NOT act as wildcard matching all items)
    const percentQRes = await requestJson<InventoryListResponseDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory?q=${encodeURIComponent('100%')}`,
      admin.cookie,
    );
    expect(percentQRes.res.status).toBe(200);
    if (!percentQRes.body.ok) throw new Error('percentQRes failed');
    expect(percentQRes.body.data.items.map((i) => i.code)).toEqual(['INV-010']);

    // Filter by q matching notes/category case-insensitively
    const qNotesRes = await requestJson<InventoryListResponseDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory?q=BATERAI`,
      admin.cookie,
    );
    expect(qNotesRes.res.status).toBe(200);
    if (!qNotesRes.body.ok) throw new Error('qNotesRes failed');
    expect(qNotesRes.body.data.items.map((i) => i.code)).toEqual(['INV-011']);

    // Invalid condition / source filter query => 400 VALIDATION_ERROR
    const badCondition = await requestJson<InventoryListResponseDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory?condition=broken`,
      admin.cookie,
    );
    expect(badCondition.res.status).toBe(400);
    assertCleanIndonesianError(badCondition.body, 'VALIDATION_ERROR');

    const badSource = await requestJson<InventoryListResponseDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/inventory?source=pinjam`,
      admin.cookie,
    );
    expect(badSource.res.status).toBe(400);
    assertCleanIndonesianError(badSource.body, 'VALIDATION_ERROR');
  });

  test('enforces validation bounds, unique code per masjid (409 without orphan logs/audits), cross-masjid code reuse, and concurrent log accuracy (Review Focus #4)', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const adminA = await registerUser(
      app,
      env,
      { name: 'Ketua A', email: 'ketua-val-a@masjid.id', password: 'password-ketua-a' },
      '198.51.100.20',
    );
    const adminB = await registerUser(
      app,
      env,
      { name: 'Ketua B', email: 'ketua-val-b@masjid.id', password: 'password-ketua-b' },
      '198.51.100.21',
    );
    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Validasi A',
      slug: 'masjid-val-a',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid Validasi B',
      slug: 'masjid-val-b',
    });

    // Invalid POST payloads -> 400 VALIDATION_ERROR & 0 rows
    const invalidPosts = [
      { code: 'INV-1', name: 'Negatif', quantity: -1 },
      { code: 'INV-1', name: 'Pecahan', quantity: 1.5 },
      { code: 'INV-1', name: 'String', quantity: '5' },
      { code: 'INV-1', name: 'Kebesaran', quantity: 1_000_001 },
      { code: 'INV-1', name: 'Tanpa Qty' },
      { code: '   ', name: 'Kode Kosong', quantity: 1 },
      { code: 'A'.repeat(41), name: 'Kode Panjang', quantity: 1 },
      { code: 'INV-1', name: '', quantity: 1 },
      { code: 'INV-1', name: 'Unit Kosong', quantity: 1, unit: '  ' },
      { code: 'INV-1', name: 'Kondisi Salah', quantity: 1, condition: 'lost' },
      { code: 'INV-1', name: 'Sumber Salah', quantity: 1, source: 'pinjam' },
      { code: 'INV-1', name: 'Tahun Kecil', quantity: 1, acquiredYear: 1899 },
      { code: 'INV-1', name: 'Tahun Besar', quantity: 1, acquiredYear: 2101 },
      { code: 'INV-1', name: 'Tahun Pecahan', quantity: 1, acquiredYear: 2024.5 },
    ];
    for (const payload of invalidPosts) {
      const res = await requestJson<InventoryMutationDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/inventory`,
        adminA.cookie,
        'POST',
        payload,
      );
      expect(res.res.status).toBe(400);
      assertCleanIndonesianError(res.body, 'VALIDATION_ERROR');
    }
    expect(await countInventoryAndAudits(ctx.db, masjidA.id)).toEqual({
      items: 0,
      logs: 0,
      audits: 0,
    });

    // Seed two valid items in Masjid A
    const createA1 = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory`,
      adminA.cookie,
      'POST',
      { code: 'INV-001', name: 'Mimbar Kayu', quantity: 1 },
    );
    const createA2 = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory`,
      adminA.cookie,
      'POST',
      { code: 'INV-002', name: 'AC Split', quantity: 4 },
    );
    expect(createA1.res.status).toBe(201);
    expect(createA2.res.status).toBe(201);
    if (!createA2.body.ok) throw new Error('createA2 failed');
    const itemA2Id = createA2.body.data.item.id;

    // Duplicate code in same masjid (POST) -> 409 CONFLICT, 0 new rows
    const dupPost = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory`,
      adminA.cookie,
      'POST',
      { code: 'INV-001', name: 'Duplikat', quantity: 2 },
    );
    expect(dupPost.res.status).toBe(409);
    assertCleanIndonesianError(dupPost.body, 'CONFLICT');
    expect(await countInventoryAndAudits(ctx.db, masjidA.id)).toEqual({
      items: 2,
      logs: 2,
      audits: 2,
    });

    // Same code 'INV-001' in Masjid B IS ALLOWED -> 201
    const sameCodeOtherMasjid = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/inventory`,
      adminB.cookie,
      'POST',
      { code: 'INV-001', name: 'Mimbar Masjid B', quantity: 1 },
    );
    expect(sameCodeOtherMasjid.res.status).toBe(201);

    // Invalid PATCH payloads (empty body, negative quantity) -> 400 VALIDATION_ERROR, 0 logs/audits
    for (const badPatch of [{}, { quantity: -1 }, { quantity: 2.2 }, { condition: 'broken' }]) {
      const res = await requestJson<InventoryMutationDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/inventory/${itemA2Id}`,
        adminA.cookie,
        'PATCH',
        badPatch,
      );
      expect(res.res.status).toBe(400);
      assertCleanIndonesianError(res.body, 'VALIDATION_ERROR');
    }

    // PATCH changing code to duplicate 'INV-001' along with quantity & condition changes -> 409 CONFLICT & 0 mutations/logs/audits
    const dupPatch = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory/${itemA2Id}`,
      adminA.cookie,
      'PATCH',
      { code: 'INV-001', quantity: 99, condition: 'damaged', logNote: 'Tidak boleh tercatat' },
    );
    expect(dupPatch.res.status).toBe(409);
    assertCleanIndonesianError(dupPatch.body, 'CONFLICT');
    expect(await countInventoryAndAudits(ctx.db, masjidA.id)).toEqual({
      items: 2,
      logs: 2,
      audits: 2,
    });

    // Concurrent PATCHes on itemA2Id: final item quantity must equal SUM(delta_qty) across all logs
    const [conc1, conc2] = await Promise.all([
      requestJson<InventoryMutationDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/inventory/${itemA2Id}`,
        adminA.cookie,
        'PATCH',
        { quantity: 6, logNote: 'Tambah 2 unit' },
      ),
      requestJson<InventoryMutationDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/inventory/${itemA2Id}`,
        adminA.cookie,
        'PATCH',
        { quantity: 3, condition: 'needs_repair', logNote: 'Koreksi akhir' },
      ),
    ]);
    expect(conc1.res.status).toBe(200);
    expect(conc2.res.status).toBe(200);

    const listAfterConc = await requestJson<InventoryListResponseDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory`,
      adminA.cookie,
    );
    const logsAfterConc = await requestJson<InventoryLogDto[]>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory/${itemA2Id}/logs`,
      adminA.cookie,
    );
    expect(listAfterConc.res.status).toBe(200);
    expect(logsAfterConc.res.status).toBe(200);
    if (!listAfterConc.body.ok || !logsAfterConc.body.ok) throw new Error('concurrent read failed');
    const latestA2 = listAfterConc.body.data.items.find((i) => i.id === itemA2Id);
    if (latestA2 === undefined) throw new Error('missing itemA2');
    const totalDelta = logsAfterConc.body.data.reduce((sum, l) => sum + l.deltaQty, 0);
    expect(totalDelta).toBe(latestA2.quantity);
  });

  test('enforces RBAC (403 treasurer/auditor/dual-role), blocks DELETE (404), and prevents cross-tenant IDOR (404) (Review Focus #2)', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const adminA = await registerUser(
      app,
      env,
      { name: 'Ketua A', email: 'ketua-rbac-a@masjid.id', password: 'password-ketua-a' },
      '198.51.100.30',
    );
    const treasurerA = await registerUser(
      app,
      env,
      { name: 'Bendahara A', email: 'bendahara-rbac-a@masjid.id', password: 'password-bend-a' },
      '198.51.100.31',
    );
    const auditorA = await registerUser(
      app,
      env,
      { name: 'Pengawas A', email: 'auditor-rbac-a@masjid.id', password: 'password-aud-a' },
      '198.51.100.32',
    );
    const adminB = await registerUser(
      app,
      env,
      { name: 'Ketua B', email: 'ketua-rbac-b@masjid.id', password: 'password-ketua-b' },
      '198.51.100.33',
    );

    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid RBAC A',
      slug: 'masjid-rbac-inv-a',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid RBAC B',
      slug: 'masjid-rbac-inv-b',
    });
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, treasurerA.cookie, 'treasurer');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, auditorA.cookie, 'auditor');
    // Dual-role: adminA is treasurer in Masjid B
    await inviteAndJoin(app, env, adminB.cookie, masjidB.id, adminA.cookie, 'treasurer');

    const seedA = await requestJson<InventoryMutationDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory`,
      adminA.cookie,
      'POST',
      { code: 'INV-A1', name: 'Pengeras Suara A', quantity: 3 },
    );
    expect(seedA.res.status).toBe(201);
    if (!seedA.body.ok) throw new Error('seedA failed');
    const itemAId = seedA.body.data.item.id;

    // Unauthenticated rejected 401
    const unauth = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory`,
      null,
    );
    expect(unauth.res.status).toBe(401);

    // Treasurer & auditor CAN read inventory & logs (200), CANNOT write (403)
    for (const readerCookie of [treasurerA.cookie, auditorA.cookie]) {
      const listRes = await requestJson<InventoryListResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/inventory`,
        readerCookie,
      );
      expect(listRes.res.status).toBe(200);

      const logsRes = await requestJson<InventoryLogDto[]>(
        app,
        env,
        `/api/masjids/${masjidA.id}/inventory/${itemAId}/logs`,
        readerCookie,
      );
      expect(logsRes.res.status).toBe(200);

      const postDenied = await requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidA.id}/inventory`,
        readerCookie,
        'POST',
        { code: 'INV-X', name: 'Illegal', quantity: 1 },
      );
      expect(postDenied.res.status).toBe(403);
      assertCleanIndonesianError(postDenied.body, 'FORBIDDEN');

      const patchDenied = await requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidA.id}/inventory/${itemAId}`,
        readerCookie,
        'PATCH',
        { quantity: 99 },
      );
      expect(patchDenied.res.status).toBe(403);
      assertCleanIndonesianError(patchDenied.body, 'FORBIDDEN');
    }

    // Dual-role: adminA (admin in A, treasurer in B) cannot write inventory in Masjid B -> 403
    const dualPost = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidB.id}/inventory`,
      adminA.cookie,
      'POST',
      { code: 'INV-B1', name: 'Illegal B', quantity: 1 },
    );
    expect(dualPost.res.status).toBe(403);
    assertCleanIndonesianError(dualPost.body, 'FORBIDDEN');

    // DELETE /inventory/:itemId is NOT implemented -> 404, item & logs untouched
    const deleteRes = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory/${itemAId}`,
      adminA.cookie,
      'DELETE',
    );
    expect(deleteRes.res.status).toBe(404);
    assertCleanIndonesianError(deleteRes.body, 'NOT_FOUND');

    // Cross-tenant IDOR: adminB uses Masjid A itemId on Masjid B endpoints -> 404 NOT_FOUND with 0 mutations/logs/audits
    const idorPatch = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidB.id}/inventory/${itemAId}`,
      adminB.cookie,
      'PATCH',
      { quantity: 0, condition: 'disposed' },
    );
    expect(idorPatch.res.status).toBe(404);
    assertCleanIndonesianError(idorPatch.body, 'NOT_FOUND');

    const idorLogs = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidB.id}/inventory/${itemAId}/logs`,
      adminB.cookie,
    );
    expect(idorLogs.res.status).toBe(404);
    assertCleanIndonesianError(idorLogs.body, 'NOT_FOUND');

    // Unknown itemId on Masjid A -> 404 without orphan logs/audits
    const unknownId = randomUUID();
    const missingPatch = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory/${unknownId}`,
      adminA.cookie,
      'PATCH',
      { quantity: 5 },
    );
    expect(missingPatch.res.status).toBe(404);
    assertCleanIndonesianError(missingPatch.body, 'NOT_FOUND');

    expect(await countInventoryAndAudits(ctx.db, masjidA.id)).toEqual({
      items: 1,
      logs: 1,
      audits: 1,
    });
    expect(await countInventoryAndAudits(ctx.db, masjidB.id)).toEqual({
      items: 0,
      logs: 0,
      audits: 0,
    });
  });
});
