import { moneyClient } from './support/money-client';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type {
  AccountDto,
  ApiResult,
  CategoryDto,
  EntryDto,
  FundDto,
  InviteDto,
  MasjidDto,
  MeDto,
  ReportResponseDto,
  TargetDto,
} from '../../src/shared/contracts';
import type { Role } from '../../src/shared/rbac';
import { createWorkerApp } from '../../src/worker/app';
import { createTestDb } from './support/test-db';

interface LedgerSnapshotResponse {
  masjid: MasjidDto;
  role: Role;
  revision: number;
  funds: FundDto[];
  accounts: AccountDto[];
  categories: CategoryDto[];
}

interface CreatedInviteDto extends InviteDto {
  token: string;
}

interface EntryMutationData {
  entry: EntryDto;
  revision: number;
}

interface CorrectionMutationData {
  reversal: EntryDto;
  replacement: EntryDto;
  revision: number;
}

async function registerUser(
  app: ReturnType<typeof createWorkerApp>,
  env: { DB: D1Database },
  input: { name: string; email: string; password: string },
  ip = '198.51.100.1',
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
  env: { DB: D1Database },
  cookie: string,
  input: { name: string; slug: string; startDate?: string; fridayWeekMode?: 'sat_fri' | 'fri_thu' },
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
  env: { DB: D1Database },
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

async function fetchLedger(
  app: ReturnType<typeof createWorkerApp>,
  env: { DB: D1Database },
  masjidId: string,
  cookie: string,
): Promise<LedgerSnapshotResponse> {
  const res = await app.fetch(
    new Request(`http://localhost/api/masjids/${masjidId}/ledger`, {
      headers: { cookie },
    }),
    env,
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as ApiResult<LedgerSnapshotResponse>;
  if (!body.ok) throw new Error('fetchLedger failed');
  return body.data;
}

async function requestJson<T>(
  app: ReturnType<typeof createWorkerApp>,
  env: { DB: D1Database },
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

function mustFind<T extends { name: string }>(items: readonly T[], name: string): T {
  const found = items.find((item) => item.name === name);
  if (found === undefined) throw new Error(`Missing master: ${name}`);
  return found;
}

async function countTargetsAndAudits(
  db: D1Database,
  masjidId: string,
): Promise<{ targets: number; targetAudits: number }> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM fund_targets WHERE masjid_id = ?) AS targets,
         (SELECT COUNT(*) FROM audit_events WHERE masjid_id = ? AND module = 'targets') AS target_audits`,
    )
    .bind(masjidId, masjidId)
    .first<{ targets: number; target_audits: number }>();
  return {
    targets: row?.targets ?? -1,
    targetAudits: row?.target_audits ?? -1,
  };
}

describe('Worker Reports (3 Mode) & Fund Targets API (FR-06, FR-08, Review Focus #1)', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    vi.useRealTimers();
    if (dispose) await dispose();
    dispose = null;
  });

  test(
    'supports 3-mode reports (friday sat_fri vs fri_thu, category breakdown, monthly), Golden Fixture reconciliation, and zero private leaks',
    async () => {
      const ctx = await createTestDb();
      dispose = ctx.dispose;
      const app = createWorkerApp();
      const env = { DB: ctx.db };

      const adminA = await registerUser(app, env, {
        name: 'Ketua A',
        email: 'ketua-rep@masjid.id',
        password: 'password-ketua-rep',
      });
      const treasurerA = await registerUser(
        app,
        env,
        {
          name: 'Bendahara A',
          email: 'bendahara-rep@masjid.id',
          password: 'password-bendahara-rep',
        },
        '198.51.100.2',
      );
      const secretaryA = await registerUser(
        app,
        env,
        {
          name: 'Sekretaris A',
          email: 'sekretaris-rep@masjid.id',
          password: 'password-sekretaris-rep',
        },
        '198.51.100.3',
      );
      const auditorA = await registerUser(
        app,
        env,
        {
          name: 'Pengawas A',
          email: 'auditor-rep@masjid.id',
          password: 'password-auditor-rep',
        },
        '198.51.100.4',
      );
      const adminB = await registerUser(
        app,
        env,
        {
          name: 'Ketua B',
          email: 'ketua-b-rep@masjid.id',
          password: 'password-ketua-b-rep',
        },
        '198.51.100.5',
      );

      const masjidA = await createMasjid(app, env, adminA.cookie, {
        name: 'Masjid Al-Falah',
        slug: 'al-falah-rep',
        startDate: '2026-10-01',
        fridayWeekMode: 'sat_fri',
      });
      const masjidB = await createMasjid(app, env, adminB.cookie, {
        name: 'Masjid Al-Muhajirin',
        slug: 'al-muhajirin-rep',
        startDate: '2026-10-01',
      });

      await inviteAndJoin(app, env, adminA.cookie, masjidA.id, treasurerA.cookie, 'treasurer');
      await inviteAndJoin(app, env, adminA.cookie, masjidA.id, secretaryA.cookie, 'secretary');
      await inviteAndJoin(app, env, adminA.cookie, masjidA.id, auditorA.cookie, 'auditor');

      const ledgerA = await fetchLedger(app, env, masjidA.id, treasurerA.cookie);
      const ledgerB = await fetchLedger(app, env, masjidB.id, adminB.cookie);

      const fundOpA = mustFind(ledgerA.funds, 'Operasional');
      const accKasA = mustFind(ledgerA.accounts, 'Kas');
      const accBankA = mustFind(ledgerA.accounts, 'Bank');
      const catKotakA = mustFind(ledgerA.categories, 'Kotak Jumat');
      const catListrikA = mustFind(ledgerA.categories, 'Listrik & Air');
      const fundOpB = mustFind(ledgerB.funds, 'Operasional');
      const accKasB = mustFind(ledgerB.accounts, 'Kas');

      // Seed Golden Fixture via HTTP API with sensitive private notes, reasons, and donor names
      const openRes = await requestJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/entries`,
        treasurerA.cookie,
        'POST',
        {
          commandId: randomUUID(),
          expectedRevision: 1,
          kind: 'opening',
          fundId: fundOpA.id,
          accountId: accKasA.id,
          amount: 1_000_000,
        },
      );
      expect(openRes.res.status).toBe(201);

      const incRes = await requestJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/entries`,
        treasurerA.cookie,
        'POST',
        {
          commandId: randomUUID(),
          expectedRevision: 2,
          kind: 'income',
          date: '2026-10-17',
          categoryId: catKotakA.id,
          publicNote: 'Kotak Jumat pekan 3',
          privateNote: 'RAHASIA-CATATAN-INFAQ',
          donorName: 'Hamba Allah Privasi',
          postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 200_000 }],
        },
      );
      expect(incRes.res.status).toBe(201);

      const expRes = await requestJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/entries`,
        treasurerA.cookie,
        'POST',
        {
          commandId: randomUUID(),
          expectedRevision: 3,
          kind: 'expense',
          date: '2026-10-18',
          categoryId: catListrikA.id,
          publicNote: 'Bayar listrik awal',
          privateNote: 'RAHASIA-PENGELUARAN-LAMA',
          postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: -100_000 }],
        },
      );
      expect(expRes.res.status).toBe(201);
      if (!expRes.body.ok) throw new Error('expRes failed');

      const corrRes = await requestJson<CorrectionMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/entries/${expRes.body.data.entry.id}/correct`,
        treasurerA.cookie,
        'POST',
        {
          commandId: randomUUID(),
          expectedRevision: 4,
          reason: 'RAHASIA-ALASAN-KOREKSI-NOMINAL',
          replacement: {
            kind: 'expense',
            date: '2026-10-18',
            categoryId: catListrikA.id,
            publicNote: 'Bayar listrik Oktober',
            privateNote: 'RAHASIA-PENGGANTI-NOMINAL',
            postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: -80_000 }],
          },
        },
      );
      expect(corrRes.res.status).toBe(201);

      const xferRes = await requestJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/entries`,
        treasurerA.cookie,
        'POST',
        {
          commandId: randomUUID(),
          expectedRevision: 5,
          kind: 'transfer',
          date: '2026-10-19',
          publicNote: 'Setoran ke rekening masjid',
          privateNote: 'RAHASIA-CATATAN-TRANSFER',
          reason: 'RAHASIA-ALASAN-TRANSFER',
          postings: [
            { fundId: fundOpA.id, accountId: accKasA.id, amount: -300_000 },
            { fundId: fundOpA.id, accountId: accBankA.id, amount: 300_000 },
          ],
        },
      );
      expect(xferRes.res.status).toBe(201);

      // 1. Respect friday_week_mode: on Thursday 2026-10-22 (WIB), sat_fri proposes 2026-10-10..2026-10-16,
      //    while fri_thu proposes 2026-10-16..2026-10-22 (capturing Golden Fixture 1.120.000).
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-22T05:00:00.000Z'));

      const thuSatFri = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports`,
        treasurerA.cookie,
      );
      expect(thuSatFri.res.status).toBe(200);
      expect(thuSatFri.body.ok).toBe(true);
      if (!thuSatFri.body.ok) throw new Error('thuSatFri failed');
      expect(thuSatFri.body.data.mode).toBe('friday');
      expect(thuSatFri.body.data.period).toEqual({ from: '2026-10-10', to: '2026-10-16' });
      expect(thuSatFri.body.data.summary.closingBalance).toBe(1_000_000);

      // Switch masjid fridayWeekMode to fri_thu
      const switchModeRes = await requestJson<MasjidDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}`,
        adminA.cookie,
        'PATCH',
        { fridayWeekMode: 'fri_thu' },
      );
      expect(switchModeRes.res.status).toBe(200);

      const thuFriThu = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=friday`,
        secretaryA.cookie,
      );
      expect(thuFriThu.res.status).toBe(200);
      if (!thuFriThu.body.ok) throw new Error('thuFriThu failed');
      expect(thuFriThu.body.data.period).toEqual({ from: '2026-10-16', to: '2026-10-22' });
      expect(thuFriThu.body.data.summary).toEqual({
        openingBalance: 1_000_000,
        openingMovements: 0,
        adjustments: 0,
        income: 200_000,
        expense: 80_000,
        transferIn: 300_000,
        transferOut: 300_000,
        closingBalance: 1_120_000,
      });

      // Switch back to sat_fri and move clock to Friday 2026-10-23 (WIB) -> 2026-10-17..2026-10-23
      const switchBackRes = await requestJson<MasjidDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}`,
        adminA.cookie,
        'PATCH',
        { fridayWeekMode: 'sat_fri' },
      );
      expect(switchBackRes.res.status).toBe(200);
      vi.setSystemTime(new Date('2026-10-23T05:00:00.000Z'));

      const friSatFri = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=friday`,
        auditorA.cookie,
      );
      expect(friSatFri.res.status).toBe(200);
      if (!friSatFri.body.ok) throw new Error('friSatFri failed');
      const friData = friSatFri.body.data;
      expect(friData.period).toEqual({ from: '2026-10-17', to: '2026-10-23' });
      expect(friData.revision).toBe(6);
      expect(friData.summary.closingBalance).toBe(1_120_000);
      expect(friData.categoryBreakdown).toBeUndefined();

      // Lines reconcile: openingBalance + sum(line.amount) === closingBalance
      const lineSum = friData.lines.reduce((total, line) => total + line.amount, 0);
      expect(friData.summary.openingBalance + lineSum).toBe(friData.summary.closingBalance);
      expect(friData.lines).toHaveLength(4); // income + replacement expense + 2 transfer legs
      expect(friData.lines.some((line) => line.kind === 'reversal')).toBe(false);
      expect(friData.lines.some((line) => line.amount === -100_000)).toBe(false);

      // Strict public report line check: zero privateNote, reason, donorName, or createdByUserId
      for (const line of friData.lines) {
        expect(Object.keys(line).sort()).toEqual([
          'accountId',
          'accountName',
          'amount',
          'categoryId',
          'categoryName',
          'date',
          'entryId',
          'fundId',
          'fundName',
          'kind',
          'publicNote',
        ]);
      }
      const forbiddenSubstrings = [
        'privateNote',
        'reason',
        'donorName',
        'createdByUserId',
        'RAHASIA-CATATAN-INFAQ',
        'RAHASIA-PENGELUARAN-LAMA',
        'RAHASIA-ALASAN-KOREKSI-NOMINAL',
        'RAHASIA-PENGGANTI-NOMINAL',
        'RAHASIA-CATATAN-TRANSFER',
        'RAHASIA-ALASAN-TRANSFER',
        'Hamba Allah Privasi',
      ];
      for (const secret of forbiddenSubstrings) {
        expect(friSatFri.rawText).not.toContain(secret);
      }

      // Account filters reconcile Golden Cash (820k) and Golden Bank (300k)
      const kasReport = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=friday&from=2026-10-17&to=2026-10-23&accountId=${accKasA.id}`,
        treasurerA.cookie,
      );
      expect(kasReport.res.status).toBe(200);
      if (!kasReport.body.ok) throw new Error('kasReport failed');
      expect(kasReport.body.data.summary.closingBalance).toBe(820_000);

      const bankReport = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=friday&from=2026-10-17&to=2026-10-23&accountId=${accBankA.id}`,
        treasurerA.cookie,
      );
      expect(bankReport.res.status).toBe(200);
      if (!bankReport.body.ok) throw new Error('bankReport failed');
      expect(bankReport.body.data.summary.closingBalance).toBe(300_000);

      const opFundReport = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=friday&from=2026-10-17&to=2026-10-23&fundId=${fundOpA.id}`,
        treasurerA.cookie,
      );
      expect(opFundReport.res.status).toBe(200);
      if (!opFundReport.body.ok) throw new Error('opFundReport failed');
      expect(opFundReport.body.data.summary.closingBalance).toBe(1_120_000);

      // 2. Mode category returns income and expense subtotals excluding reversals and transfers
      const categoryReport = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=category&from=2026-10-01&to=2026-10-31`,
        treasurerA.cookie,
      );
      expect(categoryReport.res.status).toBe(200);
      if (!categoryReport.body.ok) throw new Error('categoryReport failed');
      expect(categoryReport.body.data.mode).toBe('category');
      expect(categoryReport.body.data.categoryBreakdown).toEqual({
        period: { from: '2026-10-01', to: '2026-10-31' },
        incomeTotal: 200_000,
        expenseTotal: 80_000,
        income: [
          {
            categoryId: catKotakA.id,
            categoryName: 'Kotak Jumat',
            kind: 'income',
            total: 200_000,
            count: 1,
            percent: 100,
          },
        ],
        expense: [
          {
            categoryId: catListrikA.id,
            categoryName: 'Listrik & Air',
            kind: 'expense',
            total: 80_000,
            count: 1,
            percent: 100,
          },
        ],
      });

      // Mode category without explicit dates uses the proposed Friday range consistently
      const categoryDefault = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=category`,
        treasurerA.cookie,
      );
      expect(categoryDefault.res.status).toBe(200);
      if (!categoryDefault.body.ok) throw new Error('categoryDefault failed');
      expect(categoryDefault.body.data.period).toEqual({ from: '2026-10-17', to: '2026-10-23' });
      expect(categoryDefault.body.data.categoryBreakdown?.incomeTotal).toBe(200_000);
      expect(categoryDefault.body.data.categoryBreakdown?.expenseTotal).toBe(80_000);

      // 3. Mode monthly returns requested month summary & defaults to current month when omitted
      const octMonthly = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=monthly&year=2026&month=10`,
        treasurerA.cookie,
      );
      expect(octMonthly.res.status).toBe(200);
      if (!octMonthly.body.ok) throw new Error('octMonthly failed');
      expect(octMonthly.body.data.period).toEqual({ from: '2026-10-01', to: '2026-10-31' });
      expect(octMonthly.body.data.summary).toEqual({
        openingBalance: 0,
        openingMovements: 1_000_000,
        adjustments: 0,
        income: 200_000,
        expense: 80_000,
        transferIn: 300_000,
        transferOut: 300_000,
        closingBalance: 1_120_000,
      });

      const novMonthly = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=monthly&year=2026&month=11`,
        treasurerA.cookie,
      );
      expect(novMonthly.res.status).toBe(200);
      if (!novMonthly.body.ok) throw new Error('novMonthly failed');
      expect(novMonthly.body.data.period).toEqual({ from: '2026-11-01', to: '2026-11-30' });
      expect(novMonthly.body.data.summary.openingBalance).toBe(1_120_000);
      expect(novMonthly.body.data.summary.closingBalance).toBe(1_120_000);
      expect(novMonthly.body.data.lines).toEqual([]);

      const defaultMonthly = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=monthly`,
        treasurerA.cookie,
      );
      expect(defaultMonthly.res.status).toBe(200);
      if (!defaultMonthly.body.ok) throw new Error('defaultMonthly failed');
      expect(defaultMonthly.body.data.period).toEqual({ from: '2026-10-01', to: '2026-10-31' });

      // 4. Auth, cross-tenant, and validation errors on GET /reports
      const unauthRep = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports`,
        null,
      );
      expect(unauthRep.res.status).toBe(401);

      const nonMemberRep = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports`,
        adminB.cookie,
      );
      expect(nonMemberRep.res.status).toBe(403);

      const crossFundRep = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?fundId=${fundOpB.id}`,
        treasurerA.cookie,
      );
      expect(crossFundRep.res.status).toBe(400);
      expect(crossFundRep.body.ok).toBe(false);
      if (!crossFundRep.body.ok) expect(crossFundRep.body.error.code).toBe('INVALID_REFERENCE');

      const crossAccRep = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?accountId=${accKasB.id}`,
        treasurerA.cookie,
      );
      expect(crossAccRep.res.status).toBe(400);
      expect(crossAccRep.body.ok).toBe(false);
      if (!crossAccRep.body.ok) expect(crossAccRep.body.error.code).toBe('INVALID_REFERENCE');

      const invalidModeRep = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=yearly`,
        treasurerA.cookie,
      );
      expect(invalidModeRep.res.status).toBe(400);
      expect(invalidModeRep.rawText).not.toContain('—');

      const invertedDateRep = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?from=2026-10-23&to=2026-10-17`,
        treasurerA.cookie,
      );
      expect(invertedDateRep.res.status).toBe(400);

      const partialFromRep = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?from=2026-10-17`,
        treasurerA.cookie,
      );
      expect(partialFromRep.res.status).toBe(400);

      const badMonthRep = await requestJson<ReportResponseDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/reports?mode=monthly&year=2026&month=13`,
        treasurerA.cookie,
      );
      expect(badMonthRep.res.status).toBe(400);
    },
    15_000,
  );

  test.each(['IDR', 'USD'] as const)(
    '%s computes automated fund target progress, enforces RBAC and cross-tenant isolation, and records audit events',
    async (currency) => {
      const ctx = await createTestDb();
      dispose = ctx.dispose;
      const app = moneyClient(currency);
      const env = { DB: ctx.db };

      const adminA = await registerUser(app, env, {
        name: 'Ketua A',
        email: 'ketua-tgt@masjid.id',
        password: 'password-ketua-tgt',
      });
      const treasurerA = await registerUser(
        app,
        env,
        {
          name: 'Bendahara A',
          email: 'bendahara-tgt@masjid.id',
          password: 'password-bendahara-tgt',
        },
        '198.51.100.2',
      );
      const secretaryA = await registerUser(
        app,
        env,
        {
          name: 'Sekretaris A',
          email: 'sekretaris-tgt@masjid.id',
          password: 'password-sekretaris-tgt',
        },
        '198.51.100.3',
      );
      const auditorA = await registerUser(
        app,
        env,
        {
          name: 'Pengawas A',
          email: 'auditor-tgt@masjid.id',
          password: 'password-auditor-tgt',
        },
        '198.51.100.4',
      );
      const adminB = await registerUser(
        app,
        env,
        {
          name: 'Ketua B',
          email: 'ketua-b-tgt@masjid.id',
          password: 'password-ketua-b-tgt',
        },
        '198.51.100.5',
      );

      const masjidA = await createMasjid(app, env, adminA.cookie, {
        name: 'Masjid Darussalam',
        slug: 'darussalam-tgt',
        startDate: '2026-10-01',
      });
      const masjidB = await createMasjid(app, env, adminB.cookie, {
        name: 'Masjid Baiturrahman',
        slug: 'baiturrahman-tgt',
        startDate: '2026-10-01',
      });

      await inviteAndJoin(app, env, adminA.cookie, masjidA.id, treasurerA.cookie, 'treasurer');
      await inviteAndJoin(app, env, adminA.cookie, masjidA.id, secretaryA.cookie, 'secretary');
      await inviteAndJoin(app, env, adminA.cookie, masjidA.id, auditorA.cookie, 'auditor');

      // Cross-role user: adminA is also auditor in Masjid B; treasurerA is also secretary in Masjid B
      await inviteAndJoin(app, env, adminB.cookie, masjidB.id, adminA.cookie, 'auditor');
      await inviteAndJoin(app, env, adminB.cookie, masjidB.id, treasurerA.cookie, 'secretary');

      const ledgerA = await fetchLedger(app, env, masjidA.id, treasurerA.cookie);
      const ledgerB = await fetchLedger(app, env, masjidB.id, adminB.cookie);

      const fundOpA = mustFind(ledgerA.funds, 'Operasional');
      const fundPembA = mustFind(ledgerA.funds, 'Pembangunan');
      const accKasA = mustFind(ledgerA.accounts, 'Kas');
      const catInfakA = mustFind(ledgerA.categories, 'Infak & Donasi');
      const catKotakA = mustFind(ledgerA.categories, 'Kotak Jumat');
      const catListrikA = mustFind(ledgerA.categories, 'Listrik & Air');

      const fundPembB = mustFind(ledgerB.funds, 'Pembangunan');
      const catInfakB = mustFind(ledgerB.categories, 'Infak & Donasi');

      // Seed ledger entries on Masjid A to test automated progress calculation:
      // - Opening 5M on Operasional
      // - Pre-target income 2M on Pembangunan (2026-10-05) -> must be ignored when target startDate=2026-10-10
      // - Income 4M on Pembangunan (2026-10-10) -> counted
      // - Income 8M on Pembangunan (2026-10-12) corrected to 6M -> net 6M counted (total 10M!)
      // - Income 5M on Operasional (2026-10-15) -> ignored for Pembangunan target
      // - Expense 1M from Pembangunan (2026-10-16) -> ignored for collected progress
      // - Transfer 500k Operasional -> Pembangunan (2026-10-17) -> ignored (not income)
      let rev = 1;
      const postEntry = async (payload: Record<string, unknown>) => {
        const res = await requestJson<EntryMutationData>(
          app,
          env,
          `/api/masjids/${masjidA.id}/entries`,
          treasurerA.cookie,
          'POST',
          { commandId: randomUUID(), expectedRevision: rev, ...payload },
        );
        expect(res.res.status).toBe(201);
        rev += 1;
        if (!res.body.ok) throw new Error('postEntry failed');
        return res.body.data.entry;
      };

      await postEntry({
        kind: 'opening',
        fundId: fundOpA.id,
        accountId: accKasA.id,
        amount: 5_000_000,
      });
      await postEntry({
        kind: 'income',
        date: '2026-10-05',
        categoryId: catInfakA.id,
        publicNote: 'Donasi sebelum periode target',
        postings: [{ fundId: fundPembA.id, accountId: accKasA.id, amount: 2_000_000 }],
      });
      await postEntry({
        kind: 'income',
        date: '2026-10-10',
        categoryId: catInfakA.id,
        publicNote: 'Wakaf renovasi tahap 1',
        postings: [{ fundId: fundPembA.id, accountId: accKasA.id, amount: 4_000_000 }],
      });
      const wrongIncome = await postEntry({
        kind: 'income',
        date: '2026-10-12',
        categoryId: catInfakA.id,
        publicNote: 'Wakaf salah catat',
        postings: [{ fundId: fundPembA.id, accountId: accKasA.id, amount: 8_000_000 }],
      });
      const corrRes = await requestJson<CorrectionMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/entries/${wrongIncome.id}/correct`,
        treasurerA.cookie,
        'POST',
        {
          commandId: randomUUID(),
          expectedRevision: rev,
          reason: 'Salah ketik nominal donasi',
          replacement: {
            kind: 'income',
            date: '2026-10-12',
            categoryId: catInfakA.id,
            publicNote: 'Wakaf renovasi tahap 2',
            postings: [{ fundId: fundPembA.id, accountId: accKasA.id, amount: 6_000_000 }],
          },
        },
      );
      expect(corrRes.res.status).toBe(201);
      rev += 1;

      await postEntry({
        kind: 'income',
        date: '2026-10-15',
        categoryId: catKotakA.id,
        publicNote: 'Kotak Jumat operasional',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 5_000_000 }],
      });
      await postEntry({
        kind: 'expense',
        date: '2026-10-16',
        categoryId: catListrikA.id,
        publicNote: 'Beli semen pembangunan',
        postings: [{ fundId: fundPembA.id, accountId: accKasA.id, amount: -1_000_000 }],
      });
      await postEntry({
        kind: 'transfer',
        date: '2026-10-17',
        publicNote: 'Subsidi operasional ke pembangunan',
        reason: 'Bantuan dana operasional',
        postings: [
          { fundId: fundOpA.id, accountId: accKasA.id, amount: -500_000 },
          { fundId: fundPembA.id, accountId: accKasA.id, amount: 500_000 },
        ],
      });

      // 1. POST /targets bound to Pembangunan (25M, startDate 2026-10-10) -> 10M / 25M = 40%
      const createRes = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets`,
        treasurerA.cookie,
        'POST',
        {
          title: '  Renovasi Kubah Masjid  ',
          description: '  Pengadaan rangka dan pelapis kubah  ',
          fundId: fundPembA.id,
          targetAmount: 25_000_000,
          startDate: '2026-10-10',
          isPublic: true,
        },
      );
      expect(createRes.res.status).toBe(201);
      if (!createRes.body.ok) throw new Error('createRes failed');
      const createdTarget = createRes.body.data;
      expect(createdTarget.title).toBe('Renovasi Kubah Masjid');
      expect(createdTarget.description).toBe('Pengadaan rangka dan pelapis kubah');
      expect(createdTarget.fundId).toBe(fundPembA.id);
      expect(createdTarget.categoryId).toBeNull();
      expect(createdTarget.status).toBe('active');
      expect(createdTarget.isPublic).toBe(true);
      expect(createdTarget.progress).toEqual({
        collectedAmount: 10_000_000,
        targetAmount: 25_000_000,
        remainingAmount: 15_000_000,
        percent: 40,
        clampedPercent: 40,
        entryCount: 2,
        isReached: false,
      });

      // 2b. Create a second target bound to categoryId + endDate and verify >100% progress clamping
      const catTargetRes = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets`,
        adminA.cookie,
        'POST',
        {
          title: 'Target Infak Pekan 2',
          categoryId: catInfakA.id,
          targetAmount: 5_000_000,
          startDate: '2026-10-10',
          endDate: '2026-10-12',
          isPublic: true,
        },
      );
      expect(catTargetRes.res.status).toBe(201);
      if (!catTargetRes.body.ok) throw new Error('catTargetRes failed');
      expect(catTargetRes.body.data.progress).toEqual({
        collectedAmount: 10_000_000,
        targetAmount: 5_000_000,
        remainingAmount: 0,
        percent: 200,
        clampedPercent: 100,
        entryCount: 2,
        isReached: true,
      });

      // 2. GET /targets accessible by secretary & auditor and computes the exact progress
      for (const roleCookie of [secretaryA.cookie, auditorA.cookie]) {
        const listRes = await requestJson<TargetDto[]>(
          app,
          env,
          `/api/masjids/${masjidA.id}/targets`,
          roleCookie,
        );
        expect(listRes.res.status).toBe(200);
        if (!listRes.body.ok) throw new Error('listRes failed');
        expect(listRes.body.data).toHaveLength(2);
        const pembTarget = listRes.body.data.find((t) => t.id === createdTarget.id);
        expect(pembTarget?.progress.percent).toBe(40);
      }

      // 3. PATCH /targets/:targetId updates targetAmount, status, endDate, and recalculates progress
      const patchRes = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets/${createdTarget.id}`,
        adminA.cookie,
        'PATCH',
        {
          targetAmount: 20_000_000,
          endDate: '2026-10-31',
          status: 'completed',
          isPublic: false,
        },
      );
      expect(patchRes.res.status).toBe(200);
      if (!patchRes.body.ok) throw new Error('patchRes failed');
      expect(patchRes.body.data.targetAmount).toBe(20_000_000);
      expect(patchRes.body.data.endDate).toBe('2026-10-31');
      expect(patchRes.body.data.status).toBe('completed');
      expect(patchRes.body.data.isPublic).toBe(false);
      expect(patchRes.body.data.progress.percent).toBe(50);

      // Verify audit_events recorded create_target and update_target under module 'targets'
      const auditRows = await ctx.db
        .prepare(
          `SELECT action, actor_user_id, entity_ids_json, revision_after
           FROM audit_events
           WHERE masjid_id = ? AND module = 'targets'
           ORDER BY rowid ASC`,
        )
        .bind(masjidA.id)
        .all<{
          action: string;
          actor_user_id: string;
          entity_ids_json: string;
          revision_after: number | null;
        }>();
      expect(auditRows.results).toEqual([
        {
          action: 'create_target',
          actor_user_id: treasurerA.userId,
          entity_ids_json: JSON.stringify([createdTarget.id]),
          revision_after: null,
        },
        {
          action: 'create_target',
          actor_user_id: adminA.userId,
          entity_ids_json: JSON.stringify([catTargetRes.body.data.id]),
          revision_after: null,
        },
        {
          action: 'update_target',
          actor_user_id: adminA.userId,
          entity_ids_json: JSON.stringify([createdTarget.id]),
          revision_after: null,
        },
      ]);

      // 4. Seed one target in Masjid B for cross-tenant PATCH /targets/:targetId check
      const createBRes = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/targets`,
        adminB.cookie,
        'POST',
        {
          title: 'Target Masjid B',
          fundId: fundPembB.id,
          targetAmount: 10_000_000,
          startDate: '2026-10-01',
        },
      );
      expect(createBRes.res.status).toBe(201);
      if (!createBRes.body.ok) throw new Error('createBRes failed');
      const targetB = createBRes.body.data;
      const beforeB = await countTargetsAndAudits(ctx.db, masjidB.id);

      // 5. RBAC refusals: secretary/auditor in Masjid A AND cross-role adminA (auditor in B) / treasurerA (secretary in B)
      const secCreate = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets`,
        secretaryA.cookie,
        'POST',
        { title: 'Ilegal Sekretaris', targetAmount: 1_000_000, startDate: '2026-10-10' },
      );
      expect(secCreate.res.status).toBe(403);

      const audPatch = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets/${createdTarget.id}`,
        auditorA.cookie,
        'PATCH',
        { title: 'Ilegal Pengawas' },
      );
      expect(audPatch.res.status).toBe(403);

      const crossRoleCreateB = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/targets`,
        adminA.cookie, // admin of A, auditor of B!
        'POST',
        { title: 'Eskalasi Lintas Masjid', targetAmount: 5_000_000, startDate: '2026-10-10' },
      );
      expect(crossRoleCreateB.res.status).toBe(403);

      const crossRolePatchB = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/targets/${targetB.id}`,
        treasurerA.cookie, // treasurer of A, secretary of B!
        'PATCH',
        { title: 'Eskalasi Patch Lintas Masjid' },
      );
      expect(crossRolePatchB.res.status).toBe(403);

      // 6. Cross-tenant fundId / categoryId & expense categoryId rejected 400 with 0 mutations
      const crossFundPost = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/targets`,
        adminB.cookie,
        'POST',
        {
          title: 'Target Dana Lintas Masjid',
          fundId: fundPembA.id,
          targetAmount: 5_000_000,
          startDate: '2026-10-10',
        },
      );
      expect(crossFundPost.res.status).toBe(400);
      if (!crossFundPost.body.ok) expect(crossFundPost.body.error.code).toBe('INVALID_REFERENCE');

      const crossCatPost = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/targets`,
        adminB.cookie,
        'POST',
        {
          title: 'Target Kategori Lintas Masjid',
          categoryId: catInfakA.id,
          targetAmount: 5_000_000,
          startDate: '2026-10-10',
        },
      );
      expect(crossCatPost.res.status).toBe(400);
      if (!crossCatPost.body.ok) expect(crossCatPost.body.error.code).toBe('INVALID_REFERENCE');

      const expenseCatPost = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets`,
        adminA.cookie,
        'POST',
        {
          title: 'Target Kategori Pengeluaran',
          categoryId: catListrikA.id,
          targetAmount: 5_000_000,
          startDate: '2026-10-10',
        },
      );
      expect(expenseCatPost.res.status).toBe(400);
      if (!expenseCatPost.body.ok) expect(expenseCatPost.body.error.code).toBe('INVALID_REFERENCE');

      // 7. Cross-tenant targetId on PATCH rejected with 404 NOT_FOUND
      const crossTargetPatch = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/targets/${createdTarget.id}`,
        adminB.cookie,
        'PATCH',
        { title: 'Coba Ubah Target Masjid Lain' },
      );
      expect(crossTargetPatch.res.status).toBe(404);
      if (!crossTargetPatch.body.ok) expect(crossTargetPatch.body.error.code).toBe('NOT_FOUND');

      const crossFundPatch = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/targets/${targetB.id}`,
        adminB.cookie,
        'PATCH',
        { fundId: fundPembA.id },
      );
      expect(crossFundPatch.res.status).toBe(400);
      if (!crossFundPatch.body.ok) expect(crossFundPatch.body.error.code).toBe('INVALID_REFERENCE');

      const crossCatPatch = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets/${createdTarget.id}`,
        adminA.cookie,
        'PATCH',
        { categoryId: catInfakB.id },
      );
      expect(crossCatPatch.res.status).toBe(400);
      if (!crossCatPatch.body.ok) expect(crossCatPatch.body.error.code).toBe('INVALID_REFERENCE');

      const unauthTargets = await requestJson<TargetDto[]>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets`,
        null,
      );
      expect(unauthTargets.res.status).toBe(401);

      // Confirm 0 mutations happened in Masjid B after all rejected requests
      expect(await countTargetsAndAudits(ctx.db, masjidB.id)).toEqual(beforeB);

      // 8. Validation boundary checks (targetAmount, dates, empty PATCH, clearing nullable fields, no em-dash)
      const invalidCases = [
        { title: '   ', targetAmount: 1_000_000, startDate: '2026-10-01' },
        { title: 'A'.repeat(121), targetAmount: 1_000_000, startDate: '2026-10-01' },
        { title: 'Target Nol', targetAmount: 0, startDate: '2026-10-01' },
        { title: 'Target Pecahan', targetAmount: 100.5, startDate: '2026-10-01' },
        { title: 'Target Melebihi Batas', targetAmount: 1_000_000_000_001, startDate: '2026-10-01' },
        { title: 'Tanggal Terbalik', targetAmount: 1_000_000, startDate: '2026-10-15', endDate: '2026-10-10' },
        { title: 'Tanggal Salah', targetAmount: 1_000_000, startDate: '2026-02-30' },
      ];
      for (const payload of invalidCases) {
        const res = await requestJson<TargetDto>(
          app,
          env,
          `/api/masjids/${masjidB.id}/targets`,
          adminB.cookie,
          'POST',
          payload,
        );
        expect(res.res.status).toBe(400);
        expect(res.rawText).not.toContain('—');
      }

      // PATCH changing startDate after existing endDate must fail; clearing endDate=null succeeds
      const badDatePatch = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets/${createdTarget.id}`,
        adminA.cookie,
        'PATCH',
        { startDate: '2026-11-01' }, // existing endDate is 2026-10-31
      );
      expect(badDatePatch.res.status).toBe(400);
      expect(badDatePatch.rawText).not.toContain('—');

      const emptyPatch = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets/${createdTarget.id}`,
        adminA.cookie,
        'PATCH',
        {},
      );
      expect(emptyPatch.res.status).toBe(400);

      const clearFieldsPatch = await requestJson<TargetDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/targets/${createdTarget.id}`,
        adminA.cookie,
        'PATCH',
        { endDate: null, fundId: null, categoryId: catInfakA.id },
      );
      expect(clearFieldsPatch.res.status).toBe(200);
      if (!clearFieldsPatch.body.ok) throw new Error('clearFieldsPatch failed');
      expect(clearFieldsPatch.body.data.endDate).toBeNull();
      expect(clearFieldsPatch.body.data.fundId).toBeNull();
      expect(clearFieldsPatch.body.data.categoryId).toBe(catInfakA.id);
      // Both Infak & Donasi entries on/after 2026-10-10 (4M + 6M)
      expect(clearFieldsPatch.body.data.progress.collectedAmount).toBe(10_000_000);
    },
    15_000,
  );
});
