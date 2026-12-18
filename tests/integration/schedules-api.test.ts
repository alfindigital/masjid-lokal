import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import type {
  AnnouncementDto,
  ApiResult,
  FridayScheduleDto,
  InviteDto,
  MasjidDto,
  MeDto,
  RegularStudyDto,
} from '../../src/shared/contracts';
import type { Role } from '../../src/shared/rbac';
import { createWorkerApp } from '../../src/worker/app';
import type { WorkerEnv } from '../../src/worker/env';
import { createTestDb } from './support/test-db';

interface CreatedInviteDto extends InviteDto {
  token: string;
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

async function countScheduleRowsAndAudits(
  db: D1Database,
  masjidId: string,
): Promise<{
  fridaySchedules: number;
  studies: number;
  announcements: number;
  audits: number;
}> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM friday_schedules WHERE masjid_id = ?) AS friday_schedules,
         (SELECT COUNT(*) FROM regular_studies WHERE masjid_id = ?) AS studies,
         (SELECT COUNT(*) FROM announcements WHERE masjid_id = ?) AS announcements,
         (SELECT COUNT(*) FROM audit_events WHERE masjid_id = ? AND module = 'schedules') AS audits`,
    )
    .bind(masjidId, masjidId, masjidId, masjidId)
    .first<{
      friday_schedules: number;
      studies: number;
      announcements: number;
      audits: number;
    }>();
  return {
    fridaySchedules: row?.friday_schedules ?? -1,
    studies: row?.studies ?? -1,
    announcements: row?.announcements ?? -1,
    audits: row?.audits ?? -1,
  };
}

async function readScheduleAudits(db: D1Database, masjidId: string): Promise<AuditRowSnapshot[]> {
  const result = await db
    .prepare(
      `SELECT id, masjid_id, actor_user_id, module, action, entity_ids_json, reason, revision_after
       FROM audit_events
       WHERE masjid_id = ? AND module = 'schedules'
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

