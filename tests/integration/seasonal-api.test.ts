import { moneyClient } from './support/money-client';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import type {
  ApiResult,
  InviteDto,
  MasjidDto,
  MeDto,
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
} from '../../src/shared/contracts';
import type { Role } from '../../src/shared/rbac';
import { createWorkerApp } from '../../src/worker/app';
import type { WorkerEnv } from '../../src/worker/env';
import { createTestDb } from './support/test-db';

interface CreatedInviteDto extends InviteDto {
  token: string;
}

type ZakatPeriodWithSummaryDto = ZakatPeriodDto & { summary: ZakatSummaryDto };
type QurbanPeriodWithSummaryDto = QurbanPeriodDto & { summary: QurbanSummaryDto };
type QurbanAnimalWithParticipantsDto = QurbanAnimalDto & {
  participantCount: number;
  participants: QurbanParticipantDto[];
};

interface ZakatReceiptsResponseDto {
  receipts: ZakatReceiptDto[];
  summary: ZakatSummaryDto;
}

interface AuditSnapshot {
  id: string;
  masjid_id: string;
  actor_user_id: string;
  module: string;
  action: string;
  entity_ids_json: string;
  reason: string;
  command_id: string;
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
        city: 'Sleman',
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
  method: 'GET' | 'POST' | 'PATCH' = 'GET',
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

async function countSeasonalRows(
  db: D1Database,
  masjidId: string,
): Promise<{
  zakatPeriods: number;
  zakatReceipts: number;
  zakatMustahiks: number;
  zakatDistributions: number;
  qurbanPeriods: number;
  qurbanAnimals: number;
  qurbanParticipants: number;
  qurbanDistributions: number;
  zakatAudits: number;
  qurbanAudits: number;
}> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM zakat_periods WHERE masjid_id = ?) AS zakatPeriods,
         (SELECT COUNT(*) FROM zakat_receipts WHERE masjid_id = ?) AS zakatReceipts,
         (SELECT COUNT(*) FROM zakat_mustahiks WHERE masjid_id = ?) AS zakatMustahiks,
         (SELECT COUNT(*) FROM zakat_distributions WHERE masjid_id = ?) AS zakatDistributions,
         (SELECT COUNT(*) FROM qurban_periods WHERE masjid_id = ?) AS qurbanPeriods,
         (SELECT COUNT(*) FROM qurban_animals WHERE masjid_id = ?) AS qurbanAnimals,
         (SELECT COUNT(*) FROM qurban_participants WHERE masjid_id = ?) AS qurbanParticipants,
         (SELECT COUNT(*) FROM qurban_distributions WHERE masjid_id = ?) AS qurbanDistributions,
         (SELECT COUNT(*) FROM audit_events WHERE masjid_id = ? AND module = 'zakat') AS zakatAudits,
         (SELECT COUNT(*) FROM audit_events WHERE masjid_id = ? AND module = 'qurban') AS qurbanAudits`,
    )
    .bind(
      masjidId,
      masjidId,
      masjidId,
      masjidId,
      masjidId,
      masjidId,
      masjidId,
      masjidId,
      masjidId,
      masjidId,
    )
    .first<{
      zakatPeriods: number;
      zakatReceipts: number;
      zakatMustahiks: number;
      zakatDistributions: number;
      qurbanPeriods: number;
      qurbanAnimals: number;
      qurbanParticipants: number;
      qurbanDistributions: number;
      zakatAudits: number;
      qurbanAudits: number;
    }>();
  return (
    row ?? {
      zakatPeriods: -1,
      zakatReceipts: -1,
      zakatMustahiks: -1,
      zakatDistributions: -1,
      qurbanPeriods: -1,
      qurbanAnimals: -1,
      qurbanParticipants: -1,
      qurbanDistributions: -1,
      zakatAudits: -1,
      qurbanAudits: -1,
    }
  );
}

async function readSeasonalAudits(
  db: D1Database,
  masjidId: string,
  moduleName: 'zakat' | 'qurban',
): Promise<AuditSnapshot[]> {
  const rows = await db
    .prepare(
      `SELECT id, masjid_id, actor_user_id, module, action, entity_ids_json, reason, command_id, revision_after
       FROM audit_events
       WHERE masjid_id = ? AND module = ?
       ORDER BY rowid ASC`,
    )
    .bind(masjidId, moduleName)
    .all<AuditSnapshot>();
  return rows.results;
}

describe('Worker Wave 3 Modul D API: Zakat & Kurban (FR-13, FR-14)', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test.each(['IDR', 'USD'] as const)('%s Zakat lifecycle: periods, commandId idempotency (200/409 + concurrent race), 8 asnaf mustahiks, over-distribution guard, closed period, and zero ledger mutation', async (currency) => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = moneyClient(currency);
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      { name: 'Ketua Zakat', email: 'ketua-zakat@masjid.id', password: 'password-ketua-kuat' },
      '198.51.100.11',
    );
    const treasurer = await registerUser(
      app,
      env,
      {
        name: 'Bendahara Zakat',
        email: 'bendahara-zakat@masjid.id',
        password: 'password-bendahara-kuat',
      },
      '198.51.100.12',
    );
    const secretary = await registerUser(
      app,
      env,
      {
        name: 'Sekretaris Zakat',
        email: 'sekretaris-zakat@masjid.id',
        password: 'password-sekretaris-kuat',
      },
      '198.51.100.13',
    );

    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Ikhlas',
      slug: 'al-ikhlas-zakat',
    });
    await inviteAndJoin(app, env, admin.cookie, masjid.id, treasurer.cookie, 'treasurer');
    await inviteAndJoin(app, env, admin.cookie, masjid.id, secretary.cookie, 'secretary');

    // 1. Create Zakat period (with default fitrahRiceGramsPerPerson = 2500)
    const createPeriod = await requestJson<ZakatPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods`,
      treasurer.cookie,
      'POST',
      {
        title: 'Ramadhan 1448H',
        year: 2027,
        fitrahMoneyPerPerson: 45_000,
      },
    );
    expect(createPeriod.res.status).toBe(201);
    expect(createPeriod.body.ok).toBe(true);
    if (!createPeriod.body.ok) throw new Error('expected period created');
    const period = createPeriod.body.data;
    expect(period.fitrahRiceGramsPerPerson).toBe(2500);
    expect(period.status).toBe('open');
    expect(period.summary.collectedMoneyAmount).toBe(0);

    // Invalid period creation fails cleanly
    const badPeriod = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods`,
      admin.cookie,
      'POST',
      {
        title: '',
        year: 1999,
        fitrahMoneyPerPerson: -100,
      },
    );
    expect(badPeriod.res.status).toBe(400);
    assertCleanIndonesianError(badPeriod.body, 'VALIDATION_ERROR');

    // Update period rice standard to 2800 grams
    const patchPeriod = await requestJson<ZakatPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods/${period.id}`,
      secretary.cookie,
      'PATCH',
      { fitrahRiceGramsPerPerson: 2800 },
    );
    expect(patchPeriod.res.status).toBe(200);
    if (!patchPeriod.body.ok) throw new Error('expected period patched');
    expect(patchPeriod.body.data.fitrahRiceGramsPerPerson).toBe(2800);

    // 2. Zakat receipt validation + commandId UUID v4 idempotency
    const badCommand = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        commandId: 'not-a-uuid',
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'Budi',
        moneyAmount: 45_000,
      },
    );
    expect(badCommand.res.status).toBe(400);
    assertCleanIndonesianError(badCommand.body, 'VALIDATION_ERROR');

    const zeroAmountReceipt = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        commandId: randomUUID(),
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'Budi',
        moneyAmount: 0,
        riceGrams: 0,
      },
    );
    expect(zeroAmountReceipt.res.status).toBe(400);
    assertCleanIndonesianError(zeroAmountReceipt.body, 'VALIDATION_ERROR');

    const cmd1 = randomUUID();
    const receiptPayload = {
      periodId: period.id,
      commandId: cmd1,
      date: '2027-03-20',
      kind: 'fitrah',
      muzakiName: 'Keluarga H. Ahmad',
      soulCount: 4,
      moneyAmount: 180_000,
      riceGrams: 2800,
      note: 'Tunai dan beras 2,8 kg',
    };

    const createReceipt1 = await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      treasurer.cookie,
      'POST',
      receiptPayload,
    );
    expect(createReceipt1.res.status).toBe(201);
    if (!createReceipt1.body.ok) throw new Error('expected receipt created');
    const savedReceipt1 = createReceipt1.body.data;
    expect(savedReceipt1.commandId).toBe(cmd1);
    expect(savedReceipt1.moneyAmount).toBe(180_000);
    expect(savedReceipt1.riceGrams).toBe(2800);

    // Exact retry -> 200 with existing receipt, zero duplicate row or audit
    const retryExact = await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      treasurer.cookie,
      'POST',
      receiptPayload,
    );
    expect(retryExact.res.status).toBe(200);
    if (!retryExact.body.ok) throw new Error('expected idempotent 200');
    expect(retryExact.body.data.id).toBe(savedReceipt1.id);

    // Same commandId with altered payload -> 409 DUPLICATE_COMMAND
    const retryMismatch = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      treasurer.cookie,
      'POST',
      {
        ...receiptPayload,
        moneyAmount: 200_000,
      },
    );
    expect(retryMismatch.res.status).toBe(409);
    assertCleanIndonesianError(retryMismatch.body, 'DUPLICATE_COMMAND');

    // Concurrent race on new commandId with identical payload -> strictly 1 row inserted (one 201, one 200)
    const raceCmd = randomUUID();
    const racePayload = {
      periodId: period.id,
      commandId: raceCmd,
      date: '2027-03-21',
      kind: 'mal',
      muzakiName: 'Ibu Fatimah',
      moneyAmount: 500_000,
    };
    const [raceA, raceB] = await Promise.all([
      requestJson<ZakatReceiptDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/zakat/receipts`,
        treasurer.cookie,
        'POST',
        racePayload,
      ),
      requestJson<ZakatReceiptDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/zakat/receipts`,
        secretary.cookie,
        'POST',
        racePayload,
      ),
    ]);
    const raceStatuses = [raceA.res.status, raceB.res.status].sort((a, b) => a - b);
    expect(raceStatuses).toEqual([200, 201]);
    if (!raceA.body.ok || !raceB.body.ok) throw new Error('expected both race responses ok');
    expect(raceA.body.data.id).toBe(raceB.body.data.id);

    // Concurrent race on new commandId with conflicting payloads -> strictly 1 succeeds (201) and 1 fails (409 DUPLICATE_COMMAND)
    const conflictCmd = randomUUID();
    const [conflictA, conflictB] = await Promise.all([
      requestJson<ZakatReceiptDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/zakat/receipts`,
        treasurer.cookie,
        'POST',
        {
          periodId: period.id,
          commandId: conflictCmd,
          date: '2027-03-21',
          kind: 'fidyah',
          muzakiName: 'Pak Ali',
          moneyAmount: 100_000,
        },
      ),
      requestJson<ZakatReceiptDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/zakat/receipts`,
        secretary.cookie,
        'POST',
        {
          periodId: period.id,
          commandId: conflictCmd,
          date: '2027-03-21',
          kind: 'fidyah',
          muzakiName: 'Pak Ali',
          moneyAmount: 250_000,
        },
      ),
    ]);
    const conflictStatuses = [conflictA.res.status, conflictB.res.status].sort((a, b) => a - b);
    expect(conflictStatuses).toEqual([201, 409]);
    const conflictErr = conflictA.res.status === 409 ? conflictA.body : conflictB.body;
    assertCleanIndonesianError(conflictErr, 'DUPLICATE_COMMAND');

    // Verify receipts summary (180_000 + 500_000 + (100_000 or 250_000))
    const winnerMoney = conflictA.res.status === 201 ? 100_000 : 250_000;
    const listReceipts = await requestJson<ZakatReceiptsResponseDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts?periodId=${period.id}`,
      admin.cookie,
    );
    expect(listReceipts.res.status).toBe(200);
    if (!listReceipts.body.ok) throw new Error('expected receipts list');
    expect(listReceipts.body.data.receipts).toHaveLength(3);
    expect(listReceipts.body.data.summary).toMatchObject({
      collectedMoneyAmount: 680_000 + winnerMoney,
      collectedRiceGrams: 2800,
      receiptCount: 3,
      totalSouls: 6,
    });

    // 3. Mustahiks across all 8 asnaf
    const asnafs = [
      'fakir',
      'miskin',
      'amil',
      'mualaf',
      'riqab',
      'gharimin',
      'fisabilillah',
      'ibnu_sabil',
    ] as const;
    const mustahikIds: string[] = [];
    for (const asnaf of asnafs) {
      const mRes = await requestJson<ZakatMustahikDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/zakat/mustahiks`,
        secretary.cookie,
        'POST',
        {
          periodId: period.id,
          name: `Penerima ${asnaf}`,
          asnaf,
          area: 'RT 03',
          priorityNote: `Catatan ${asnaf}`,
        },
      );
      expect(mRes.res.status).toBe(201);
      if (!mRes.body.ok) throw new Error('expected mustahik created');
      mustahikIds.push(mRes.body.data.id);
    }

    const filterFakir = await requestJson<ZakatMustahikDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/mustahiks?periodId=${period.id}&asnaf=fakir`,
      admin.cookie,
    );
    expect(filterFakir.res.status).toBe(200);
    if (!filterFakir.body.ok) throw new Error('expected mustahik filter');
    expect(filterFakir.body.data).toHaveLength(1);
    expect(filterFakir.body.data[0]?.asnaf).toBe('fakir');

    const firstMustahikId = mustahikIds[0] ?? '';
    const patchMustahik = await requestJson<ZakatMustahikDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/mustahiks/${firstMustahikId}`,
      secretary.cookie,
      'PATCH',
      { area: 'RT 04 RW 02', priorityNote: 'Prioritas lansia' },
    );
    expect(patchMustahik.res.status).toBe(200);
    if (!patchMustahik.body.ok) throw new Error('expected mustahik patched');
    expect(patchMustahik.body.data.area).toBe('RT 04 RW 02');

    // 4. Distributions & Over-Distribution Guard
    const validDist = await requestJson<ZakatDistributionDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        mustahikId: firstMustahikId,
        date: '2027-03-25',
        moneyAmount: 500_000,
        riceGrams: 2800,
        status: 'planned',
      },
    );
    expect(validDist.res.status).toBe(201);
    if (!validDist.body.ok) throw new Error('expected valid dist');
    expect(validDist.body.data.status).toBe('planned');
    expect(validDist.body.data.distributedAt).toBeNull();

    // Exceeds collected money (500_000 + 500_000 = 1_000_000 > collected) -> 400 OVER_DISTRIBUTION_CONFIRM_REQUIRED
    const overMoneyBlocked = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        mustahikId: mustahikIds[1] ?? '',
        date: '2027-03-26',
        moneyAmount: 500_000,
        riceGrams: 0,
        status: 'distributed',
      },
    );
    expect(overMoneyBlocked.res.status).toBe(400);
    assertCleanIndonesianError(overMoneyBlocked.body, 'OVER_DISTRIBUTION_CONFIRM_REQUIRED');

    if (currency === 'USD') expect(JSON.stringify(overMoneyBlocked.body)).toContain('USD');
    // Exceeds collected rice (2800 + 500 = 3300 > 2800) without confirm -> 400 OVER_DISTRIBUTION_CONFIRM_REQUIRED
    const overRiceBlocked = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        mustahikId: mustahikIds[1] ?? '',
        date: '2027-03-26',
        moneyAmount: 0,
        riceGrams: 500,
        status: 'planned',
      },
    );
    expect(overRiceBlocked.res.status).toBe(400);
    assertCleanIndonesianError(overRiceBlocked.body, 'OVER_DISTRIBUTION_CONFIRM_REQUIRED');

    // Confirm over-distribution -> 201 + audit reason recorded
    const overConfirmed = await requestJson<ZakatDistributionDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        mustahikId: mustahikIds[1] ?? '',
        date: '2027-03-26',
        moneyAmount: 500_000,
        riceGrams: 500,
        status: 'distributed',
        confirmOverDistribution: true,
      },
    );
    expect(overConfirmed.res.status).toBe(201);
    if (!overConfirmed.body.ok) throw new Error('expected confirmed over-dist');
    expect(overConfirmed.body.data.distributedAt).not.toBeNull();

    // PATCH planned -> distributed while total is over-distributed requires confirmation
    const patchDistBlocked = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions/${validDist.body.data.id}`,
      treasurer.cookie,
      'PATCH',
      { status: 'distributed' },
    );
    expect(patchDistBlocked.res.status).toBe(400);
    assertCleanIndonesianError(patchDistBlocked.body, 'OVER_DISTRIBUTION_CONFIRM_REQUIRED');

    const patchDistConfirmed = await requestJson<ZakatDistributionDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions/${validDist.body.data.id}`,
      treasurer.cookie,
      'PATCH',
      { status: 'distributed', confirmOverDistribution: true },
    );
    expect(patchDistConfirmed.res.status).toBe(200);
    if (!patchDistConfirmed.body.ok) throw new Error('expected patch dist confirmed');
    expect(patchDistConfirmed.body.data.status).toBe('distributed');
    expect(patchDistConfirmed.body.data.distributedAt).not.toBeNull();

    // Reducing an over-distributed amount works without confirmOverDistribution; zeroing both fails 400
    const reduceOver = await requestJson<ZakatDistributionDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions/${overConfirmed.body.data.id}`,
      treasurer.cookie,
      'PATCH',
      { moneyAmount: 450_000 },
    );
    expect(reduceOver.res.status).toBe(200);

    const zeroPatchDist = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions/${overConfirmed.body.data.id}`,
      treasurer.cookie,
      'PATCH',
      { moneyAmount: 0, riceGrams: 0 },
    );
    expect(zeroPatchDist.res.status).toBe(400);
    assertCleanIndonesianError(zeroPatchDist.body, 'VALIDATION_ERROR');

    // Verify GET /zakat/periods summary reflects over-distribution flags
    const periodsList = await requestJson<ZakatPeriodWithSummaryDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods`,
      admin.cookie,
    );
    expect(periodsList.res.status).toBe(200);
    if (!periodsList.body.ok) throw new Error('expected periods list');
    expect(periodsList.body.data[0]?.summary).toMatchObject({
      collectedMoneyAmount: 680_000 + winnerMoney,
      collectedRiceGrams: 2800,
      distributedMoneyAmount: 950_000,
      distributedRiceGrams: 3300,
      isMoneyOverDistributed: true,
      isRiceOverDistributed: true,
      mustahikCount: 8,
      distributedCount: 2,
      plannedCount: 0,
    });

    // 5. Close period -> idempotent retry STILL returns 200, while new mutations fail 409 PERIOD_CLOSED
    const closePeriod = await requestJson<ZakatPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods/${period.id}`,
      admin.cookie,
      'PATCH',
      { status: 'closed' },
    );
    expect(closePeriod.res.status).toBe(200);

    // Idempotent retry on closed period MUST still return 200!
    const retryAfterClose = await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      treasurer.cookie,
      'POST',
      receiptPayload,
    );
    expect(retryAfterClose.res.status).toBe(200);
    if (!retryAfterClose.body.ok) throw new Error('expected retry on closed period 200');
    expect(retryAfterClose.body.data.id).toBe(savedReceipt1.id);

    const beforeClosedCounts = await countSeasonalRows(ctx.db, masjid.id);

    const closedReceipt = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        commandId: randomUUID(),
        date: '2027-03-27',
        kind: 'mal',
        muzakiName: 'Pak Umar',
        moneyAmount: 100_000,
      },
    );
    expect(closedReceipt.res.status).toBe(409);
    assertCleanIndonesianError(closedReceipt.body, 'PERIOD_CLOSED');

    const closedMustahik = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/mustahiks`,
      secretary.cookie,
      'POST',
      { periodId: period.id, name: 'Baru', asnaf: 'fakir' },
    );
    expect(closedMustahik.res.status).toBe(409);
    assertCleanIndonesianError(closedMustahik.body, 'PERIOD_CLOSED');

    const closedPatchMustahik = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/mustahiks/${firstMustahikId}`,
      secretary.cookie,
      'PATCH',
      { area: 'RT 99' },
    );
    expect(closedPatchMustahik.res.status).toBe(409);
    assertCleanIndonesianError(closedPatchMustahik.body, 'PERIOD_CLOSED');

    const closedDist = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        mustahikId: firstMustahikId,
        date: '2027-03-27',
        moneyAmount: 50_000,
        confirmOverDistribution: true,
      },
    );
    expect(closedDist.res.status).toBe(409);
    assertCleanIndonesianError(closedDist.body, 'PERIOD_CLOSED');

    const closedPatchDist = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/distributions/${validDist.body.data.id}`,
      treasurer.cookie,
      'PATCH',
      { moneyAmount: 400_000 },
    );
    expect(closedPatchDist.res.status).toBe(409);
    assertCleanIndonesianError(closedPatchDist.body, 'PERIOD_CLOSED');

    expect(await countSeasonalRows(ctx.db, masjid.id)).toEqual(beforeClosedCounts);

    // Reopen closed period -> mutations succeed again
    const reopenPeriod = await requestJson<ZakatPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/periods/${period.id}`,
      admin.cookie,
      'PATCH',
      { status: 'open' },
    );
    expect(reopenPeriod.res.status).toBe(200);
    const afterReopenReceipt = await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/zakat/receipts`,
      treasurer.cookie,
      'POST',
      {
        periodId: period.id,
        commandId: randomUUID(),
        date: '2027-03-27',
        kind: 'infak_zakat',
        muzakiName: 'Hamba Allah',
        moneyAmount: 25_000,
      },
    );
    expect(afterReopenReceipt.res.status).toBe(201);

    // Check audits and confirm zero mutation to cash ledger
    const zakatAudits = await readSeasonalAudits(ctx.db, masjid.id, 'zakat');
    expect(zakatAudits.some((a) => a.action === 'create_zakat_receipt' && a.command_id === cmd1)).toBe(
      true,
    );
    expect(zakatAudits.some((a) => a.reason.trim().length > 0)).toBe(true);
    for (const audit of zakatAudits) {
      expect(audit.revision_after).toBeNull();
    }

    const ledgerCheck = await ctx.db
      .prepare(
        `SELECT
           (SELECT ledger_revision FROM masjids WHERE id = ?) AS rev,
           (SELECT COUNT(*) FROM entries WHERE masjid_id = ?) AS entries,
           (SELECT COUNT(*) FROM postings WHERE masjid_id = ?) AS postings`,
      )
      .bind(masjid.id, masjid.id, masjid.id)
      .first<{ rev: number; entries: number; postings: number }>();
    expect(ledgerCheck).toEqual({ rev: 1, entries: 0, postings: 0 });
  });

  test.each(['IDR', 'USD'] as const)('%s Kurban lifecycle: cow 7-share & goat 1-share caps, Promise.all concurrent last-slot race -> strictly 1 succeeds and 1 gets 409 ANIMAL_FULL, payments & distributions', async (currency) => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = moneyClient(currency);
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      { name: 'Ketua Kurban', email: 'ketua-kurban@masjid.id', password: 'password-ketua-kuat' },
      '198.51.100.21',
    );
    const secretary = await registerUser(
      app,
      env,
      {
        name: 'Sekretaris Kurban',
        email: 'sekretaris-kurban@masjid.id',
        password: 'password-sekretaris-kuat',
      },
      '198.51.100.22',
    );

    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Qurban',
      slug: 'al-qurban-masjid',
    });
    await inviteAndJoin(app, env, admin.cookie, masjid.id, secretary.cookie, 'secretary');

    // 1. Create Kurban period
    const createPeriod = await requestJson<QurbanPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/periods`,
      secretary.cookie,
      'POST',
      { title: 'Iduladha 1448H', year: 2027 },
    );
    expect(createPeriod.res.status).toBe(201);
    if (!createPeriod.body.ok) throw new Error('expected qurban period created');
    const period = createPeriod.body.data;

    // 2. Animal creation & share cap validation
    const badCowShares = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      secretary.cookie,
      'POST',
      { periodId: period.id, code: 'S-BAD', species: 'cow', maxShares: 8 },
    );
    expect(badCowShares.res.status).toBe(400);
    assertCleanIndonesianError(badCowShares.body, 'VALIDATION_ERROR');

    const badGoatShares = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      secretary.cookie,
      'POST',
      { periodId: period.id, code: 'K-BAD', species: 'goat', maxShares: 2 },
    );
    expect(badGoatShares.res.status).toBe(400);
    assertCleanIndonesianError(badGoatShares.body, 'VALIDATION_ERROR');

    const createCow = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      secretary.cookie,
      'POST',
      {
        periodId: period.id,
        code: 'S-01',
        species: 'cow',
        pricePerShare: 3_200_000,
        notes: 'Sapi Limosin',
      },
    );
    expect(createCow.res.status).toBe(201);
    if (!createCow.body.ok) throw new Error('expected cow created');
    const cow = createCow.body.data;
    expect(cow.maxShares).toBe(7);
    expect(cow.status).toBe('open');

    // Duplicate code in same period -> 409 CONFLICT
    const dupCode = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      admin.cookie,
      'POST',
      { periodId: period.id, code: 'S-01', species: 'cow' },
    );
    expect(dupCode.res.status).toBe(409);
    assertCleanIndonesianError(dupCode.body, 'CONFLICT');

    const createGoat = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      secretary.cookie,
      'POST',
      {
        periodId: period.id,
        code: 'K-01',
        species: 'goat',
        pricePerShare: 2_800_000,
      },
    );
    expect(createGoat.res.status).toBe(201);
    if (!createGoat.body.ok) throw new Error('expected goat created');
    const goat = createGoat.body.data;
    expect(goat.maxShares).toBe(1);

    // 3. Goat 1-share cap + concurrent Promise.all race on 1st slot -> strictly 1 succeeds, 1 gets 409 ANIMAL_FULL
    const [goatRaceA, goatRaceB] = await Promise.all([
      requestJson<QurbanParticipantDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/participants`,
        secretary.cookie,
        'POST',
        {
          animalId: goat.id,
          participantName: 'Pak Hasan',
          paidAmount: 2_800_000,
          paymentStatus: 'paid',
        },
      ),
      requestJson<QurbanParticipantDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/participants`,
        admin.cookie,
        'POST',
        {
          animalId: goat.id,
          participantName: 'Pak Husin',
          paidAmount: 2_800_000,
          paymentStatus: 'paid',
        },
      ),
    ]);
    const goatStatuses = [goatRaceA.res.status, goatRaceB.res.status].sort((a, b) => a - b);
    expect(goatStatuses).toEqual([201, 409]);
    const goatRejected = goatRaceA.res.status === 409 ? goatRaceA.body : goatRaceB.body;
    assertCleanIndonesianError(goatRejected, 'ANIMAL_FULL');

    // 4. Cow 7-share cap: add 6 participants sequentially, then race 2 parallel requests on the 7th slot!
    const cowParticipantIds: string[] = [];
    for (let i = 1; i <= 6; i += 1) {
      const pRes = await requestJson<QurbanParticipantDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/participants`,
        secretary.cookie,
        'POST',
        {
          animalId: cow.id,
          participantName: `Shohibul ${String(i)}`,
          onBehalfOf: `Keluarga ${String(i)}`,
          paidAmount: 1_500_000,
          paymentStatus: 'partial',
        },
      );
      expect(pRes.res.status).toBe(201);
      if (!pRes.body.ok) throw new Error('expected cow participant created');
      cowParticipantIds.push(pRes.body.data.id);
    }

    // Cannot shrink cow maxShares below current 6 participants
    const shrinkTooSmall = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals/${cow.id}`,
      secretary.cookie,
      'PATCH',
      { maxShares: 5 },
    );
    expect(shrinkTooSmall.res.status).toBe(400);
    assertCleanIndonesianError(shrinkTooSmall.body, 'VALIDATION_ERROR');

    // Concurrent 7th/8th slot race
    const [cowRaceA, cowRaceB] = await Promise.all([
      requestJson<QurbanParticipantDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/participants`,
        secretary.cookie,
        'POST',
        {
          animalId: cow.id,
          participantName: 'Shohibul 7A',
          paidAmount: 3_200_000,
          paymentStatus: 'paid',
        },
      ),
      requestJson<QurbanParticipantDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/participants`,
        admin.cookie,
        'POST',
        {
          animalId: cow.id,
          participantName: 'Shohibul 7B',
          paidAmount: 3_200_000,
          paymentStatus: 'paid',
        },
      ),
    ]);
    const cowRaceStatuses = [cowRaceA.res.status, cowRaceB.res.status].sort((a, b) => a - b);
    expect(cowRaceStatuses).toEqual([201, 409]);
    const cowRejected = cowRaceA.res.status === 409 ? cowRaceA.body : cowRaceB.body;
    assertCleanIndonesianError(cowRejected, 'ANIMAL_FULL');

    // Subsequent 8th sequential attempt also gets 409 ANIMAL_FULL
    const eighthAttempt = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants`,
      secretary.cookie,
      'POST',
      { animalId: cow.id, participantName: 'Shohibul 8' },
    );
    expect(eighthAttempt.res.status).toBe(409);
    assertCleanIndonesianError(eighthAttempt.body, 'ANIMAL_FULL');

    // Verify animal auto-status flipped to 'full' and DB participant counts are strictly 7 & 1
    const animalsList = await requestJson<QurbanAnimalWithParticipantsDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals?periodId=${period.id}`,
      admin.cookie,
    );
    expect(animalsList.res.status).toBe(200);
    if (!animalsList.body.ok) throw new Error('expected animals list');
    const cowRow = animalsList.body.data.find((a) => a.id === cow.id);
    const goatRow = animalsList.body.data.find((a) => a.id === goat.id);
    expect(cowRow?.status).toBe('full');
    expect(cowRow?.participantCount).toBe(7);
    expect(cowRow?.participants).toHaveLength(7);
    expect(goatRow?.status).toBe('full');
    expect(goatRow?.participantCount).toBe(1);

    // Attempting to reopen full cow while participantCount === maxShares -> 409 ANIMAL_FULL
    const reopenFullCow = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals/${cow.id}`,
      secretary.cookie,
      'PATCH',
      { status: 'open' },
    );
    expect(reopenFullCow.res.status).toBe(409);
    assertCleanIndonesianError(reopenFullCow.body, 'ANIMAL_FULL');

    // Auto status transitions on maxShares shrink/expand + concurrent POST /participants vs PATCH /animals TOCTOU guards
    const cow2Res = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      secretary.cookie,
      'POST',
      { periodId: period.id, code: 'S-02', species: 'cow', maxShares: 2 },
    );
    expect(cow2Res.res.status).toBe(201);
    if (!cow2Res.body.ok) throw new Error('expected cow2 created');
    const cow2 = cow2Res.body.data;

    const cow2P1 = await requestJson<QurbanParticipantDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants`,
      secretary.cookie,
      'POST',
      { animalId: cow2.id, participantName: 'Peserta S2-1' },
    );
    expect(cow2P1.res.status).toBe(201);

    // Shrink maxShares from 2 -> 1 flips open -> full; subsequent reopen fails 409 ANIMAL_FULL
    const shrinkToExact = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals/${cow2.id}`,
      secretary.cookie,
      'PATCH',
      { maxShares: 1 },
    );
    expect(shrinkToExact.res.status).toBe(200);
    if (!shrinkToExact.body.ok) throw new Error('expected shrink ok');
    expect(shrinkToExact.body.data.status).toBe('full');

    const reopenShrunk = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals/${cow2.id}`,
      secretary.cookie,
      'PATCH',
      { status: 'open' },
    );
    expect(reopenShrunk.res.status).toBe(409);
    assertCleanIndonesianError(reopenShrunk.body, 'ANIMAL_FULL');

    // Expand maxShares from 1 -> 2 flips full -> open
    const expandCow2 = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals/${cow2.id}`,
      secretary.cookie,
      'PATCH',
      { maxShares: 2 },
    );
    expect(expandCow2.res.status).toBe(200);
    if (!expandCow2.body.ok) throw new Error('expected expand ok');
    expect(expandCow2.body.data.status).toBe('open');

    // Concurrent race A: POST final share vs PATCH { status: 'open', notes } on 1/2 cow2
    const [racePart2, racePatchOpen] = await Promise.all([
      requestJson<QurbanParticipantDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/participants`,
        secretary.cookie,
        'POST',
        { animalId: cow2.id, participantName: 'Peserta S2-2' },
      ),
      requestJson<QurbanAnimalWithParticipantsDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/animals/${cow2.id}`,
        admin.cookie,
        'PATCH',
        { status: 'open', notes: 'Sinkron status paralel' },
      ),
    ]);
    expect(racePart2.res.status).toBe(201);
    expect([200, 409]).toContain(racePatchOpen.res.status);
    if (racePatchOpen.res.status === 409) {
      assertCleanIndonesianError(racePatchOpen.body, 'ANIMAL_FULL');
    }

    // Concurrent race B: POST final share vs PATCH { notes } on 1/2 cow3
    const cow3Res = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      secretary.cookie,
      'POST',
      { periodId: period.id, code: 'S-03', species: 'cow', maxShares: 2 },
    );
    expect(cow3Res.res.status).toBe(201);
    if (!cow3Res.body.ok) throw new Error('expected cow3 created');
    const cow3 = cow3Res.body.data;
    await requestJson<QurbanParticipantDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants`,
      secretary.cookie,
      'POST',
      { animalId: cow3.id, participantName: 'Peserta S3-1' },
    );

    const [racePart3, racePatchNotes3] = await Promise.all([
      requestJson<QurbanParticipantDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/participants`,
        secretary.cookie,
        'POST',
        { animalId: cow3.id, participantName: 'Peserta S3-2' },
      ),
      requestJson<QurbanAnimalWithParticipantsDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/qurban/animals/${cow3.id}`,
        admin.cookie,
        'PATCH',
        { notes: 'Catatan paralel saat penuh' },
      ),
    ]);
    expect(racePart3.res.status).toBe(201);
    expect(racePatchNotes3.res.status).toBe(200);

    // Neither cow2 nor cow3 may EVER end up full (2/2) with status === 'open'
    const postRaceAnimals = await requestJson<QurbanAnimalWithParticipantsDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals?periodId=${period.id}`,
      admin.cookie,
    );
    expect(postRaceAnimals.res.status).toBe(200);
    if (!postRaceAnimals.body.ok) throw new Error('expected post-race animals');
    const finalCow2 = postRaceAnimals.body.data.find((a) => a.id === cow2.id);
    const finalCow3 = postRaceAnimals.body.data.find((a) => a.id === cow3.id);
    expect(finalCow2?.participantCount).toBe(2);
    expect(finalCow2?.status).toBe('full');
    expect(finalCow3?.participantCount).toBe(2);
    expect(finalCow3?.status).toBe('full');

    // Also verify expected period summary counts later: mark cow2 & cow3 expectations!

    // 5. Patch participant payment status (still allowed while animal is full and period is open)
    const firstCowParticipant = cowParticipantIds[0] ?? '';
    const patchParticipant = await requestJson<QurbanParticipantDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants/${firstCowParticipant}`,
      secretary.cookie,
      'PATCH',
      { paidAmount: 3_200_000, paymentStatus: 'paid', onBehalfOf: 'Keluarga Besar 1' },
    );
    expect(patchParticipant.res.status).toBe(200);
    if (!patchParticipant.body.ok) throw new Error('expected participant patched');
    expect(patchParticipant.body.data.paymentStatus).toBe('paid');
    expect(patchParticipant.body.data.paidAmount).toBe(3_200_000);

    // Patch animal to slaughtered -> adding participant to spare-slot slaughtered animal gets 409 CONFLICT
    const sheep = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      secretary.cookie,
      'POST',
      { periodId: period.id, code: 'D-01', species: 'sheep' },
    );
    expect(sheep.res.status).toBe(201);
    if (!sheep.body.ok) throw new Error('expected sheep created');
    const slaughterSheep = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals/${sheep.body.data.id}`,
      secretary.cookie,
      'PATCH',
      { status: 'slaughtered' },
    );
    expect(slaughterSheep.res.status).toBe(200);
    const addToSlaughtered = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants`,
      secretary.cookie,
      'POST',
      { animalId: sheep.body.data.id, participantName: 'Telat' },
    );
    expect(addToSlaughtered.res.status).toBe(409);
    assertCleanIndonesianError(addToSlaughtered.body, 'CONFLICT');

    // 6. Kurban meat distributions
    const createDist = await requestJson<QurbanDistributionDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/distributions`,
      secretary.cookie,
      'POST',
      {
        periodId: period.id,
        recipientGroup: 'Warga RT 01-05',
        packetCount: 140,
        distributedAt: '2027-05-17',
        note: '1 kg per kantong',
      },
    );
    expect(createDist.res.status).toBe(201);
    if (!createDist.body.ok) throw new Error('expected qurban dist');
    expect(createDist.body.data.packetCount).toBe(140);

    const listDist = await requestJson<QurbanDistributionDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/distributions?periodId=${period.id}`,
      admin.cookie,
    );
    expect(listDist.res.status).toBe(200);
    if (!listDist.body.ok) throw new Error('expected qurban dist list');
    expect(listDist.body.data).toHaveLength(1);

    // Check qurban periods summary
    const periodsList = await requestJson<QurbanPeriodWithSummaryDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/periods`,
      admin.cookie,
    );
    expect(periodsList.res.status).toBe(200);
    if (!periodsList.body.ok) throw new Error('expected qurban periods');
    expect(periodsList.body.data[0]?.summary).toMatchObject({
      animalCount: 5,
      cowCount: 3,
      goatSheepCount: 2,
      totalSharesMax: 13,
      participantCount: 12,
      totalPackets: 140,
    });

    // 7. Close qurban period -> reject all child writes with 409 PERIOD_CLOSED
    const closeQurban = await requestJson<QurbanPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/periods/${period.id}`,
      admin.cookie,
      'PATCH',
      { status: 'closed' },
    );
    expect(closeQurban.res.status).toBe(200);

    const beforeClosed = await countSeasonalRows(ctx.db, masjid.id);

    const closedAnimal = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      secretary.cookie,
      'POST',
      { periodId: period.id, code: 'K-02', species: 'goat' },
    );
    expect(closedAnimal.res.status).toBe(409);
    assertCleanIndonesianError(closedAnimal.body, 'PERIOD_CLOSED');

    const closedPatchAnimal = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals/${cow.id}`,
      secretary.cookie,
      'PATCH',
      { notes: 'Ubah saat tutup' },
    );
    expect(closedPatchAnimal.res.status).toBe(409);
    assertCleanIndonesianError(closedPatchAnimal.body, 'PERIOD_CLOSED');

    const closedPatchParticipant = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants/${firstCowParticipant}`,
      secretary.cookie,
      'PATCH',
      { paidAmount: 0 },
    );
    expect(closedPatchParticipant.res.status).toBe(409);
    assertCleanIndonesianError(closedPatchParticipant.body, 'PERIOD_CLOSED');

    const closedQurbanDist = await requestJson<unknown>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/distributions`,
      secretary.cookie,
      'POST',
      { periodId: period.id, recipientGroup: 'Tambahan', packetCount: 5 },
    );
    expect(closedQurbanDist.res.status).toBe(409);
    assertCleanIndonesianError(closedQurbanDist.body, 'PERIOD_CLOSED');

    expect(await countSeasonalRows(ctx.db, masjid.id)).toEqual(beforeClosed);
  });

  test('enforces 4-role RBAC (auditor read-only 403 on all writes) and strict cross-tenant & cross-period isolation', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const adminA = await registerUser(
      app,
      env,
      { name: 'Admin A', email: 'admin-a-s@masjid.id', password: 'password-admin-a-kuat' },
      '198.51.100.31',
    );
    const adminB = await registerUser(
      app,
      env,
      { name: 'Admin B', email: 'admin-b-s@masjid.id', password: 'password-admin-b-kuat' },
      '198.51.100.32',
    );
    const auditorB = await registerUser(
      app,
      env,
      { name: 'Auditor B', email: 'auditor-b-s@masjid.id', password: 'password-auditor-b-kuat' },
      '198.51.100.33',
    );

    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Alpha',
      slug: 'alpha-seasonal',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid Beta',
      slug: 'beta-seasonal',
    });
    // adminA is also an auditor in Masjid B -> still must get 403 on writes to Masjid B!
    await inviteAndJoin(app, env, adminB.cookie, masjidB.id, adminA.cookie, 'auditor');
    await inviteAndJoin(app, env, adminB.cookie, masjidB.id, auditorB.cookie, 'auditor');

    // Seed entities in Masjid A (2 zakat periods + 1 qurban period) and Masjid B (1 zakat + 1 qurban)
    const zpA1 = await requestJson<ZakatPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/zakat/periods`,
      adminA.cookie,
      'POST',
      { title: 'A Zakat 1', year: 2027, fitrahMoneyPerPerson: 40_000 },
    );
    const zpA2 = await requestJson<ZakatPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/zakat/periods`,
      adminA.cookie,
      'POST',
      { title: 'A Zakat 2', year: 2028, fitrahMoneyPerPerson: 45_000 },
    );
    const zpB = await requestJson<ZakatPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/zakat/periods`,
      adminB.cookie,
      'POST',
      { title: 'B Zakat', year: 2027, fitrahMoneyPerPerson: 50_000 },
    );
    expect(zpA1.body.ok && zpA2.body.ok && zpB.body.ok).toBe(true);
    if (!zpA1.body.ok || !zpA2.body.ok || !zpB.body.ok) throw new Error('seed zakat periods failed');

    const mA2 = await requestJson<ZakatMustahikDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/zakat/mustahiks`,
      adminA.cookie,
      'POST',
      { periodId: zpA2.body.data.id, name: 'Mustahik A2', asnaf: 'fakir' },
    );
    const mB = await requestJson<ZakatMustahikDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/zakat/mustahiks`,
      adminB.cookie,
      'POST',
      { periodId: zpB.body.data.id, name: 'Mustahik B', asnaf: 'miskin' },
    );
    expect(mA2.body.ok && mB.body.ok).toBe(true);
    if (!mA2.body.ok || !mB.body.ok) throw new Error('seed mustahiks failed');

    await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/zakat/receipts`,
      adminB.cookie,
      'POST',
      {
        periodId: zpB.body.data.id,
        commandId: randomUUID(),
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'Muzaki B',
        moneyAmount: 500_000,
      },
    );
    const dB = await requestJson<ZakatDistributionDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/zakat/distributions`,
      adminB.cookie,
      'POST',
      {
        periodId: zpB.body.data.id,
        mustahikId: mB.body.data.id,
        date: '2027-03-21',
        moneyAmount: 100_000,
      },
    );
    if (!dB.body.ok) throw new Error('seed zakat dist B failed');

    const qpB = await requestJson<QurbanPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/qurban/periods`,
      adminB.cookie,
      'POST',
      { title: 'B Kurban', year: 2027 },
    );
    if (!qpB.body.ok) throw new Error('seed qurban period B failed');

    const animalB = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/qurban/animals`,
      adminB.cookie,
      'POST',
      { periodId: qpB.body.data.id, code: 'B-S1', species: 'cow' },
    );
    if (!animalB.body.ok) throw new Error('seed animal B failed');

    const partB = await requestJson<QurbanParticipantDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/qurban/participants`,
      adminB.cookie,
      'POST',
      { animalId: animalB.body.data.id, participantName: 'Peserta B' },
    );
    if (!partB.body.ok) throw new Error('seed participant B failed');

    // 1. Unauthenticated -> 401
    for (const path of [
      `/api/masjids/${masjidA.id}/zakat/periods`,
      `/api/masjids/${masjidA.id}/qurban/periods`,
    ]) {
      const unauth = await requestJson<unknown>(app, env, path, null, 'GET');
      expect(unauth.res.status).toBe(401);
      assertCleanIndonesianError(unauth.body, 'UNAUTHORIZED');
    }

    // 2. Auditor can GET Masjid B, but gets 403 FORBIDDEN on ALL POST/PATCH in Masjid B (including adminA who is auditor in B!)
    for (const getPath of [
      `/api/masjids/${masjidB.id}/zakat/periods`,
      `/api/masjids/${masjidB.id}/zakat/receipts?periodId=${zpB.body.data.id}`,
      `/api/masjids/${masjidB.id}/zakat/mustahiks?periodId=${zpB.body.data.id}`,
      `/api/masjids/${masjidB.id}/zakat/distributions?periodId=${zpB.body.data.id}`,
      `/api/masjids/${masjidB.id}/qurban/periods`,
      `/api/masjids/${masjidB.id}/qurban/animals?periodId=${qpB.body.data.id}`,
      `/api/masjids/${masjidB.id}/qurban/distributions?periodId=${qpB.body.data.id}`,
    ]) {
      const readRes = await requestJson<unknown>(app, env, getPath, auditorB.cookie, 'GET');
      expect(readRes.res.status).toBe(200);
    }

    const beforeCountsA = await countSeasonalRows(ctx.db, masjidA.id);
    const beforeCountsB = await countSeasonalRows(ctx.db, masjidB.id);

    const writeAttempts: {
      cookie: string;
      method: 'POST' | 'PATCH';
      path: string;
      payload: unknown;
    }[] = [
      {
        cookie: auditorB.cookie,
        method: 'POST',
        path: `/api/masjids/${masjidB.id}/zakat/periods`,
        payload: { title: 'Hacked', year: 2027, fitrahMoneyPerPerson: 1 },
      },
      {
        cookie: adminA.cookie,
        method: 'PATCH',
        path: `/api/masjids/${masjidB.id}/zakat/periods/${zpB.body.data.id}`,
        payload: { status: 'closed' },
      },
      {
        cookie: auditorB.cookie,
        method: 'POST',
        path: `/api/masjids/${masjidB.id}/zakat/receipts`,
        payload: {
          periodId: zpB.body.data.id,
          commandId: randomUUID(),
          date: '2027-03-20',
          kind: 'fitrah',
          muzakiName: 'X',
          moneyAmount: 1000,
        },
      },
      {
        cookie: auditorB.cookie,
        method: 'POST',
        path: `/api/masjids/${masjidB.id}/zakat/mustahiks`,
        payload: { periodId: zpB.body.data.id, name: 'X', asnaf: 'fakir' },
      },
      {
        cookie: auditorB.cookie,
        method: 'PATCH',
        path: `/api/masjids/${masjidB.id}/zakat/mustahiks/${mB.body.data.id}`,
        payload: { name: 'X' },
      },
      {
        cookie: auditorB.cookie,
        method: 'POST',
        path: `/api/masjids/${masjidB.id}/zakat/distributions`,
        payload: {
          periodId: zpB.body.data.id,
          mustahikId: mB.body.data.id,
          date: '2027-03-20',
          moneyAmount: 1000,
        },
      },
      {
        cookie: auditorB.cookie,
        method: 'PATCH',
        path: `/api/masjids/${masjidB.id}/zakat/distributions/${dB.body.data.id}`,
        payload: { moneyAmount: 2000 },
      },
      {
        cookie: auditorB.cookie,
        method: 'POST',
        path: `/api/masjids/${masjidB.id}/qurban/periods`,
        payload: { title: 'Hacked', year: 2027 },
      },
      {
        cookie: adminA.cookie,
        method: 'PATCH',
        path: `/api/masjids/${masjidB.id}/qurban/periods/${qpB.body.data.id}`,
        payload: { status: 'closed' },
      },
      {
        cookie: auditorB.cookie,
        method: 'POST',
        path: `/api/masjids/${masjidB.id}/qurban/animals`,
        payload: { periodId: qpB.body.data.id, code: 'H-1', species: 'goat' },
      },
      {
        cookie: auditorB.cookie,
        method: 'PATCH',
        path: `/api/masjids/${masjidB.id}/qurban/animals/${animalB.body.data.id}`,
        payload: { notes: 'Hacked' },
      },
      {
        cookie: auditorB.cookie,
        method: 'POST',
        path: `/api/masjids/${masjidB.id}/qurban/participants`,
        payload: { animalId: animalB.body.data.id, participantName: 'Hacked' },
      },
      {
        cookie: auditorB.cookie,
        method: 'PATCH',
        path: `/api/masjids/${masjidB.id}/qurban/participants/${partB.body.data.id}`,
        payload: { paymentStatus: 'paid' },
      },
      {
        cookie: auditorB.cookie,
        method: 'POST',
        path: `/api/masjids/${masjidB.id}/qurban/distributions`,
        payload: { periodId: qpB.body.data.id, recipientGroup: 'Hacked', packetCount: 1 },
      },
    ];

    for (const attempt of writeAttempts) {
      const res = await requestJson<unknown>(
        app,
        env,
        attempt.path,
        attempt.cookie,
        attempt.method,
        attempt.payload,
      );
      expect(res.res.status, `${attempt.method} ${attempt.path}`).toBe(403);
      assertCleanIndonesianError(res.body, 'FORBIDDEN');
    }

    // 3. Cross-tenant parent-FK isolation: Admin A tries passing Masjid B IDs inside Masjid A endpoints
    for (const getCross of [
      `/api/masjids/${masjidA.id}/zakat/receipts?periodId=${zpB.body.data.id}`,
      `/api/masjids/${masjidA.id}/zakat/mustahiks?periodId=${zpB.body.data.id}`,
      `/api/masjids/${masjidA.id}/zakat/distributions?periodId=${zpB.body.data.id}`,
      `/api/masjids/${masjidA.id}/qurban/animals?periodId=${qpB.body.data.id}`,
      `/api/masjids/${masjidA.id}/qurban/distributions?periodId=${qpB.body.data.id}`,
    ]) {
      const crossRead = await requestJson<unknown>(app, env, getCross, adminA.cookie, 'GET');
      expect(crossRead.res.status, `GET ${getCross}`).toBe(404);
      assertCleanIndonesianError(crossRead.body, 'NOT_FOUND');
    }

    const crossWrites: {
      method: 'POST' | 'PATCH';
      path: string;
      payload: unknown;
      expectedStatus: 400 | 404;
      expectedCode: 'INVALID_REFERENCE' | 'NOT_FOUND';
    }[] = [
      {
        method: 'PATCH',
        path: `/api/masjids/${masjidA.id}/zakat/periods/${zpB.body.data.id}`,
        payload: { title: 'Cross' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'POST',
        path: `/api/masjids/${masjidA.id}/zakat/receipts`,
        payload: {
          periodId: zpB.body.data.id,
          commandId: randomUUID(),
          date: '2027-03-20',
          kind: 'fitrah',
          muzakiName: 'Cross',
          moneyAmount: 10_000,
        },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'POST',
        path: `/api/masjids/${masjidA.id}/zakat/mustahiks`,
        payload: { periodId: zpB.body.data.id, name: 'Cross', asnaf: 'fakir' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'PATCH',
        path: `/api/masjids/${masjidA.id}/zakat/mustahiks/${mB.body.data.id}`,
        payload: { name: 'Cross' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'POST',
        path: `/api/masjids/${masjidA.id}/zakat/distributions`,
        payload: {
          periodId: zpB.body.data.id,
          mustahikId: mB.body.data.id,
          date: '2027-03-20',
          moneyAmount: 10_000,
          confirmOverDistribution: true,
        },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'POST',
        path: `/api/masjids/${masjidA.id}/zakat/distributions`,
        payload: {
          periodId: zpA1.body.data.id,
          mustahikId: mB.body.data.id,
          date: '2027-03-20',
          moneyAmount: 10_000,
          confirmOverDistribution: true,
        },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      // Cross-period within same Masjid A (mustahik belongs to zpA2, distribution targets zpA1)
      {
        method: 'POST',
        path: `/api/masjids/${masjidA.id}/zakat/distributions`,
        payload: {
          periodId: zpA1.body.data.id,
          mustahikId: mA2.body.data.id,
          date: '2027-03-20',
          moneyAmount: 10_000,
          confirmOverDistribution: true,
        },
        expectedStatus: 400,
        expectedCode: 'INVALID_REFERENCE',
      },
      {
        method: 'PATCH',
        path: `/api/masjids/${masjidA.id}/zakat/distributions/${dB.body.data.id}`,
        payload: { moneyAmount: 10_000, confirmOverDistribution: true },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'PATCH',
        path: `/api/masjids/${masjidA.id}/qurban/periods/${qpB.body.data.id}`,
        payload: { title: 'Cross' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'POST',
        path: `/api/masjids/${masjidA.id}/qurban/animals`,
        payload: { periodId: qpB.body.data.id, code: 'C-1', species: 'goat' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'PATCH',
        path: `/api/masjids/${masjidA.id}/qurban/animals/${animalB.body.data.id}`,
        payload: { notes: 'Cross' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'POST',
        path: `/api/masjids/${masjidA.id}/qurban/participants`,
        payload: { animalId: animalB.body.data.id, participantName: 'Cross' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'PATCH',
        path: `/api/masjids/${masjidA.id}/qurban/participants/${partB.body.data.id}`,
        payload: { paymentStatus: 'paid' },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
      {
        method: 'POST',
        path: `/api/masjids/${masjidA.id}/qurban/distributions`,
        payload: { periodId: qpB.body.data.id, recipientGroup: 'Cross', packetCount: 5 },
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND',
      },
    ];

    for (const cross of crossWrites) {
      const res = await requestJson<unknown>(
        app,
        env,
        cross.path,
        adminA.cookie,
        cross.method,
        cross.payload,
      );
      expect(res.res.status, `${cross.method} ${cross.path}`).toBe(cross.expectedStatus);
      assertCleanIndonesianError(res.body, cross.expectedCode);
    }

    // Zero unauthorized rows written to either masjid
    expect(await countSeasonalRows(ctx.db, masjidA.id)).toEqual(beforeCountsA);
    expect(await countSeasonalRows(ctx.db, masjidB.id)).toEqual(beforeCountsB);

    // Same commandId across two different masjids is isolated and allowed
    const sharedCmd = randomUUID();
    const sharedCmdA = await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/zakat/receipts`,
      adminA.cookie,
      'POST',
      {
        periodId: zpA1.body.data.id,
        commandId: sharedCmd,
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'Muzaki Alpha',
        moneyAmount: 40_000,
      },
    );
    const sharedCmdB = await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/zakat/receipts`,
      adminB.cookie,
      'POST',
      {
        periodId: zpB.body.data.id,
        commandId: sharedCmd,
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'Muzaki Beta',
        moneyAmount: 50_000,
      },
    );
    expect(sharedCmdA.res.status).toBe(201);
    expect(sharedCmdB.res.status).toBe(201);

    // Listing endpoints without periodId return scoped masjid data
    for (const noPeriodPath of [
      `/api/masjids/${masjidA.id}/zakat/receipts`,
      `/api/masjids/${masjidA.id}/zakat/mustahiks`,
      `/api/masjids/${masjidA.id}/zakat/distributions`,
      `/api/masjids/${masjidA.id}/qurban/animals`,
      `/api/masjids/${masjidA.id}/qurban/distributions`,
    ]) {
      const listRes = await requestJson<unknown>(app, env, noPeriodPath, adminA.cookie, 'GET');
      expect(listRes.res.status, `GET ${noPeriodPath}`).toBe(200);
    }
  });

  test('PATCH /qurban/animals/:animalId prevents TOCTOU status-sync races with concurrent POST /qurban/participants', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      { name: 'Admin Race', email: 'admin-race@masjid.id', password: 'password-race-kuat' },
      '198.51.100.41',
    );
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Race',
      slug: 'masjid-race',
    });

    const periodRes = await requestJson<QurbanPeriodWithSummaryDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/periods`,
      admin.cookie,
      'POST',
      { title: 'Iduladha Race', year: 2027 },
    );
    expect(periodRes.res.status).toBe(201);
    if (!periodRes.body.ok) throw new Error('expected qurban period');
    const periodId = periodRes.body.data.id;

    // Case 1: Animal at 1/2 open; during PATCH { status: 'open', notes }, concurrent POST commits 2nd share (full).
    // Atomic SQL guard must reject PATCH with 409 ANIMAL_FULL, write 0 audit events, and preserve status = 'full'.
    const cowOpenRes = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      admin.cookie,
      'POST',
      { periodId, code: 'RACE-1', species: 'cow', maxShares: 2 },
    );
    expect(cowOpenRes.res.status).toBe(201);
    if (!cowOpenRes.body.ok) throw new Error('expected cow1');
    const cowOpenId = cowOpenRes.body.data.id;

    const p1 = await requestJson<QurbanParticipantDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants`,
      admin.cookie,
      'POST',
      { animalId: cowOpenId, participantName: 'Peserta 1' },
    );
    expect(p1.res.status).toBe(201);

    let injectedReopenRace = false;
    const reopenRaceDb = new Proxy(ctx.db, {
      get(target, prop, receiver) {
        if (prop === 'batch') {
          return async <T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> => {
            if (!injectedReopenRace) {
              injectedReopenRace = true;
              const raceInsert = await requestJson<QurbanParticipantDto>(
                app,
                env,
                `/api/masjids/${masjid.id}/qurban/participants`,
                admin.cookie,
                'POST',
                { animalId: cowOpenId, participantName: 'Peserta 2 (Menyalip)' },
              );
              expect(raceInsert.res.status).toBe(201);
            }
            return target.batch<T>(statements);
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === 'function'
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      },
    });

    const auditsBeforeBlockedPatch = (await readSeasonalAudits(ctx.db, masjid.id, 'qurban')).filter(
      (a) => a.entity_ids_json === JSON.stringify([cowOpenId]),
    ).length;

    const blockedReopen = await requestJson<unknown>(
      app,
      { DB: reopenRaceDb },
      `/api/masjids/${masjid.id}/qurban/animals/${cowOpenId}`,
      admin.cookie,
      'PATCH',
      { status: 'open', notes: 'Terlambat' },
    );
    expect(injectedReopenRace).toBe(true);
    expect(blockedReopen.res.status).toBe(409);
    assertCleanIndonesianError(blockedReopen.body, 'ANIMAL_FULL');

    const auditsAfterBlockedPatch = (await readSeasonalAudits(ctx.db, masjid.id, 'qurban')).filter(
      (a) => a.entity_ids_json === JSON.stringify([cowOpenId]),
    ).length;
    expect(auditsAfterBlockedPatch).toBe(auditsBeforeBlockedPatch);

    // Case 2: Animal at 1/3 open; during PATCH { maxShares: 2 }, concurrent POST commits 2nd share (2/3).
    // Atomic SQL status sync must persist status = 'full' (not 'open') and return status = 'full' in DTO!
    const cowShrinkRes = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals`,
      admin.cookie,
      'POST',
      { periodId, code: 'RACE-2', species: 'cow', maxShares: 3 },
    );
    expect(cowShrinkRes.res.status).toBe(201);
    if (!cowShrinkRes.body.ok) throw new Error('expected cow2');
    const cowShrinkId = cowShrinkRes.body.data.id;

    const sp1 = await requestJson<QurbanParticipantDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/participants`,
      admin.cookie,
      'POST',
      { animalId: cowShrinkId, participantName: 'Peserta Shrink 1' },
    );
    expect(sp1.res.status).toBe(201);

    let injectedShrinkRace = false;
    const shrinkRaceDb = new Proxy(ctx.db, {
      get(target, prop, receiver) {
        if (prop === 'batch') {
          return async <T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> => {
            if (!injectedShrinkRace) {
              injectedShrinkRace = true;
              const raceInsert = await requestJson<QurbanParticipantDto>(
                app,
                env,
                `/api/masjids/${masjid.id}/qurban/participants`,
                admin.cookie,
                'POST',
                { animalId: cowShrinkId, participantName: 'Peserta Shrink 2 (Menyalip)' },
              );
              expect(raceInsert.res.status).toBe(201);
            }
            return target.batch<T>(statements);
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === 'function'
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      },
    });

    const shrinkSyncRes = await requestJson<QurbanAnimalWithParticipantsDto>(
      app,
      { DB: shrinkRaceDb },
      `/api/masjids/${masjid.id}/qurban/animals/${cowShrinkId}`,
      admin.cookie,
      'PATCH',
      { maxShares: 2 },
    );
    expect(injectedShrinkRace).toBe(true);
    expect(shrinkSyncRes.res.status).toBe(200);
    if (!shrinkSyncRes.body.ok) throw new Error('expected shrink patch ok');
    expect(shrinkSyncRes.body.data.maxShares).toBe(2);
    expect(shrinkSyncRes.body.data.participantCount).toBe(2);
    expect(shrinkSyncRes.body.data.status).toBe('full');

    const finalCheck = await requestJson<QurbanAnimalWithParticipantsDto[]>(
      app,
      env,
      `/api/masjids/${masjid.id}/qurban/animals?periodId=${periodId}`,
      admin.cookie,
    );
    expect(finalCheck.res.status).toBe(200);
    if (!finalCheck.body.ok) throw new Error('expected animals read');
    const c1 = finalCheck.body.data.find((a) => a.id === cowOpenId);
    const c2 = finalCheck.body.data.find((a) => a.id === cowShrinkId);
    expect(c1?.status).toBe('full');
    expect(c1?.participantCount).toBe(2);
    expect(c2?.status).toBe('full');
    expect(c2?.participantCount).toBe(2);
  });
});
