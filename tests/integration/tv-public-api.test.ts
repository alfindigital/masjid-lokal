import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type {
  AnnouncementDto,
  ApiResult,
  FridayScheduleDto,
  InviteDto,
  MasjidDto,
  MeDto,
  PublicTvDto,
  QurbanAnimalDto,
  QurbanDistributionDto,
  QurbanParticipantDto,
  QurbanPeriodDto,
  RegularStudyDto,
  TargetDto,
  TvSettingsDto,
  ZakatDistributionDto,
  ZakatMustahikDto,
  ZakatPeriodDto,
  ZakatReceiptDto,
} from '../../src/shared/contracts';
import type { Role } from '../../src/shared/rbac';
import { createWorkerApp } from '../../src/worker/app';
import type { WorkerEnv } from '../../src/worker/env';
import { createTestDb } from './support/test-db';

const PNG_1X1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface CreatedInviteDto extends InviteDto {
  token: string;
}

interface LedgerSnapshotResponse {
  funds: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
  categories: { id: string; name: string }[];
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
  input: {
    name: string;
    slug: string;
    logoDataUrl?: string;
    qrisDataUrl?: string;
    qrisLabel?: string;
  },
): Promise<MasjidDto> {
  const res = await app.fetch(
    new Request('http://localhost/api/masjids', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        city: 'Jakarta Selatan',
        address: 'Jl. Raya Kemang No. 12',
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

function assertCleanIndonesianError(resBody: ApiResult<unknown>, expectedCode: string): void {
  expect(resBody.ok).toBe(false);
  if (resBody.ok) return;
  expect(resBody.error.code).toBe(expectedCode);
  expect(resBody.error.message).not.toContain('\u2014');
  expect(resBody.error.message.trim().length).toBeGreaterThan(0);
  if (resBody.error.fieldErrors !== undefined) {
    for (const msg of Object.values(resBody.error.fieldErrors)) {
      expect(msg).not.toContain('\u2014');
      expect(msg.trim().length).toBeGreaterThan(0);
    }
  }
}

describe('Worker Wave 3 Modul E API: TV Settings & Public /api/public/:slug/tv (FR-15)', () => {
  let dispose: (() => Promise<void>) | null = null;
  beforeEach(() => {
    vi.useRealTimers();
  });
  afterEach(async () => {
    vi.useRealTimers();
    if (dispose) await dispose();
    dispose = null;
  });

  test('returns default TV settings when unconfigured, enforces tv:write RBAC & cross-tenant isolation, validates bounds, and preserves ledger_revision', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const adminA = await registerUser(
      app,
      env,
      { name: 'Ketua TV A', email: 'ketua-tv-a@masjid.id', password: 'password-ketua-tv-a' },
      '198.51.100.51',
    );
    const secretaryA = await registerUser(
      app,
      env,
      { name: 'Sekretaris TV A', email: 'sek-tv-a@masjid.id', password: 'password-sek-tv-a' },
      '198.51.100.52',
    );
    const treasurerA = await registerUser(
      app,
      env,
      { name: 'Bendahara TV A', email: 'bend-tv-a@masjid.id', password: 'password-bend-tv-a' },
      '198.51.100.53',
    );
    const auditorA = await registerUser(
      app,
      env,
      { name: 'Pengawas TV A', email: 'aud-tv-a@masjid.id', password: 'password-aud-tv-a' },
      '198.51.100.54',
    );
    const adminB = await registerUser(
      app,
      env,
      { name: 'Ketua TV B', email: 'ketua-tv-b@masjid.id', password: 'password-ketua-tv-b' },
      '198.51.100.55',
    );

    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Al-TV',
      slug: 'masjid-al-tv',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid B TV',
      slug: 'masjid-b-tv',
    });

    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, secretaryA.cookie, 'secretary');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, treasurerA.cookie, 'treasurer');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, auditorA.cookie, 'auditor');

    // Unauthenticated & cross-tenant rejected
    const unauthGet = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/tv-settings`,
      null,
    );
    expect(unauthGet.res.status).toBe(401);

    const crossGet = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/tv-settings`,
      adminB.cookie,
    );
    expect(crossGet.res.status).toBe(403);

    const crossPut = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/tv-settings`,
      adminB.cookie,
      'PUT',
      {
        latitude: -6.2088,
        longitude: 106.8456,
        calcMethod: 'kemenag',
        offsetSubuh: 0,
        offsetDzuhur: 0,
        offsetAshar: 0,
        offsetMaghrib: 0,
        offsetIsya: 0,
        slideSeconds: 12,
        showCash: true,
        showSchedules: true,
        showTargets: true,
        showAnnouncements: true,
        showQris: true,
        theme: 'dark_emerald',
      },
    );
    expect(crossPut.res.status).toBe(403);

    // Masjid B configuring its own TV settings does not affect Masjid A
    const putB = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/tv-settings`,
      adminB.cookie,
      'PUT',
      {
        latitude: -2.5916,
        longitude: 140.669,
        calcMethod: 'kemenag',
        offsetSubuh: 3,
        offsetDzuhur: 0,
        offsetAshar: 0,
        offsetMaghrib: 0,
        offsetIsya: 0,
        slideSeconds: 45,
        showCash: false,
        showSchedules: false,
        showTargets: false,
        showAnnouncements: false,
        showQris: false,
        theme: 'high_contrast_light',
      },
    );
    expect(putB.res.status).toBe(200);

    // All 4 active roles can GET default TV settings when no row exists in tv_settings yet
    for (const cookie of [adminA.cookie, secretaryA.cookie, treasurerA.cookie, auditorA.cookie]) {
      const defRes = await requestJson<TvSettingsDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/tv-settings`,
        cookie,
      );
      expect(defRes.res.status).toBe(200);
      expect(defRes.body.ok).toBe(true);
      if (defRes.body.ok) {
        expect(defRes.body.data).toEqual({
          masjidId: masjidA.id,
          latitude: -6.2088,
          longitude: 106.8456,
          calcMethod: 'kemenag',
          offsetSubuh: 0,
          offsetDzuhur: 0,
          offsetAshar: 0,
          offsetMaghrib: 0,
          offsetIsya: 0,
          slideSeconds: 12,
          showCash: true,
          showSchedules: true,
          showTargets: true,
          showAnnouncements: true,
          showQris: true,
          theme: 'dark_emerald',
          updatedAt: masjidA.createdAt,
        });
      }
    }

    // Confirm 0 rows written in tv_settings so far
    const countBefore = await ctx.db
      .prepare('SELECT COUNT(*) AS cnt FROM tv_settings WHERE masjid_id = ?')
      .bind(masjidA.id)
      .first<{ cnt: number }>();
    expect(countBefore?.cnt).toBe(0);

    // treasurer and auditor CANNOT PUT tv-settings (403 FORBIDDEN)
    for (const deniedCookie of [treasurerA.cookie, auditorA.cookie]) {
      const denied = await requestJson<TvSettingsDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/tv-settings`,
        deniedCookie,
        'PUT',
        {
          latitude: -5.1477,
          longitude: 119.4327,
          calcMethod: 'kemenag',
          offsetSubuh: 1,
          offsetDzuhur: 1,
          offsetAshar: 1,
          offsetMaghrib: 1,
          offsetIsya: 1,
          slideSeconds: 15,
          showCash: true,
          showSchedules: true,
          showTargets: true,
          showAnnouncements: true,
          showQris: true,
          theme: 'dark_emerald',
        },
      );
      expect(denied.res.status).toBe(403);
      assertCleanIndonesianError(denied.body, 'FORBIDDEN');
    }

    // Invalid coordinate / offset / slideSeconds / calcMethod / boolean / theme rejected 400 (0 rows written)
    const invalidPayloads: Record<string, unknown>[] = [
      {},
      { latitude: 95, longitude: 106.8456 },
      { latitude: -91, longitude: 106.8456 },
      { latitude: -6.2, longitude: 181 },
      { latitude: -6.2, longitude: -181 },
      { latitude: -6.2, longitude: 106.8, calcMethod: 'mwl' },
      { latitude: -6.2, longitude: 106.8, offsetSubuh: 61 },
      { latitude: -6.2, longitude: 106.8, offsetDzuhur: -61 },
      { latitude: -6.2, longitude: 106.8, offsetAshar: 1.5 },
      { latitude: -6.2, longitude: 106.8, offsetMaghrib: '2' },
      { latitude: -6.2, longitude: 106.8, offsetIsya: 99 },
      { latitude: -6.2, longitude: 106.8, slideSeconds: 4 },
      { latitude: -6.2, longitude: 106.8, slideSeconds: 121 },
      { latitude: -6.2, longitude: 106.8, slideSeconds: 12.5 },
      { latitude: -6.2, longitude: 106.8, showCash: 'yes' },
      { latitude: -6.2, longitude: 106.8, showQris: 1 },
      { latitude: -6.2, longitude: 106.8, theme: 'neon_purple' },
    ];
    for (const bad of invalidPayloads) {
      const badRes = await requestJson<TvSettingsDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/tv-settings`,
        secretaryA.cookie,
        'PUT',
        bad,
      );
      expect(badRes.res.status).toBe(400);
      assertCleanIndonesianError(badRes.body, 'VALIDATION_ERROR');
    }
    const countAfterInvalid = await ctx.db
      .prepare('SELECT COUNT(*) AS cnt FROM tv_settings WHERE masjid_id = ?')
      .bind(masjidA.id)
      .first<{ cnt: number }>();
    expect(countAfterInvalid?.cnt).toBe(0);

    // Secretary can upsert valid TV settings
    const putSec = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/tv-settings`,
      secretaryA.cookie,
      'PUT',
      {
        latitude: -5.1477,
        longitude: 119.4327,
        calcMethod: 'kemenag',
        offsetSubuh: 2,
        offsetDzuhur: 1,
        offsetAshar: 0,
        offsetMaghrib: 2,
        offsetIsya: -1,
        slideSeconds: 20,
        showCash: true,
        showSchedules: false,
        showTargets: true,
        showAnnouncements: true,
        showQris: false,
        theme: 'high_contrast_light',
      },
    );
    expect(putSec.res.status).toBe(200);
    expect(putSec.body.ok).toBe(true);
    if (putSec.body.ok) {
      expect(putSec.body.data).toMatchObject({
        masjidId: masjidA.id,
        latitude: -5.1477,
        longitude: 119.4327,
        calcMethod: 'kemenag',
        offsetSubuh: 2,
        offsetDzuhur: 1,
        offsetAshar: 0,
        offsetMaghrib: 2,
        offsetIsya: -1,
        slideSeconds: 20,
        showCash: true,
        showSchedules: false,
        showTargets: true,
        showAnnouncements: true,
        showQris: false,
        theme: 'high_contrast_light',
      });
      expect(Number.isFinite(Date.parse(putSec.body.data.updatedAt))).toBe(true);
    }

    // Admin can update again cleanly (same single row in tv_settings)
    const putAdmin = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/tv-settings`,
      adminA.cookie,
      'PUT',
      {
        latitude: -7.7956,
        longitude: 110.3695,
        calcMethod: 'kemenag',
        offsetSubuh: 0,
        offsetDzuhur: 2,
        offsetAshar: 2,
        offsetMaghrib: 2,
        offsetIsya: 2,
        slideSeconds: 15,
        showCash: false,
        showSchedules: true,
        showTargets: false,
        showAnnouncements: true,
        showQris: true,
        theme: 'dark_emerald',
      },
    );
    expect(putAdmin.res.status).toBe(200);

    const getPersisted = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/tv-settings`,
      auditorA.cookie,
    );
    expect(getPersisted.res.status).toBe(200);
    if (getPersisted.body.ok) {
      expect(getPersisted.body.data).toMatchObject({
        masjidId: masjidA.id,
        latitude: -7.7956,
        longitude: 110.3695,
        slideSeconds: 15,
        showCash: false,
        showSchedules: true,
        showTargets: false,
        showAnnouncements: true,
        showQris: true,
        theme: 'dark_emerald',
      });
    }

    // Verify audit_events + untouched ledger_revision and cash tables
    const audits = await ctx.db
      .prepare(
        `SELECT id, masjid_id, actor_user_id, module, action, entity_ids_json, reason, revision_after
         FROM audit_events
         WHERE masjid_id = ? AND module = 'tv'
         ORDER BY rowid ASC`,
      )
      .bind(masjidA.id)
      .all<AuditRowSnapshot>();
    expect(audits.results).toHaveLength(2);
    expect(audits.results[0]).toMatchObject({
      masjid_id: masjidA.id,
      actor_user_id: secretaryA.userId,
      module: 'tv',
      action: 'upsert_tv_settings',
      entity_ids_json: JSON.stringify([masjidA.id]),
      revision_after: null,
    });
    expect(audits.results[1]?.actor_user_id).toBe(adminA.userId);

    const ledgerCheck = await ctx.db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM tv_settings WHERE masjid_id = ?) AS tv_count,
           (SELECT ledger_revision FROM masjids WHERE id = ?) AS rev,
           (SELECT COUNT(*) FROM entries WHERE masjid_id = ?) AS entries_count`,
      )
      .bind(masjidA.id, masjidA.id, masjidA.id)
      .first<{ tv_count: number; rev: number; entries_count: number }>();
    expect(ledgerCheck).toEqual({ tv_count: 1, rev: 1, entries_count: 0 });
  });

  test('GET /api/public/:slug/tv enforces show_on_tv, strips QRIS when showQris=false, intersects masjid+TV toggles, and selects active seasonal period', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      { name: 'Ketua Layar', email: 'ketua-layar@masjid.id', password: 'password-ketua-layar' },
      '198.51.100.60',
    );
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Layar',
      slug: 'al-layar',
      logoDataUrl: PNG_1X1,
      qrisDataUrl: PNG_1X1,
      qrisLabel: 'QRIS Infaq Al-Layar',
    });

    // Enable publicShowSeasonal
    const enableSeasonal = await requestJson<MasjidDto>(
      app,
      env,
      `/api/masjids/${masjid.id}`,
      admin.cookie,
      'PATCH',
      { publicShowSeasonal: true },
    );
    expect(enableSeasonal.res.status).toBe(200);

    // Seed cash + target
    const ledgerRes = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjid.id}/ledger`,
      admin.cookie,
    );
    if (!ledgerRes.body.ok) throw new Error('ledgerRes failed');
    const fundOp = ledgerRes.body.data.funds.find((f) => f.name === 'Operasional');
    const accKas = ledgerRes.body.data.accounts.find((a) => a.name === 'Kas');
    const catKotak = ledgerRes.body.data.categories.find((c) => c.name === 'Kotak Jumat');
    if (!fundOp || !accKas || !catKotak) throw new Error('missing default masters');

    await requestJson(app, env, `/api/masjids/${masjid.id}/entries`, admin.cookie, 'POST', {
      commandId: randomUUID(),
      expectedRevision: 1,
      kind: 'income',
      date: '2026-10-20',
      categoryId: catKotak.id,
      publicNote: 'Kotak Jumat TV',
      privateNote: 'RAHASIA-TV-NOTE',
      donorName: 'RAHASIA-TV-DONOR',
      postings: [{ fundId: fundOp.id, accountId: accKas.id, amount: 750_000 }],
    });

    await requestJson<TargetDto>(app, env, `/api/masjids/${masjid.id}/targets`, admin.cookie, 'POST', {
      title: 'Target TV Publik',
      fundId: fundOp.id,
      targetAmount: 2_000_000,
      startDate: '2026-10-01',
      isPublic: true,
    });

    // Seed Friday schedule + active study + 3 announcements (public+tv, tv-only, public-only)
    await requestJson<FridayScheduleDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules`,
      admin.cookie,
      'PUT',
      {
        fridayDate: '2026-10-23',
        khatib: 'Ust. TV Khatib',
        notes: 'RAHASIA-KHATIB-TV',
      },
    );
    await requestJson<RegularStudyDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/studies`,
      admin.cookie,
      'POST',
      {
        title: 'Kajian TV Rutin',
        dayOfWeek: 5,
        startTime: '18:30',
        speaker: 'Ust. TV Kajian',
        notes: 'RAHASIA-KAJIAN-TV',
      },
    );
    await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements`,
      admin.cookie,
      'POST',
      {
        title: 'Pengumuman Khusus TV',
        body: 'Hanya tampil di layar TV masjid.',
        startsAt: '2026-10-20',
        endsAt: '2026-10-28',
        showOnPublic: false,
        showOnTv: true,
      },
    );
    await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements`,
      admin.cookie,
      'POST',
      {
        title: 'Pengumuman Khusus Web Publik',
        body: 'Hanya tampil di halaman web publik.',
        startsAt: '2026-10-20',
        endsAt: '2026-10-28',
        showOnPublic: true,
        showOnTv: false,
      },
    );
    await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements`,
      admin.cookie,
      'POST',
      {
        title: 'Pengumuman TV+Web',
        body: 'Tampil di keduanya.',
        startsAt: '2026-10-21',
        endsAt: '2026-10-28',
        showOnPublic: true,
        showOnTv: true,
      },
    );

    // Seed two Zakat periods: closed 2028 (latest year) and open 2027 -> must pick open 2027!
    const zpClosed = await requestJson<ZakatPeriodDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods`,
      admin.cookie,
      'POST',
      { title: 'Ramadhan 1449H Closed', year: 2028, fitrahMoneyPerPerson: 50_000 },
    );
    if (!zpClosed.body.ok) throw new Error('zpClosed failed');
    await requestJson(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods/${zpClosed.body.data.id}`,
      admin.cookie,
      'PATCH',
      { status: 'closed' },
    );

    const zpOpen = await requestJson<ZakatPeriodDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods`,
      admin.cookie,
      'POST',
      { title: 'Ramadhan 1448H Aktif', year: 2027, fitrahMoneyPerPerson: 45_000 },
    );
    if (!zpOpen.body.ok) throw new Error('zpOpen failed');
    await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      admin.cookie,
      'POST',
      {
        periodId: zpOpen.body.data.id,
        commandId: randomUUID(),
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'RAHASIA-MUZAKI-TV',
        soulCount: 4,
        moneyAmount: 180_000,
        riceGrams: 5_000,
        note: 'RAHASIA-NOTA-ZAKAT-TV',
      },
    );
    const mustahik = await requestJson<ZakatMustahikDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/mustahiks`,
      admin.cookie,
      'POST',
      {
        periodId: zpOpen.body.data.id,
        name: 'RAHASIA-MUSTAHIK-TV',
        asnaf: 'fakir',
        area: 'RAHASIA-AREA-TV',
        priorityNote: 'RAHASIA-PRIORITAS-TV',
      },
    );
    if (!mustahik.body.ok) throw new Error('mustahik failed');
    await requestJson<ZakatDistributionDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions`,
      admin.cookie,
      'POST',
      {
        periodId: zpOpen.body.data.id,
        mustahikId: mustahik.body.data.id,
        date: '2027-03-25',
        moneyAmount: 100_000,
        riceGrams: 2_500,
        status: 'distributed',
      },
    );

    // Seed Kurban period + cow + participant + distribution
    const qp = await requestJson<QurbanPeriodDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/periods`,
      admin.cookie,
      'POST',
      { title: 'Iduladha 1448H', year: 2027 },
    );
    if (!qp.body.ok) throw new Error('qp failed');
    const cow = await requestJson<QurbanAnimalDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      admin.cookie,
      'POST',
      { periodId: qp.body.data.id, code: 'S-TV-01', species: 'cow', pricePerShare: 3_000_000 },
    );
    if (!cow.body.ok) throw new Error('cow failed');
    await requestJson<QurbanParticipantDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants`,
      admin.cookie,
      'POST',
      {
        animalId: cow.body.data.id,
        participantName: 'RAHASIA-PESERTA-TV',
        onBehalfOf: 'RAHASIA-ATASNAMA-TV',
        paidAmount: 3_000_000,
        paymentStatus: 'paid',
      },
    );
    await requestJson<QurbanDistributionDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/distributions`,
      admin.cookie,
      'POST',
      {
        periodId: qp.body.data.id,
        recipientGroup: 'RAHASIA-PENERIMA-TV',
        packetCount: 30,
        note: 'RAHASIA-CATATAN-KURBAN-TV',
      },
    );

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-23T05:00:00.000Z'));

    // 1. Default TV settings (all show* = true, including showQris = true)
    const tvDefault = await requestJson<PublicTvDto>(app, env, '/api/public/al-layar/tv', null);
    expect(tvDefault.res.status).toBe(200);
    expect(tvDefault.res.headers.get('cache-control')).toBe('no-store');
    expect(tvDefault.body.ok).toBe(true);
    if (!tvDefault.body.ok) throw new Error('tvDefault failed');

    expect(tvDefault.body.data.masjid.qrisDataUrl).toBe(PNG_1X1);
    expect(tvDefault.body.data.masjid.qrisLabel).toBe('QRIS Infaq Al-Layar');
    expect(tvDefault.body.data.settings).toMatchObject({
      latitude: -6.2088,
      longitude: 106.8456,
      slideSeconds: 12,
      showQris: true,
      theme: 'dark_emerald',
    });
    expect(tvDefault.body.data.cash?.summary.closingBalance).toBe(750_000);
    expect(tvDefault.body.data.targets).toHaveLength(1);
    expect(tvDefault.body.data.fridaySchedules).toHaveLength(1);
    expect(tvDefault.body.data.regularStudies).toHaveLength(1);
    // show_on_tv = 1 ONLY (includes 'Pengumuman Khusus TV' & 'Pengumuman TV+Web', excludes 'Pengumuman Khusus Web Publik')
    expect(tvDefault.body.data.announcements.map((a) => a.title)).toEqual([
      'Pengumuman TV+Web',
      'Pengumuman Khusus TV',
    ]);
    expect(tvDefault.body.data.seasonal).toEqual({
      zakat: {
        periodTitle: 'Ramadhan 1448H Aktif',
        year: 2027,
        status: 'open',
        summary: {
          collectedMoneyAmount: 180_000,
          collectedRiceGrams: 5_000,
          distributedMoneyAmount: 100_000,
          distributedRiceGrams: 2_500,
          plannedMoneyAmount: 0,
          plannedRiceGrams: 0,
          remainingMoneyAmount: 80_000,
          remainingRiceGrams: 2_500,
          isMoneyOverDistributed: false,
          isRiceOverDistributed: false,
          receiptCount: 1,
          totalSouls: 4,
          mustahikCount: 1,
          distributedCount: 1,
          plannedCount: 0,
        },
      },
      qurban: {
        periodTitle: 'Iduladha 1448H',
        year: 2027,
        status: 'open',
        summary: {
          animalCount: 1,
          cowCount: 1,
          goatSheepCount: 0,
          totalSharesMax: 7,
          participantCount: 1,
          totalPaidAmount: 3_000_000,
          totalPackets: 30,
        },
      },
    });
    expect(Number.isFinite(Date.parse(tvDefault.body.data.generatedAt))).toBe(true);

    for (const secret of [
      'RAHASIA-TV-NOTE',
      'RAHASIA-TV-DONOR',
      'RAHASIA-KHATIB-TV',
      'RAHASIA-KAJIAN-TV',
      'RAHASIA-MUZAKI-TV',
      'RAHASIA-NOTA-ZAKAT-TV',
      'RAHASIA-MUSTAHIK-TV',
      'RAHASIA-AREA-TV',
      'RAHASIA-PRIORITAS-TV',
      'RAHASIA-PESERTA-TV',
      'RAHASIA-ATASNAMA-TV',
      'RAHASIA-PENERIMA-TV',
      'RAHASIA-CATATAN-KURBAN-TV',
      'Pengumuman Khusus Web Publik',
    ]) {
      expect(tvDefault.rawText).not.toContain(secret);
    }

    // 2. Turn off showCash, showSchedules, showTargets, showQris via TV settings while keeping showAnnouncements=true
    const putTv = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/tv-settings`,
      admin.cookie,
      'PUT',
      {
        latitude: -6.2088,
        longitude: 106.8456,
        calcMethod: 'kemenag',
        offsetSubuh: 0,
        offsetDzuhur: 0,
        offsetAshar: 0,
        offsetMaghrib: 0,
        offsetIsya: 0,
        slideSeconds: 18,
        showCash: false,
        showSchedules: false,
        showTargets: false,
        showAnnouncements: true,
        showQris: false,
        theme: 'high_contrast_light',
      },
    );
    expect(putTv.res.status).toBe(200);

    const tvStripped = await requestJson<PublicTvDto>(app, env, '/api/public/al-layar/tv', null);
    expect(tvStripped.res.status).toBe(200);
    if (!tvStripped.body.ok) throw new Error('tvStripped failed');
    // QRIS MUST be stripped when showQris === false
    expect(tvStripped.body.data.masjid.logoDataUrl).toBe(PNG_1X1);
    expect(tvStripped.body.data.masjid.qrisDataUrl).toBeNull();
    expect(tvStripped.body.data.masjid.qrisLabel).toBe('');
    expect(tvStripped.rawText).not.toContain('QRIS Infaq Al-Layar');
    expect(tvStripped.body.data.cash).toBeNull();
    expect(tvStripped.body.data.targets).toEqual([]);
    expect(tvStripped.body.data.fridaySchedules).toEqual([]);
    expect(tvStripped.body.data.regularStudies).toEqual([]);
    // Announcements STILL visible because masjid.publicShowSchedules=true & tv.showAnnouncements=true
    expect(tvStripped.body.data.announcements).toHaveLength(2);

    // 3. Re-enable TV toggles, then disable masjid.publicShowSchedules & masjid.publicShowSeasonal -> masjid privacy wins!
    await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/tv-settings`,
      admin.cookie,
      'PUT',
      {
        latitude: -6.2088,
        longitude: 106.8456,
        calcMethod: 'kemenag',
        offsetSubuh: 0,
        offsetDzuhur: 0,
        offsetAshar: 0,
        offsetMaghrib: 0,
        offsetIsya: 0,
        slideSeconds: 12,
        showCash: true,
        showSchedules: true,
        showTargets: true,
        showAnnouncements: true,
        showQris: true,
        theme: 'dark_emerald',
      },
    );
    await requestJson<MasjidDto>(app, env, `/api/masjids/${masjid.id}`, admin.cookie, 'PATCH', {
      publicShowSchedules: false,
      publicShowSeasonal: false,
    });

    const tvMasjidPrivacyWins = await requestJson<PublicTvDto>(
      app,
      env,
      '/api/public/al-layar/tv',
      null,
    );
    expect(tvMasjidPrivacyWins.res.status).toBe(200);
    if (!tvMasjidPrivacyWins.body.ok) throw new Error('tvMasjidPrivacyWins failed');
    expect(tvMasjidPrivacyWins.body.data.fridaySchedules).toEqual([]);
    expect(tvMasjidPrivacyWins.body.data.regularStudies).toEqual([]);
    expect(tvMasjidPrivacyWins.body.data.announcements).toEqual([]);
    expect(tvMasjidPrivacyWins.body.data.seasonal).toBeNull();
  });
});