describe('Worker Wave 2 Modul B API: Friday Schedules, Regular Studies & Announcements (FR-11)', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test('supports full CRUD, Friday upsert without duplicate rows, audit logging, and preserves ledger_revision and GET /ledger', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      { name: 'Ketua Masjid', email: 'ketua-sched@masjid.id', password: 'password-ketua-kuat' },
      '198.51.100.1',
    );
    const secretary = await registerUser(
      app,
      env,
      { name: 'Sekretaris', email: 'sekretaris-sched@masjid.id', password: 'password-sekretaris-kuat' },
      '198.51.100.2',
    );
    const treasurer = await registerUser(
      app,
      env,
      { name: 'Bendahara', email: 'bendahara-sched@masjid.id', password: 'password-bendahara-kuat' },
      '198.51.100.3',
    );
    const auditor = await registerUser(
      app,
      env,
      { name: 'Pengawas', email: 'auditor-sched@masjid.id', password: 'password-auditor-kuat' },
      '198.51.100.4',
    );

    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Falah',
      slug: 'al-falah-sched',
    });
    await inviteAndJoin(app, env, admin.cookie, masjid.id, secretary.cookie, 'secretary');
    await inviteAndJoin(app, env, admin.cookie, masjid.id, treasurer.cookie, 'treasurer');
    await inviteAndJoin(app, env, admin.cookie, masjid.id, auditor.cookie, 'auditor');

    // 1. Friday schedules: PUT create (201) -> PUT same date upsert (200, keeps id) -> PUT second date -> GET filter -> DELETE
    const putFirst = await requestJson<FridayScheduleDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules`,
      secretary.cookie,
      'PUT',
      {
        fridayDate: '2026-12-25',
        khatib: 'Ust. Ahmad Fauzi',
        imam: 'Ust. Budi',
        muazin: 'Pak Hasan',
        topic: 'Syukur Nikmat',
        notes: 'Catatan internal Jumat 25',
      },
    );
    expect(putFirst.res.status).toBe(201);
    expect(putFirst.body.ok).toBe(true);
    if (!putFirst.body.ok) throw new Error('putFirst failed');
    const createdScheduleId = putFirst.body.data.id;
    expect(putFirst.body.data).toMatchObject({
      masjidId: masjid.id,
      fridayDate: '2026-12-25',
      khatib: 'Ust. Ahmad Fauzi',
      imam: 'Ust. Budi',
      muazin: 'Pak Hasan',
      bilal: '',
      topic: 'Syukur Nikmat',
      notes: 'Catatan internal Jumat 25',
      updatedByUserId: secretary.userId,
    });

    const putSecond = await requestJson<FridayScheduleDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules`,
      admin.cookie,
      'PUT',
      {
        fridayDate: '2026-12-25',
        khatib: 'Ust. Ahmad Fauzi, Lc.',
        imam: 'Ust. Budi Santoso',
        bilal: 'Mas Riko',
        notes: 'Revisi tugas imam',
      },
    );
    expect(putSecond.res.status).toBe(200);
    expect(putSecond.body.ok).toBe(true);
    if (!putSecond.body.ok) throw new Error('putSecond failed');
    expect(putSecond.body.data.id).toBe(createdScheduleId);
    expect(putSecond.body.data.khatib).toBe('Ust. Ahmad Fauzi, Lc.');
    expect(putSecond.body.data.muazin).toBe('');
    expect(putSecond.body.data.bilal).toBe('Mas Riko');
    expect(putSecond.body.data.updatedByUserId).toBe(admin.userId);

    const putEarlier = await requestJson<FridayScheduleDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules`,
      secretary.cookie,
      'PUT',
      {
        fridayDate: '2026-12-18',
        khatib: 'Ust. Karim',
      },
    );
    expect(putEarlier.res.status).toBe(201);
    if (!putEarlier.body.ok) throw new Error('putEarlier failed');
    const earlierScheduleId = putEarlier.body.data.id;

    // All 4 roles can GET friday-schedules ordered by friday_date ASC
    for (const cookie of [admin.cookie, secretary.cookie, treasurer.cookie, auditor.cookie]) {
      const listRes = await requestJson<FridayScheduleDto[]>(
        app,
        env,
        `/api/masjids/${masjid.id}/friday-schedules`,
        cookie,
      );
      expect(listRes.res.status).toBe(200);
      if (!listRes.body.ok) throw new Error('list friday failed');
      expect(listRes.body.data.map((s) => s.fridayDate)).toEqual(['2026-12-18', '2026-12-25']);
    }

    const filteredFromOnly = await requestJson<FridayScheduleDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules?from=2026-12-25`,
      auditor.cookie,
    );
    expect(filteredFromOnly.res.status).toBe(200);
    if (!filteredFromOnly.body.ok) throw new Error('filteredFromOnly failed');
    expect(filteredFromOnly.body.data.map((s) => s.id)).toEqual([createdScheduleId]);

    const filteredToOnly = await requestJson<FridayScheduleDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules?to=2026-12-18`,
      auditor.cookie,
    );
    expect(filteredToOnly.res.status).toBe(200);
    if (!filteredToOnly.body.ok) throw new Error('filteredToOnly failed');
    expect(filteredToOnly.body.data.map((s) => s.id)).toEqual([earlierScheduleId]);

    const filteredRange = await requestJson<FridayScheduleDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules?from=2026-12-25&to=2026-12-25`,
      auditor.cookie,
    );
    expect(filteredRange.res.status).toBe(200);
    if (!filteredRange.body.ok) throw new Error('filteredRange failed');
    expect(filteredRange.body.data.map((s) => s.id)).toEqual([createdScheduleId]);

    const delFriday = await requestJson<{ deletedId: string }>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules/${earlierScheduleId}`,
      secretary.cookie,
      'DELETE',
    );
    expect(delFriday.res.status).toBe(200);
    expect(delFriday.body).toEqual({ ok: true, data: { deletedId: earlierScheduleId } });

    // 2. Regular studies: POST -> GET (sorted dayOfWeek ASC, startTime ASC, title ASC) -> PATCH -> DELETE
    const studyA = await requestJson<RegularStudyDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/studies`,
      secretary.cookie,
      'POST',
      {
        title: 'Fiqih Muamalah',
        dayOfWeek: 5,
        startTime: '18:30',
        speaker: 'Ust. Zaki',
        location: 'Aula Lantai 2',
        notes: 'Siapkan proyektor',
      },
    );
    expect(studyA.res.status).toBe(201);
    if (!studyA.body.ok) throw new Error('studyA failed');

    const studyB = await requestJson<RegularStudyDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/studies`,
      secretary.cookie,
      'POST',
      {
        title: 'Tafsir Subuh',
        dayOfWeek: 0,
        startTime: '05:30',
        speaker: 'Ust. Ali',
        isActive: false,
      },
    );
    expect(studyB.res.status).toBe(201);
    if (!studyB.body.ok) throw new Error('studyB failed');
    expect(studyB.body.data.isActive).toBe(false);

    const studyC = await requestJson<RegularStudyDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/studies`,
      admin.cookie,
      'POST',
      {
        title: 'Hadits Arbain',
        dayOfWeek: 0,
        startTime: '05:30',
        speaker: 'Ust. Salman',
      },
    );
    expect(studyC.res.status).toBe(201);
    if (!studyC.body.ok) throw new Error('studyC failed');

    const listStudies = await requestJson<RegularStudyDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/studies`,
      treasurer.cookie,
    );
    expect(listStudies.res.status).toBe(200);
    if (!listStudies.body.ok) throw new Error('listStudies failed');
    expect(listStudies.body.data.map((s) => s.title)).toEqual([
      'Hadits Arbain',
      'Tafsir Subuh',
      'Fiqih Muamalah',
    ]);

    const patchStudy = await requestJson<RegularStudyDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/studies/${studyB.body.data.id}`,
      secretary.cookie,
      'PATCH',
      { isActive: true, location: 'Ruang Utama', startTime: '05:15' },
    );
    expect(patchStudy.res.status).toBe(200);
    if (!patchStudy.body.ok) throw new Error('patchStudy failed');
    expect(patchStudy.body.data).toMatchObject({
      id: studyB.body.data.id,
      isActive: true,
      location: 'Ruang Utama',
      startTime: '05:15',
    });

    const delStudy = await requestJson<{ deletedId: string }>(
      app,
      env,
      `/api/masjids/${masjid.id}/studies/${studyA.body.data.id}`,
      secretary.cookie,
      'DELETE',
    );
    expect(delStudy.res.status).toBe(200);
    expect(delStudy.body).toEqual({ ok: true, data: { deletedId: studyA.body.data.id } });

    // 3. Announcements: POST -> GET (ordered starts_at DESC, created_at DESC) -> PATCH -> DELETE
    const ann1 = await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements`,
      secretary.cookie,
      'POST',
      {
        title: 'Kerja Bakti Masjid',
        body: 'Dimohon kehadiran jamaah pukul 07.00 WIB.',
        startsAt: '2026-12-15',
        endsAt: '2026-12-20',
      },
    );
    expect(ann1.res.status).toBe(201);
    if (!ann1.body.ok) throw new Error('ann1 failed');
    expect(ann1.body.data.showOnPublic).toBe(true);
    expect(ann1.body.data.showOnTv).toBe(true);

    const ann2 = await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements`,
      admin.cookie,
      'POST',
      {
        title: 'Rapat Pengurus DKM',
        body: 'Khusus pengurus inti di ruang sekretariat.',
        startsAt: '2026-12-21',
        endsAt: null,
        showOnPublic: false,
        showOnTv: false,
      },
    );
    expect(ann2.res.status).toBe(201);
    if (!ann2.body.ok) throw new Error('ann2 failed');
    expect(ann2.body.data.showOnPublic).toBe(false);
    expect(ann2.body.data.showOnTv).toBe(false);

    const listAnns = await requestJson<AnnouncementDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements`,
      auditor.cookie,
    );
    expect(listAnns.res.status).toBe(200);
    if (!listAnns.body.ok) throw new Error('listAnns failed');
    expect(listAnns.body.data.map((a) => a.title)).toEqual([
      'Rapat Pengurus DKM',
      'Kerja Bakti Masjid',
    ]);

    const patchAnn = await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements/${ann1.body.data.id}`,
      secretary.cookie,
      'PATCH',
      {
        startsAt: '2026-12-16',
        endsAt: null,
        showOnTv: false,
      },
    );
    expect(patchAnn.res.status).toBe(200);
    if (!patchAnn.body.ok) throw new Error('patchAnn failed');
    expect(patchAnn.body.data.startsAt).toBe('2026-12-16');
    expect(patchAnn.body.data.endsAt).toBeNull();
    expect(patchAnn.body.data.showOnTv).toBe(false);

    const delAnn = await requestJson<{ deletedId: string }>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements/${ann2.body.data.id}`,
      secretary.cookie,
      'DELETE',
    );
    expect(delAnn.res.status).toBe(200);
    expect(delAnn.body).toEqual({ ok: true, data: { deletedId: ann2.body.data.id } });

    // Verify audit_events: every mutation recorded with actual persisted entity ID!
    const audits = await readScheduleAudits(ctx.db, masjid.id);
    expect(audits.map((a) => a.action)).toEqual([
      'upsert_friday_schedule',
      'upsert_friday_schedule',
      'upsert_friday_schedule',
      'delete_friday_schedule',
      'create_study',
      'create_study',
      'create_study',
      'update_study',
      'delete_study',
      'create_announcement',
      'create_announcement',
      'update_announcement',
      'delete_announcement',
    ]);
    // Both Friday upserts for 2026-12-25 MUST record the original createdScheduleId!
    expect(audits[0]?.entity_ids_json).toBe(JSON.stringify([createdScheduleId]));
    expect(audits[1]?.entity_ids_json).toBe(JSON.stringify([createdScheduleId]));
    expect(audits[1]?.actor_user_id).toBe(admin.userId);
    for (const audit of audits) {
      expect(audit.module).toBe('schedules');
      expect(audit.revision_after).toBeNull();
    }

    // Verify masjids.ledger_revision, entries, and GET /ledger + POST /entries still work cleanly
    const dbCheck = await ctx.db
      .prepare(
        `SELECT
           (SELECT ledger_revision FROM masjids WHERE id = ?) AS rev,
           (SELECT COUNT(*) FROM entries WHERE masjid_id = ?) AS entries_count`,
      )
      .bind(masjid.id, masjid.id)
      .first<{ rev: number; entries_count: number }>();
    expect(dbCheck).toEqual({ rev: 1, entries_count: 0 });

    const ledgerAfter = await requestJson<{
      revision: number;
      funds: { id: string; name: string }[];
      accounts: { id: string; name: string }[];
    }>(
      app,
      env,
      `/api/masjids/${masjid.id}/ledger`,
      treasurer.cookie,
    );
    expect(ledgerAfter.res.status).toBe(200);
    if (!ledgerAfter.body.ok) throw new Error('ledgerAfter failed');
    expect(ledgerAfter.body.data.revision).toBe(1);

    const fundOp = ledgerAfter.body.data.funds[0];
    const accKas = ledgerAfter.body.data.accounts[0];
    if (fundOp === undefined || accKas === undefined) throw new Error('missing default masters');

    const postOpeningAfterSchedules = await requestJson<{ revision: number }>(
      app,
      env,
      `/api/masjids/${masjid.id}/entries`,
      treasurer.cookie,
      'POST',
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'opening',
        fundId: fundOp.id,
        accountId: accKas.id,
        amount: 500_000,
      },
    );
    expect(postOpeningAfterSchedules.res.status).toBe(201);
    if (!postOpeningAfterSchedules.body.ok) throw new Error('postOpeningAfterSchedules failed');
    expect(postOpeningAfterSchedules.body.data.revision).toBe(2);
  });

  test('rejects non-Friday date, invalid clock time, invalid dayOfWeek, and reversed announcement range with 400 VALIDATION_ERROR and 0 D1 writes (Review Focus #1)', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      { name: 'Ketua Valid', email: 'ketua-val@masjid.id', password: 'password-valid-kuat' },
      '198.51.100.10',
    );
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Ikhlas',
      slug: 'al-ikhlas-val',
    });

    // 1. Non-Friday date (2026-12-17 is Thursday)
    const nonFriday = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules`,
      admin.cookie,
      'PUT',
      { fridayDate: '2026-12-17', khatib: 'Ust. Ahmad' },
    );
    expect(nonFriday.res.status).toBe(400);
    assertCleanIndonesianError(nonFriday.body, 'VALIDATION_ERROR');
    if (!nonFriday.body.ok) {
      expect(nonFriday.body.error.fieldErrors?.fridayDate).toBeDefined();
    }

    // Invalid calendar date & empty khatib
    const badFriday = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules`,
      admin.cookie,
      'PUT',
      { fridayDate: '2026-02-30', khatib: '   ', notes: 'x'.repeat(501) },
    );
    expect(badFriday.res.status).toBe(400);
    assertCleanIndonesianError(badFriday.body, 'VALIDATION_ERROR');
    if (!badFriday.body.ok) {
      expect(badFriday.body.error.fieldErrors?.fridayDate).toBeDefined();
      expect(badFriday.body.error.fieldErrors?.khatib).toBeDefined();
      expect(badFriday.body.error.fieldErrors?.notes).toBeDefined();
    }

    // Invalid query range on GET friday-schedules
    const badQuery = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/friday-schedules?from=2026-12-25&to=2026-12-18`,
      admin.cookie,
    );
    expect(badQuery.res.status).toBe(400);
    assertCleanIndonesianError(badQuery.body, 'VALIDATION_ERROR');

    // 2. Study invalid clock time ('25:99', '5:30'), dayOfWeek 7, empty speaker
    const badStudy = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/studies`,
      admin.cookie,
      'POST',
      {
        title: '   ',
        dayOfWeek: 7,
        startTime: '25:99',
        speaker: '',
        isActive: 'yes',
      },
    );
    expect(badStudy.res.status).toBe(400);
    assertCleanIndonesianError(badStudy.body, 'VALIDATION_ERROR');
    if (!badStudy.body.ok) {
      expect(badStudy.body.error.fieldErrors?.title).toBeDefined();
      expect(badStudy.body.error.fieldErrors?.dayOfWeek).toBeDefined();
      expect(badStudy.body.error.fieldErrors?.startTime).toBeDefined();
      expect(badStudy.body.error.fieldErrors?.speaker).toBeDefined();
      expect(badStudy.body.error.fieldErrors?.isActive).toBeDefined();
    }

    // 3. Announcement with endsAt < startsAt
    const badAnn = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements`,
      admin.cookie,
      'POST',
      {
        title: 'Pengumuman Salah Tanggal',
        body: 'Isi pengumuman',
        startsAt: '2026-12-20',
        endsAt: '2026-12-19',
      },
    );
    expect(badAnn.res.status).toBe(400);
    assertCleanIndonesianError(badAnn.body, 'VALIDATION_ERROR');
    if (!badAnn.body.ok) {
      expect(badAnn.body.error.fieldErrors?.endsAt).toBeDefined();
    }

    // Verify 0 rows written on any table
    expect(await countScheduleRowsAndAudits(ctx.db, masjid.id)).toEqual({
      fridaySchedules: 0,
      studies: 0,
      announcements: 0,
      audits: 0,
    });

    // Also test PATCH merged date validation on valid announcement (startsAt > existing endsAt)
    const validAnn = await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements`,
      admin.cookie,
      'POST',
      {
        title: 'Pengumuman Valid',
        body: 'Isi valid',
        startsAt: '2026-12-15',
        endsAt: '2026-12-20',
      },
    );
    expect(validAnn.res.status).toBe(201);
    if (!validAnn.body.ok) throw new Error('validAnn failed');

    const badPatchAnn = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements/${validAnn.body.data.id}`,
      admin.cookie,
      'PATCH',
      { startsAt: '2026-12-22' },
    );
    expect(badPatchAnn.res.status).toBe(400);
    assertCleanIndonesianError(badPatchAnn.body, 'VALIDATION_ERROR');
    if (!badPatchAnn.body.ok) {
      expect(badPatchAnn.body.error.fieldErrors?.startsAt).toBeDefined();
    }

    // Empty PATCH returns 400 and writes 0 audits
    const emptyPatch = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/announcements/${validAnn.body.data.id}`,
      admin.cookie,
      'PATCH',
      {},
    );
    expect(emptyPatch.res.status).toBe(400);
    assertCleanIndonesianError(emptyPatch.body, 'VALIDATION_ERROR');

    expect(await countScheduleRowsAndAudits(ctx.db, masjid.id)).toEqual({
      fridaySchedules: 0,
      studies: 0,
      announcements: 1,
      audits: 1,
    });
  });

  test('enforces RBAC (treasurer/auditor 403, dual-role Masjid A admin + Masjid B treasurer 403) and cross-tenant 404 isolation with 0 orphan audits (Review Focus #2)', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const adminA = await registerUser(
      app,
      env,
      { name: 'Admin A', email: 'admin-a-iso@masjid.id', password: 'password-admin-a' },
      '198.51.100.20',
    );
    const adminB = await registerUser(
      app,
      env,
      { name: 'Admin B', email: 'admin-b-iso@masjid.id', password: 'password-admin-b' },
      '198.51.100.21',
    );
    const treasurerA = await registerUser(
      app,
      env,
      { name: 'Bendahara A', email: 'bendahara-a-iso@masjid.id', password: 'password-bend-a' },
      '198.51.100.22',
    );
    const auditorA = await registerUser(
      app,
      env,
      { name: 'Pengawas A', email: 'auditor-a-iso@masjid.id', password: 'password-aud-a' },
      '198.51.100.23',
    );
    const secretaryA = await registerUser(
      app,
      env,
      { name: 'Sekretaris A', email: 'sekretaris-a-iso@masjid.id', password: 'password-sek-a' },
      '198.51.100.24',
    );
    const outsider = await registerUser(
      app,
      env,
      { name: 'Orang Luar', email: 'outsider-iso@masjid.id', password: 'password-outsider' },
      '198.51.100.25',
    );

    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid A',
      slug: 'masjid-a-iso',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid B',
      slug: 'masjid-b-iso',
    });

    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, treasurerA.cookie, 'treasurer');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, auditorA.cookie, 'auditor');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, secretaryA.cookie, 'secretary');
    // Dual-role: adminA is admin in Masjid A, treasurer in Masjid B
    await inviteAndJoin(app, env, adminB.cookie, masjidB.id, adminA.cookie, 'treasurer');

    // Seed 1 Friday schedule, 1 study, 1 announcement on Masjid A
    const schedA = await requestJson<FridayScheduleDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/friday-schedules`,
      secretaryA.cookie,
      'PUT',
      { fridayDate: '2026-12-18', khatib: 'Khatib A' },
    );
    const studyA = await requestJson<RegularStudyDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/studies`,
      secretaryA.cookie,
      'POST',
      { title: 'Kajian A', dayOfWeek: 1, startTime: '19:00', speaker: 'Ustadz A' },
    );
    const annA = await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/announcements`,
      secretaryA.cookie,
      'POST',
      { title: 'Pengumuman A', body: 'Isi A', startsAt: '2026-12-15' },
    );
    expect(schedA.res.status).toBe(201);
    expect(studyA.res.status).toBe(201);
    expect(annA.res.status).toBe(201);
    if (!schedA.body.ok || !studyA.body.ok || !annA.body.ok) throw new Error('seed A failed');

    const idSchedA = schedA.body.data.id;
    const idStudyA = studyA.body.data.id;
    const idAnnA = annA.body.data.id;

    // Unauthenticated -> 401
    const unauth = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidA.id}/friday-schedules`,
      null,
    );
    expect(unauth.res.status).toBe(401);

    // Outsider -> 403 on read & write
    const outsiderRead = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidA.id}/studies`,
      outsider.cookie,
    );
    expect(outsiderRead.res.status).toBe(403);

    // Treasurer and Auditor rejected 403 on ALL schedule/study/announcement writes on Masjid A
    for (const cookie of [treasurerA.cookie, auditorA.cookie]) {
      const checks = await Promise.all([
        requestJson<unknown>(app, env, `/api/masjids/${masjidA.id}/friday-schedules`, cookie, 'PUT', {
          fridayDate: '2026-12-25',
          khatib: 'Illegal',
        }),
        requestJson<unknown>(
          app,
          env,
          `/api/masjids/${masjidA.id}/friday-schedules/${idSchedA}`,
          cookie,
          'DELETE',
        ),
        requestJson<unknown>(app, env, `/api/masjids/${masjidA.id}/studies`, cookie, 'POST', {
          title: 'Illegal',
          dayOfWeek: 2,
          startTime: '06:00',
          speaker: 'Illegal',
        }),
        requestJson<unknown>(app, env, `/api/masjids/${masjidA.id}/studies/${idStudyA}`, cookie, 'PATCH', {
          title: 'Illegal',
        }),
        requestJson<unknown>(
          app,
          env,
          `/api/masjids/${masjidA.id}/studies/${idStudyA}`,
          cookie,
          'DELETE',
        ),
        requestJson<unknown>(app, env, `/api/masjids/${masjidA.id}/announcements`, cookie, 'POST', {
          title: 'Illegal',
          body: 'Illegal',
          startsAt: '2026-12-18',
        }),
        requestJson<unknown>(
          app,
          env,
          `/api/masjids/${masjidA.id}/announcements/${idAnnA}`,
          cookie,
          'PATCH',
          { title: 'Illegal' },
        ),
        requestJson<unknown>(
          app,
          env,
          `/api/masjids/${masjidA.id}/announcements/${idAnnA}`,
          cookie,
          'DELETE',
        ),
      ]);
      for (const check of checks) {
        expect(check.res.status).toBe(403);
        assertCleanIndonesianError(check.body, 'FORBIDDEN');
      }
    }

    // Secretary cannot mutate cash ledger (403)
    const secCashWrite = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      secretaryA.cookie,
      'POST',
      { commandId: randomUUID(), expectedRevision: 1, kind: 'opening', amount: 1000 },
    );
    expect(secCashWrite.res.status).toBe(403);

    // Dual-role: adminA (admin in A, treasurer in B) is rejected 403 when writing schedules/studies/announcements in Masjid B
    const dualWrites = await Promise.all([
      requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidB.id}/friday-schedules`,
        adminA.cookie,
        'PUT',
        { fridayDate: '2026-12-25', khatib: 'Illegal B' },
      ),
      requestJson<unknown>(app, env, `/api/masjids/${masjidB.id}/studies`, adminA.cookie, 'POST', {
        title: 'Illegal B',
        dayOfWeek: 3,
        startTime: '08:00',
        speaker: 'Illegal B',
      }),
      requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidB.id}/announcements`,
        adminA.cookie,
        'POST',
        { title: 'Illegal B', body: 'Illegal B', startsAt: '2026-12-18' },
      ),
    ]);
    for (const check of dualWrites) {
      expect(check.res.status).toBe(403);
      assertCleanIndonesianError(check.body, 'FORBIDDEN');
    }

    // Cross-tenant IDOR: adminB uses Masjid A entity IDs on Masjid B endpoints -> 404 NOT_FOUND with 0 mutations and 0 audit rows!
    const idorChecks = await Promise.all([
      requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidB.id}/friday-schedules/${idSchedA}`,
        adminB.cookie,
        'DELETE',
      ),
      requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidB.id}/studies/${idStudyA}`,
        adminB.cookie,
        'PATCH',
        { title: 'Hijack' },
      ),
      requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidB.id}/studies/${idStudyA}`,
        adminB.cookie,
        'DELETE',
      ),
      requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidB.id}/announcements/${idAnnA}`,
        adminB.cookie,
        'PATCH',
        { title: 'Hijack' },
      ),
      requestJson<unknown>(
        app,
        env,
        `/api/masjids/${masjidB.id}/announcements/${idAnnA}`,
        adminB.cookie,
        'DELETE',
      ),
    ]);
    for (const check of idorChecks) {
      expect(check.res.status).toBe(404);
      assertCleanIndonesianError(check.body, 'NOT_FOUND');
    }

    // Verify Masjid A still intact with only the 3 initial audit events, and Masjid B has 0 rows & 0 audits
    expect(await countScheduleRowsAndAudits(ctx.db, masjidA.id)).toEqual({
      fridaySchedules: 1,
      studies: 1,
      announcements: 1,
      audits: 3,
    });
    expect(await countScheduleRowsAndAudits(ctx.db, masjidB.id)).toEqual({
      fridaySchedules: 0,
      studies: 0,
      announcements: 0,
      audits: 0,
    });

    // Unknown ID & double-DELETE never write orphan audit events
    const delTwice1 = await requestJson<{ deletedId: string }>(
      app,
      env,
      `/api/masjids/${masjidA.id}/friday-schedules/${idSchedA}`,
      adminA.cookie,
      'DELETE',
    );
    expect(delTwice1.res.status).toBe(200);
    const delTwice2 = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjidA.id}/friday-schedules/${idSchedA}`,
      adminA.cookie,
      'DELETE',
    );
    expect(delTwice2.res.status).toBe(404);

    // Only 1 extra audit event for the first DELETE; 0 for the second 404 DELETE
    expect((await countScheduleRowsAndAudits(ctx.db, masjidA.id)).audits).toBe(4);
  });
});
