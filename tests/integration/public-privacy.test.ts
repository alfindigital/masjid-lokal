import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type {
  AccountDto,
  AnnouncementDto,
  ApiResult,
  CategoryDto,
  FridayScheduleDto,
  FundDto,
  InventoryItemDto,
  InventoryLogDto,
  InviteDto,
  MasjidDto,
  MeDto,
  PublicSummaryDto,
  PublicTvDto,
  QurbanAnimalDto,
  QurbanDistributionDto,
  QurbanParticipantDto,
  QurbanPeriodDto,
  RegularStudyDto,
  TargetDto,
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

const EXPECTED_CSP_PARTS = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
];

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
  entry: { id: string };
  revision: number;
}

function assertSecurityHeaders(res: Response): void {
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('x-frame-options')).toBe('DENY');
  expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  const csp = res.headers.get('content-security-policy') ?? '';
  for (const directive of EXPECTED_CSP_PARTS) {
    expect(csp).toContain(directive);
  }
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
    city?: string;
    address?: string;
    startDate?: string;
    fridayWeekMode?: 'sat_fri' | 'fri_thu';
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

async function fetchLedger(
  app: ReturnType<typeof createWorkerApp>,
  env: WorkerEnv,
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

function mustFind<T extends { name: string }>(items: readonly T[], name: string): T {
  const found = items.find((item) => item.name === name);
  if (found === undefined) throw new Error(`Missing master: ${name}`);
  return found;
}

describe('Worker Public API (/api/public/:slug/summary) & Security Headers (FR-10, NFR-01, NFR-06)', () => {
  let dispose: (() => Promise<void>) | null = null;
  beforeEach(() => {
    vi.useRealTimers();
  });
  afterEach(async () => {
    vi.useRealTimers();
    if (dispose) await dispose();
    dispose = null;
  });

  test(
    'public summary never leaks privateNote, transfer reason, donorName, or admin email and respects toggles',
    async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const adminA = await registerUser(
      app,
      env,
      {
        name: 'Ketua Rahasia',
        email: 'rahasia-admin@masjid.test',
        password: 'password-admin-kuat',
      },
      '198.51.100.1',
    );
    const treasurerA = await registerUser(
      app,
      env,
      {
        name: 'Bendahara Rahasia',
        email: 'rahasia-bendahara@masjid.test',
        password: 'password-bendahara-kuat',
      },
      '198.51.100.2',
    );
    const adminB = await registerUser(
      app,
      env,
      {
        name: 'Ketua Masjid B',
        email: 'rahasia-admin-b@masjid.test',
        password: 'password-admin-b-kuat',
      },
      '198.51.100.3',
    );

    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Al-Falah',
      slug: 'al-falah',
      city: 'Bekasi',
      address: 'Jl. Melati No. 10',
      startDate: '2026-10-01',
      fridayWeekMode: 'sat_fri',
      logoDataUrl: PNG_1X1,
      qrisDataUrl: PNG_1X1,
      qrisLabel: 'QRIS Masjid Al-Falah',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid Al-Muhajirin',
      slug: 'al-muhajirin',
      city: 'Depok',
      startDate: '2026-10-01',
    });

    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, treasurerA.cookie, 'treasurer');

    const ledgerA = await fetchLedger(app, env, masjidA.id, treasurerA.cookie);
    const ledgerB = await fetchLedger(app, env, masjidB.id, adminB.cookie);

    const fundOpA = mustFind(ledgerA.funds, 'Operasional');
    const fundPembangunanA = mustFind(ledgerA.funds, 'Pembangunan');
    const accKasA = mustFind(ledgerA.accounts, 'Kas');
    const accBankA = mustFind(ledgerA.accounts, 'Bank');
    const catKotakA = mustFind(ledgerA.categories, 'Kotak Jumat');
    const catListrikA = mustFind(ledgerA.categories, 'Listrik & Air');

    // Add and archive a fund on Masjid A to confirm archived funds are omitted from fundBalances
    const addArchivedFundRes = await requestJson<{ item: FundDto; revision: number }>(
      app,
      env,
      `/api/masjids/${masjidA.id}/masters`,
      treasurerA.cookie,
      'POST',
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        type: 'funds',
        name: 'Dana Arsip Khusus',
        isRestricted: false,
      },
    );
    expect(addArchivedFundRes.res.status).toBe(201);
    if (!addArchivedFundRes.body.ok) throw new Error('addArchivedFundRes failed');

    const archiveFundRes = await requestJson<{ item: FundDto; revision: number }>(
      app,
      env,
      `/api/masjids/${masjidA.id}/masters/funds/${addArchivedFundRes.body.data.item.id}`,
      treasurerA.cookie,
      'PATCH',
      {
        commandId: randomUUID(),
        expectedRevision: 2,
        archived: true,
      },
    );
    expect(archiveFundRes.res.status).toBe(200);

    // Seed Golden Fixture on Masjid A with privateNote, reason, and donorName
    const openRes = await requestJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      'POST',
      {
        commandId: randomUUID(),
        expectedRevision: 3,
        kind: 'opening',
        fundId: fundOpA.id,
        accountId: accKasA.id,
        amount: 1_000_000,
        privateNote: 'RAHASIA-OPENING-990',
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
        expectedRevision: 4,
        kind: 'income',
        date: '2026-10-17',
        categoryId: catKotakA.id,
        publicNote: 'Kotak Jumat pekan 3',
        privateNote: 'RAHASIA-CATATAN-991',
        donorName: 'RAHASIA-DONATUR-993',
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
        expectedRevision: 5,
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

    const corrRes = await requestJson<{ revision: number }>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries/${expRes.body.data.entry.id}/correct`,
      treasurerA.cookie,
      'POST',
      {
        commandId: randomUUID(),
        expectedRevision: 6,
        reason: 'RAHASIA-KOREKSI-994',
        replacement: {
          kind: 'expense',
          date: '2026-10-18',
          categoryId: catListrikA.id,
          publicNote: 'Bayar listrik Oktober',
          privateNote: 'RAHASIA-PENGGANTI-995',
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
        expectedRevision: 7,
        kind: 'transfer',
        date: '2026-10-19',
        publicNote: 'Setoran ke rekening masjid',
        privateNote: 'RAHASIA-TRANSFER-996',
        reason: 'RAHASIA-ALASAN-992',
        postings: [
          { fundId: fundOpA.id, accountId: accKasA.id, amount: -300_000 },
          { fundId: fundOpA.id, accountId: accBankA.id, amount: 300_000 },
        ],
      },
    );
    expect(xferRes.res.status).toBe(201);

    // Seed public active target, private target, and archived public target on Masjid A
    const pubTargetRes = await requestJson<TargetDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/targets`,
      treasurerA.cookie,
      'POST',
      {
        title: 'Operasional Pekan Ini',
        description: 'Target dana operasional bulan Oktober',
        fundId: fundOpA.id,
        categoryId: catKotakA.id,
        targetAmount: 1_000_000,
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        isPublic: true,
        status: 'active',
      },
    );
    expect(pubTargetRes.res.status).toBe(201);

    const privTargetRes = await requestJson<TargetDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/targets`,
      treasurerA.cookie,
      'POST',
      {
        title: 'TARGET-PRIVAT-RAHASIA',
        description: 'Internal pengurus saja',
        fundId: fundPembangunanA.id,
        targetAmount: 5_000_000,
        startDate: '2026-10-01',
        isPublic: false,
        status: 'active',
      },
    );
    expect(privTargetRes.res.status).toBe(201);

    const archTargetRes = await requestJson<TargetDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/targets`,
      treasurerA.cookie,
      'POST',
      {
        title: 'TARGET-ARSIP-LAMA',
        description: 'Sudah diarsipkan',
        targetAmount: 2_000_000,
        startDate: '2026-10-01',
        isPublic: true,
        status: 'archived',
      },
    );
    expect(archTargetRes.res.status).toBe(201);

    // Seed Masjid B target & entry to confirm cross-tenant isolation
    const fundOpB = mustFind(ledgerB.funds, 'Operasional');
    const accKasB = mustFind(ledgerB.accounts, 'Kas');
    await requestJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidB.id}/entries`,
      adminB.cookie,
      'POST',
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'opening',
        fundId: fundOpB.id,
        accountId: accKasB.id,
        amount: 9_999_000,
      },
    );
    await requestJson<TargetDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/targets`,
      adminB.cookie,
      'POST',
      {
        title: 'TARGET-MASJID-B',
        targetAmount: 3_000_000,
        startDate: '2026-10-01',
        isPublic: true,
      },
    );

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-23T05:00:00.000Z'));

    // Unauthenticated GET /api/public/al-falah/summary
    const { res, body, rawText } = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/al-falah/summary',
      null,
    );
    expect(res.status).toBe(200);
    assertSecurityHeaders(res);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(body.ok).toBe(true);
    if (!body.ok) throw new Error('public summary failed');

    const forbidden = [
      'RAHASIA-OPENING-990',
      'RAHASIA-CATATAN-991',
      'RAHASIA-ALASAN-992',
      'RAHASIA-DONATUR-993',
      'RAHASIA-KOREKSI-994',
      'RAHASIA-PENGGANTI-995',
      'RAHASIA-TRANSFER-996',
      'RAHASIA-PENGELUARAN-LAMA',
      'rahasia-admin@masjid.test',
      'rahasia-bendahara@masjid.test',
      'rahasia-admin-b@masjid.test',
      'TARGET-PRIVAT-RAHASIA',
      'TARGET-ARSIP-LAMA',
      'TARGET-MASJID-B',
      'Dana Arsip Khusus',
      'privateNote',
      'donorName',
      'createdByUserId',
      '"reason"',
      'password_hash',
    ];
    for (const secret of forbidden) {
      expect(rawText).not.toContain(secret);
    }

    // Strict allowlist check on PublicMasjidProfileDto
    expect(Object.keys(body.data.masjid).sort()).toEqual([
      'address',
      'city',
      'currency',
      'fridayWeekMode',
      'logoDataUrl',
      'name',
      'qrisDataUrl',
      'qrisLabel',
      'slug',
      'timeZone',
    ]);
    expect(body.data.masjid).toEqual({
      currency: 'IDR',
      slug: 'al-falah',
      name: 'Masjid Al-Falah',
      city: 'Bekasi',
      address: 'Jl. Melati No. 10',
      timeZone: 'Asia/Jakarta',
      fridayWeekMode: 'sat_fri',
      logoDataUrl: PNG_1X1,
      qrisDataUrl: PNG_1X1,
      qrisLabel: 'QRIS Masjid Al-Falah',
    });

    // Cash summary reconciliation
    expect(body.data.cash).not.toBeNull();
    const cash = body.data.cash;
    if (cash === null) throw new Error('expected cash summary');
    expect(cash.period).toEqual({ from: '2026-10-17', to: '2026-10-23' });
    expect(cash.summary).toEqual({
      openingBalance: 1_000_000,
      openingMovements: 0,
      adjustments: 0,
      income: 200_000,
      expense: 80_000,
      transferIn: 300_000,
      transferOut: 300_000,
      closingBalance: 1_120_000,
    });
    expect(cash.fundBalances).toEqual([
      { fundId: fundOpA.id, fundName: 'Operasional', balance: 1_120_000 },
      { fundId: fundPembangunanA.id, fundName: 'Pembangunan', balance: 0 },
    ]);
    expect(cash.categoryBreakdown.incomeTotal).toBe(200_000);
    expect(cash.categoryBreakdown.expenseTotal).toBe(80_000);
    expect(cash.recentLines).toHaveLength(4);
    expect(cash.recentLines.some((line) => line.amount === -100_000)).toBe(false);
    expect(cash.recentLines.some((line) => line.kind === 'reversal')).toBe(false);
    for (const line of cash.recentLines) {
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
    expect(Number.isFinite(Date.parse(cash.issuedAt))).toBe(true);

    // Public targets only (isPublic=true & status!='archived')
    expect(body.data.targets).toHaveLength(1);
    const firstTarget = body.data.targets[0];
    if (firstTarget === undefined) throw new Error('expected target');
    expect(Object.keys(firstTarget).sort()).toEqual([
      'collectedAmount',
      'description',
      'endDate',
      'id',
      'percent',
      'remainingAmount',
      'startDate',
      'status',
      'targetAmount',
      'title',
    ]);
    expect(firstTarget).toMatchObject({
      title: 'Operasional Pekan Ini',
      targetAmount: 1_000_000,
      collectedAmount: 200_000,
      remainingAmount: 800_000,
      percent: 20,
      status: 'active',
    });

    // Toggle publicShowCash=false -> data.cash === null while targets remain
    const hideCashRes = await requestJson<MasjidDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}`,
      adminA.cookie,
      'PATCH',
      { publicShowCash: false },
    );
    expect(hideCashRes.res.status).toBe(200);

    const noCashSummary = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/al-falah/summary',
      null,
    );
    expect(noCashSummary.res.status).toBe(200);
    expect(noCashSummary.res.headers.get('cache-control')).toBe('no-store');
    assertSecurityHeaders(noCashSummary.res);
    if (!noCashSummary.body.ok) throw new Error('noCashSummary failed');
    expect(noCashSummary.body.data.cash).toBeNull();
    expect(noCashSummary.body.data.targets).toHaveLength(1);
    expect(noCashSummary.rawText).not.toContain('Kotak Jumat pekan 3');

    // Toggle publicShowTargets=false -> data.targets === []
    const hideTargetsRes = await requestJson<MasjidDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}`,
      adminA.cookie,
      'PATCH',
      { publicShowTargets: false },
    );
    expect(hideTargetsRes.res.status).toBe(200);

    const noTargetsSummary = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/al-falah/summary',
      null,
    );
    expect(noTargetsSummary.res.status).toBe(200);
    if (!noTargetsSummary.body.ok) throw new Error('noTargetsSummary failed');
    expect(noTargetsSummary.body.data.cash).toBeNull();
    expect(noTargetsSummary.body.data.targets).toEqual([]);
    expect(noTargetsSummary.rawText).not.toContain('Operasional Pekan Ini');

    // Toggle publicShowCash=true, publicShowTargets=false -> data.cash !== null, data.targets === []
    const cashOnlyRes = await requestJson<MasjidDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}`,
      adminA.cookie,
      'PATCH',
      { publicShowCash: true, publicShowTargets: false },
    );
    expect(cashOnlyRes.res.status).toBe(200);

    const cashOnlySummary = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/al-falah/summary',
      null,
    );
    expect(cashOnlySummary.res.status).toBe(200);
    if (!cashOnlySummary.body.ok) throw new Error('cashOnlySummary failed');
    expect(cashOnlySummary.body.data.cash).not.toBeNull();
    expect(cashOnlySummary.body.data.targets).toEqual([]);

    // Switch fridayWeekMode to fri_thu on Thursday 2026-10-22 (WIB) -> period 2026-10-16..2026-10-22
    const switchFriThu = await requestJson<MasjidDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}`,
      adminA.cookie,
      'PATCH',
      { fridayWeekMode: 'fri_thu' },
    );
    expect(switchFriThu.res.status).toBe(200);
    vi.setSystemTime(new Date('2026-10-22T05:00:00.000Z'));

    const friThuSummary = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/al-falah/summary',
      null,
    );
    expect(friThuSummary.res.status).toBe(200);
    if (!friThuSummary.body.ok || friThuSummary.body.data.cash === null) {
      throw new Error('friThuSummary failed');
    }
    expect(friThuSummary.body.data.masjid.fridayWeekMode).toBe('fri_thu');
    expect(friThuSummary.body.data.cash.period).toEqual({
      from: '2026-10-16',
      to: '2026-10-22',
    });
    expect(friThuSummary.body.data.cash.summary.closingBalance).toBe(1_120_000);

    // Toggle publicEnabled=false -> 404 identical to unknown slug
    const disablePubRes = await requestJson<MasjidDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}`,
      adminA.cookie,
      'PATCH',
      { publicEnabled: false },
    );
    expect(disablePubRes.res.status).toBe(200);

    const disabledResp = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/al-falah/summary',
      null,
    );
    const missingResp = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/tidak-dikenal/summary',
      null,
    );
    expect(disabledResp.res.status).toBe(404);
    expect(missingResp.res.status).toBe(404);
    assertSecurityHeaders(disabledResp.res);
    assertSecurityHeaders(missingResp.res);
    expect(disabledResp.res.headers.get('cache-control')).toBe('no-store');
    expect(missingResp.res.headers.get('cache-control')).toBe('no-store');
    expect(disabledResp.body).toEqual(missingResp.body);
  },
  15_000,
  );

  test(
    'caps recentLines to latest 20 entries, serves public /tv when enabled, and rejects invalid/disabled slugs with 404',
    async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: ctx.db };

    const admin = await registerUser(
      app,
      env,
      {
        name: 'Ketua Cap',
        email: 'ketua-cap@masjid.test',
        password: 'password-cap-kuat',
      },
      '198.51.100.10',
    );
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Ikhlas',
      slug: 'al-ikhlas',
      startDate: '2026-10-01',
      fridayWeekMode: 'sat_fri',
    });
    const ledger = await fetchLedger(app, env, masjid.id, admin.cookie);
    const fundOp = mustFind(ledger.funds, 'Operasional');
    const accKas = mustFind(ledger.accounts, 'Kas');
    const catKotak = mustFind(ledger.categories, 'Kotak Jumat');

    let rev = 1;
    for (let i = 1; i <= 25; i += 1) {
      const res = await requestJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjid.id}/entries`,
        admin.cookie,
        'POST',
        {
          commandId: randomUUID(),
          expectedRevision: rev,
          kind: 'income',
          date: '2026-10-17',
          createdAt: `2026-10-17T00:00:${String(i).padStart(2, '0')}.000Z`,
          categoryId: catKotak.id,
          publicNote: `Infak ke-${String(i).padStart(2, '0')}`,
          postings: [{ fundId: fundOp.id, accountId: accKas.id, amount: 10_000 }],
        },
      );
      expect(res.res.status).toBe(201);
      rev += 1;
    }

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-23T05:00:00.000Z'));

    const { res, body } = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/al-ikhlas/summary',
      null,
    );
    expect(res.status).toBe(200);
    assertSecurityHeaders(res);
    if (!body.ok || body.data.cash === null) throw new Error('expected cash summary');
    expect(body.data.cash.recentLines).toHaveLength(20);
    expect(body.data.cash.recentLines[0]?.publicNote).toBe('Infak ke-25');
    expect(body.data.cash.recentLines[19]?.publicNote).toBe('Infak ke-06');

    // Toggle publicShowCash=false when publicShowTargets=true and zero targets exist -> cash null & empty targets
    const hideCashZeroTargets = await requestJson<MasjidDto>(
      app,
      env,
      `/api/masjids/${masjid.id}`,
      admin.cookie,
      'PATCH',
      { publicShowCash: false },
    );
    expect(hideCashZeroTargets.res.status).toBe(200);
    const emptyRes = await requestJson<PublicSummaryDto>(
      app,
      env,
      '/api/public/al-ikhlas/summary',
      null,
    );
    expect(emptyRes.res.status).toBe(200);
    if (!emptyRes.body.ok) throw new Error('emptyRes failed');
    expect(emptyRes.body.data.cash).toBeNull();
    expect(emptyRes.body.data.targets).toEqual([]);

    const tvActiveRes = await requestJson<PublicTvDto>(
      app,
      env,
      '/api/public/al-ikhlas/tv',
      null,
    );
    expect(tvActiveRes.res.status).toBe(200);
    assertSecurityHeaders(tvActiveRes.res);
    expect(tvActiveRes.res.headers.get('cache-control')).toBe('no-store');
    expect(tvActiveRes.body.ok).toBe(true);

    for (const invalidPath of [
      '/api/public/ab/summary',
      '/api/public/ab/tv',
      '/api/public/INVALID_SLUG/summary',
      '/api/public/INVALID_SLUG/tv',
      '/api/public/api/summary',
      '/api/public/api/tv',
      '/api/public/tidak-dikenal/tv',
    ]) {
      const invalidRes = await app.fetch(new Request(`http://localhost${invalidPath}`), env);
      expect(invalidRes.status).toBe(404);
      assertSecurityHeaders(invalidRes);
    }

    // Disabling publicEnabled makes /tv return identical 404 to unknown slug
    const disablePub = await requestJson<MasjidDto>(
      app,
      env,
      `/api/masjids/${masjid.id}`,
      admin.cookie,
      'PATCH',
      { publicEnabled: false },
    );
    expect(disablePub.res.status).toBe(200);
    const tvDisabled = await requestJson<PublicTvDto>(
      app,
      env,
      '/api/public/al-ikhlas/tv',
      null,
    );
    const tvMissing = await requestJson<PublicTvDto>(
      app,
      env,
      '/api/public/tidak-dikenal/tv',
      null,
    );
    expect(tvDisabled.res.status).toBe(404);
    expect(tvMissing.res.status).toBe(404);
    assertSecurityHeaders(tvDisabled.res);
    expect(tvDisabled.body).toEqual(tvMissing.body);
  },
  15_000,
  );

  test(
    'applies security headers and cache-control globally across API, immutable ASSETS, and error responses',
    async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();

    // 1. /api/health
    const healthRes = await app.fetch(new Request('http://localhost/api/health'), { DB: ctx.db });
    expect(healthRes.status).toBe(200);
    assertSecurityHeaders(healthRes);

    // 2. Private API endpoints carry Cache-Control: no-store even on 401
    const meRes = await app.fetch(new Request('http://localhost/api/auth/me'), { DB: ctx.db });
    expect(meRes.status).toBe(401);
    expect(meRes.headers.get('cache-control')).toBe('no-store');
    assertSecurityHeaders(meRes);

    const masjidsRes = await app.fetch(new Request('http://localhost/api/masjids'), { DB: ctx.db });
    expect(masjidsRes.status).toBe(401);
    expect(masjidsRes.headers.get('cache-control')).toBe('no-store');
    assertSecurityHeaders(masjidsRes);

    // 3. Unknown API route 404
    const apiNotFound = await app.fetch(new Request('http://localhost/api/tidak-ada'), {
      DB: ctx.db,
    });
    expect(apiNotFound.status).toBe(404);
    assertSecurityHeaders(apiNotFound);

    // 4. Non-API fallback without ASSETS
    const assetNotFound = await app.fetch(new Request('http://localhost/m/al-falah'), {
      DB: ctx.db,
    });
    expect(assetNotFound.status).toBe(404);
    assertSecurityHeaders(assetNotFound);

    // 5. Non-API ASSETS response with immutable headers (simulates Workers Fetcher.fetch)
    const immutableAssets: Fetcher = {
      fetch: () => {
        const res = new Response('<html><body>ok</body></html>', {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'x-frame-options': 'SAMEORIGIN',
          },
        });
        Object.defineProperty(res, 'headers', {
          value: new Proxy(res.headers, {
            get(target, prop) {
              if (prop === 'set' || prop === 'append' || prop === 'delete') {
                return () => {
                  throw new TypeError("Can't modify immutable headers");
                };
              }
              const val: unknown = Reflect.get(target, prop, target);
              if (typeof val === 'function') {
                const fn = val as (...args: unknown[]) => unknown;
                return (...args: unknown[]) => fn.apply(target, args);
              }
              return val;
            },
          }),
        });
        return Promise.resolve(res);
      },
    };

    const assetRes = await app.fetch(new Request('http://localhost/m/al-falah'), {
      DB: ctx.db,
      ASSETS: immutableAssets,
    });
    expect(assetRes.status).toBe(200);
    expect(await assetRes.text()).toBe('<html><body>ok</body></html>');
    assertSecurityHeaders(assetRes);

    // 6. onError 500 responses (API and non-API) still carry security headers
    const throwingDb = {
      prepare: () => {
        throw new Error('boom db');
      },
    } as unknown as D1Database;
    const apiErrRes = await app.fetch(new Request('http://localhost/api/public/al-falah/summary'), {
      DB: throwingDb,
    });
    expect(apiErrRes.status).toBe(500);
    assertSecurityHeaders(apiErrRes);

    const throwingAssets: Fetcher = {
      fetch: () => Promise.reject(new Error('boom assets')),
    };
    const assetErrRes = await app.fetch(new Request('http://localhost/m/al-falah'), {
      DB: ctx.db,
      ASSETS: throwingAssets,
    });
    expect(assetErrRes.status).toBe(500);
    assertSecurityHeaders(assetErrRes);
  },
  15_000,
  );

  test(
    'returns strictly allowlisted Wave 2 schedules/announcements, hides notes/inactive/internal/expired/future/inventory, and honors publicShowSchedules even when cash & targets are hidden (Review Focus #3)',
    async () => {
      const ctx = await createTestDb();
      dispose = ctx.dispose;
      const app = createWorkerApp();
      const env: WorkerEnv = { DB: ctx.db };

      const adminA = await registerUser(
        app,
        env,
        {
          name: 'Ketua Jadwal A',
          email: 'ketua-jadwal-a@masjid.test',
          password: 'password-ketua-jadwal',
        },
        '198.51.100.30',
      );
      const secretaryA = await registerUser(
        app,
        env,
        {
          name: 'Sekretaris Jadwal A',
          email: 'sekretaris-jadwal-a@masjid.test',
          password: 'password-sek-jadwal',
        },
        '198.51.100.31',
      );
      const adminB = await registerUser(
        app,
        env,
        {
          name: 'Ketua Jadwal B',
          email: 'ketua-jadwal-b@masjid.test',
          password: 'password-ketua-b-jadwal',
        },
        '198.51.100.32',
      );

      const masjidA = await createMasjid(app, env, adminA.cookie, {
        name: 'Masjid Al-Hidayah',
        slug: 'al-hidayah-pub',
        startDate: '2026-10-01',
      });
      const masjidB = await createMasjid(app, env, adminB.cookie, {
        name: 'Masjid Al-Barkah',
        slug: 'al-barkah-pub',
        startDate: '2026-10-01',
      });
      await inviteAndJoin(app, env, adminA.cookie, masjidA.id, secretaryA.cookie, 'secretary');

      // Seed Friday schedules: 1 past (2026-10-16) + 5 upcoming starting 2026-10-23 -> LIMIT 4 returned
      for (const sched of [
        {
          fridayDate: '2026-10-16',
          khatib: 'KHATIB-LAMPAU-700',
          notes: 'RAHASIA-LAMPAU',
        },
        {
          fridayDate: '2026-10-23',
          khatib: 'Ust. Ahmad',
          imam: 'Ust. Budi',
          muazin: 'Pak Hasan',
          bilal: 'Mas Ali',
          topic: 'Amanah Pengurus',
          notes: 'RAHASIA-JADWAL-701',
        },
        { fridayDate: '2026-10-30', khatib: 'Ust. Farhan' },
        { fridayDate: '2026-11-06', khatib: 'Ust. Ridwan' },
        { fridayDate: '2026-11-13', khatib: 'Ust. Yusuf' },
        { fridayDate: '2026-11-20', khatib: 'KHATIB-KELIMA-LIMIT' },
      ]) {
        const res = await requestJson<FridayScheduleDto>(
          app,
          env,
          `/api/masjids/${masjidA.id}/friday-schedules`,
          secretaryA.cookie,
          'PUT',
          sched,
        );
        expect(res.res.status).toBe(201);
      }

      // Seed Regular studies: 2 active + 1 inactive, with internal notes
      const activeStudy1 = await requestJson<RegularStudyDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/studies`,
        secretaryA.cookie,
        'POST',
        {
          title: 'Kajian Ba\'da Maghrib',
          dayOfWeek: 3,
          startTime: '18:15',
          speaker: 'Ust. Mansur',
          location: 'Ruang Utama',
          isActive: true,
          notes: 'RAHASIA-KAJIAN-702',
        },
      );
      const activeStudy2 = await requestJson<RegularStudyDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/studies`,
        secretaryA.cookie,
        'POST',
        {
          title: 'Kajian Subuh Ahad',
          dayOfWeek: 0,
          startTime: '05:30',
          speaker: 'Ust. Hakim',
          isActive: true,
        },
      );
      const inactiveStudy = await requestJson<RegularStudyDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/studies`,
        secretaryA.cookie,
        'POST',
        {
          title: 'KAJIAN-NONAKTIF-703',
          dayOfWeek: 2,
          startTime: '19:00',
          speaker: 'Ust. Nonaktif',
          isActive: false,
        },
      );
      expect(activeStudy1.res.status).toBe(201);
      expect(activeStudy2.res.status).toBe(201);
      expect(inactiveStudy.res.status).toBe(201);

      // Seed Announcements: 2 active public, 1 non-public, 1 expired, 1 future
      for (const ann of [
        {
          title: 'Kerja Bakti Akhir Pekan',
          body: 'Mari bersih-bersih masjid Ahad pagi.',
          startsAt: '2026-10-20',
          endsAt: '2026-10-25',
          showOnPublic: true,
        },
        {
          title: 'Penerimaan Santri TPA',
          body: 'Pendaftaran dibuka setiap hari kerja.',
          startsAt: '2026-10-23',
          endsAt: null,
          showOnPublic: true,
        },
        {
          title: 'RAHASIA-INTERNAL-704',
          body: 'Agenda tertutup takmir.',
          startsAt: '2026-10-20',
          endsAt: '2026-10-30',
          showOnPublic: false,
        },
        {
          title: 'KADALUARSA-705',
          body: 'Pengumuman sudah selesai kemarin.',
          startsAt: '2026-10-01',
          endsAt: '2026-10-22',
          showOnPublic: true,
        },
        {
          title: 'MENDATANG-706',
          body: 'Belum waktunya tampil di publik.',
          startsAt: '2026-10-24',
          endsAt: '2026-10-30',
          showOnPublic: true,
        },
      ]) {
        const res = await requestJson<AnnouncementDto>(
          app,
          env,
          `/api/masjids/${masjidA.id}/announcements`,
          secretaryA.cookie,
          'POST',
          ann,
        );
        expect(res.res.status).toBe(201);
      }

      // Seed inventory item directly in D1 to ensure zero inventory leaks to /public/:slug/summary
      await ctx.db
        .prepare(
          `INSERT INTO inventory_items (id, masjid_id, code, name, quantity, updated_at)
           VALUES (?, ?, 'INV-RAHASIA-705', 'Brankas Rahasia Takmir', 2, '2026-10-20T00:00:00.000Z')`,
        )
        .bind(randomUUID(), masjidA.id)
        .run();

      // Seed Masjid B data to confirm zero cross-tenant leakage
      await requestJson<FridayScheduleDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/friday-schedules`,
        adminB.cookie,
        'PUT',
        { fridayDate: '2026-10-23', khatib: 'SCHED-MASJID-B' },
      );

      // Hide cash and targets while keeping publicShowSchedules = true
      const hideCashAndTargets = await requestJson<MasjidDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}`,
        adminA.cookie,
        'PATCH',
        { publicShowCash: false, publicShowTargets: false, publicShowSchedules: true },
      );
      expect(hideCashAndTargets.res.status).toBe(200);

      // Set clock to Friday 2026-10-23 12:00 WIB (05:00 UTC)
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-23T05:00:00.000Z'));

      const { res, body, rawText } = await requestJson<PublicSummaryDto>(
        app,
        env,
        '/api/public/al-hidayah-pub/summary',
        null,
      );
      expect(res.status).toBe(200);
      assertSecurityHeaders(res);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(body.ok).toBe(true);
      if (!body.ok) throw new Error('public summary failed');

      expect(body.data.cash).toBeNull();
      expect(body.data.targets).toEqual([]);
      expect(body.data.schedules).not.toBeNull();
      const schedules = body.data.schedules;
      if (schedules === null) throw new Error('expected schedules');

      // Zero leaks check
      const forbidden = [
        'KHATIB-LAMPAU-700',
        'RAHASIA-LAMPAU',
        'RAHASIA-JADWAL-701',
        'KHATIB-KELIMA-LIMIT',
        'RAHASIA-KAJIAN-702',
        'KAJIAN-NONAKTIF-703',
        'RAHASIA-INTERNAL-704',
        'KADALUARSA-705',
        'MENDATANG-706',
        'INV-RAHASIA-705',
        'Brankas Rahasia Takmir',
        'SCHED-MASJID-B',
        'ketua-jadwal-a@masjid.test',
        'sekretaris-jadwal-a@masjid.test',
        'updatedByUserId',
        'createdByUserId',
        '"notes"',
      ];
      for (const secret of forbidden) {
        expect(rawText).not.toContain(secret);
      }

      // Exact allowlist columns and order checks
      expect(schedules.fridaySchedules.map((s) => s.fridayDate)).toEqual([
        '2026-10-23',
        '2026-10-30',
        '2026-11-06',
        '2026-11-13',
      ]);
      const firstFriday = schedules.fridaySchedules[0];
      if (firstFriday === undefined) throw new Error('expected first friday');
      expect(Object.keys(firstFriday).sort()).toEqual([
        'bilal',
        'fridayDate',
        'id',
        'imam',
        'khatib',
        'muazin',
        'topic',
      ]);

      expect(schedules.regularStudies.map((s) => s.title)).toEqual([
        'Kajian Subuh Ahad',
        "Kajian Ba'da Maghrib",
      ]);
      const firstStudy = schedules.regularStudies[0];
      if (firstStudy === undefined) throw new Error('expected first study');
      expect(Object.keys(firstStudy).sort()).toEqual([
        'dayOfWeek',
        'id',
        'location',
        'speaker',
        'startTime',
        'title',
      ]);

      expect(schedules.announcements.map((a) => a.title)).toEqual([
        'Penerimaan Santri TPA',
        'Kerja Bakti Akhir Pekan',
      ]);
      const firstAnn = schedules.announcements[0];
      if (firstAnn === undefined) throw new Error('expected first announcement');
      expect(Object.keys(firstAnn).sort()).toEqual([
        'body',
        'endsAt',
        'id',
        'startsAt',
        'title',
      ]);

      // Toggle publicShowSchedules=false -> schedules === null
      const hideSchedules = await requestJson<MasjidDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}`,
        adminA.cookie,
        'PATCH',
        { publicShowSchedules: false },
      );
      expect(hideSchedules.res.status).toBe(200);

      const hiddenRes = await requestJson<PublicSummaryDto>(
        app,
        env,
        '/api/public/al-hidayah-pub/summary',
        null,
      );
      expect(hiddenRes.res.status).toBe(200);
      if (!hiddenRes.body.ok) throw new Error('hiddenRes failed');
      expect(hiddenRes.body.data.schedules).toBeNull();
      expect(hiddenRes.rawText).not.toContain('Ust. Ahmad');
      expect(hiddenRes.rawText).not.toContain('Kajian Subuh Ahad');
      expect(hiddenRes.rawText).not.toContain('Kerja Bakti Akhir Pekan');
    },
    15_000,
  );

  test(
    'never leaks API-created inventory items, notes, or history logs to /api/public/:slug/summary even when all public toggles are enabled (Review Focus #3)',
    async () => {
      const ctx = await createTestDb();
      dispose = ctx.dispose;
      const app = createWorkerApp();
      const env: WorkerEnv = { DB: ctx.db };

      const admin = await registerUser(
        app,
        env,
        {
          name: 'Ketua Inventaris Publik',
          email: 'ketua-inv-pub@masjid.test',
          password: 'password-ketua-inv-pub',
        },
        '198.51.100.40',
      );
      const masjid = await createMasjid(app, env, admin.cookie, {
        name: 'Masjid Al-Muhsinin',
        slug: 'al-muhsinin-inv-pub',
        startDate: '2026-10-01',
      });

      const createdInv = await requestJson<{ item: InventoryItemDto; log: InventoryLogDto }>(
        app,
        env,
        `/api/masjids/${masjid.id}/inventory`,
        admin.cookie,
        'POST',
        {
          code: 'INV-RAHASIA-705',
          name: 'Brankas Bendahara Rahasia',
          category: 'Keamanan',
          quantity: 3,
          location: 'Ruang Takmir Dalam',
          source: 'wakaf',
          notes: 'CATATAN-INVENTARIS-RAHASIA-708',
          logNote: 'LOG-INVENTARIS-RAHASIA-709',
        },
      );
      expect(createdInv.res.status).toBe(201);
      if (!createdInv.body.ok) throw new Error('createdInv failed');

      const updatedInv = await requestJson<{ item: InventoryItemDto; log: InventoryLogDto }>(
        app,
        env,
        `/api/masjids/${masjid.id}/inventory/${createdInv.body.data.item.id}`,
        admin.cookie,
        'PATCH',
        {
          quantity: 2,
          condition: 'needs_repair',
          logNote: 'LOG-PERBAIKAN-RAHASIA-710',
        },
      );
      expect(updatedInv.res.status).toBe(200);

      const { res, body, rawText } = await requestJson<PublicSummaryDto>(
        app,
        env,
        '/api/public/al-muhsinin-inv-pub/summary',
        null,
      );
      expect(res.status).toBe(200);
      assertSecurityHeaders(res);
      expect(body.ok).toBe(true);
      if (!body.ok) throw new Error('public summary failed');

      expect(Object.keys(body.data).sort()).toEqual([
        'cash',
        'masjid',
        'schedules',
        'seasonal',
        'targets',
      ]);
      expect(body.data.seasonal).toBeNull();
      for (const secret of [
        'INV-RAHASIA-705',
        'Brankas Bendahara Rahasia',
        'Ruang Takmir Dalam',
        'CATATAN-INVENTARIS-RAHASIA-708',
        'LOG-INVENTARIS-RAHASIA-709',
        'LOG-PERBAIKAN-RAHASIA-710',
        'inventoryItems',
        'inventoryLogs',
      ]) {
        expect(rawText).not.toContain(secret);
      }
    },
    15_000,
  );

  test(
    'never leaks Zakat or Kurban PII (muzaki, mustahik, area, participant, onBehalfOf, recipientGroup, notes) on /summary or /tv, even when publicShowCash/Targets/Schedules are false (Review Focus #1)',
    async () => {
      const ctx = await createTestDb();
      dispose = ctx.dispose;
      const app = createWorkerApp();
      const env: WorkerEnv = { DB: ctx.db };

      const adminA = await registerUser(
        app,
        env,
        {
          name: 'Ketua Zakat A',
          email: 'ketua-zakat-pub@masjid.test',
          password: 'password-ketua-zakat-pub',
        },
        '198.51.100.70',
      );
      const adminB = await registerUser(
        app,
        env,
        {
          name: 'Ketua Zakat B',
          email: 'ketua-zakat-pub-b@masjid.test',
          password: 'password-ketua-zakat-b',
        },
        '198.51.100.71',
      );

      const masjidA = await createMasjid(app, env, adminA.cookie, {
        name: 'Masjid Al-Amanah',
        slug: 'al-amanah-seasonal',
        startDate: '2026-10-01',
      });
      const masjidB = await createMasjid(app, env, adminB.cookie, {
        name: 'Masjid Lain',
        slug: 'masjid-lain-seasonal',
        startDate: '2026-10-01',
      });

      // Seed Zakat & Kurban with Review Focus #1 sentinel PII strings on Masjid A
      const zPeriod = await requestJson<ZakatPeriodDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/zakat/periods`,
        adminA.cookie,
        'POST',
        {
          title: 'Ramadhan 1448H',
          year: 2027,
          fitrahMoneyPerPerson: 45_000,
          fitrahRiceGramsPerPerson: 2500,
        },
      );
      expect(zPeriod.res.status).toBe(201);
      if (!zPeriod.body.ok) throw new Error('zPeriod failed');

      const zReceipt = await requestJson<ZakatReceiptDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/zakat/receipts`,
        adminA.cookie,
        'POST',
        {
          periodId: zPeriod.body.data.id,
          commandId: randomUUID(),
          date: '2027-03-20',
          kind: 'fitrah',
          muzakiName: 'RAHASIA-MUZAKI-801',
          soulCount: 3,
          moneyAmount: 135_000,
          riceGrams: 7_500,
          note: 'RAHASIA-NOTA-ZAKAT-807',
        },
      );
      expect(zReceipt.res.status).toBe(201);

      const zMustahik = await requestJson<ZakatMustahikDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/zakat/mustahiks`,
        adminA.cookie,
        'POST',
        {
          periodId: zPeriod.body.data.id,
          name: 'RAHASIA-MUSTAHIK-802',
          asnaf: 'fakir',
          area: 'RAHASIA-ALAMAT-803',
          priorityNote: 'RAHASIA-PRIORITAS-808',
        },
      );
      expect(zMustahik.res.status).toBe(201);
      if (!zMustahik.body.ok) throw new Error('zMustahik failed');

      const zDist = await requestJson<ZakatDistributionDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/zakat/distributions`,
        adminA.cookie,
        'POST',
        {
          periodId: zPeriod.body.data.id,
          mustahikId: zMustahik.body.data.id,
          date: '2027-03-26',
          moneyAmount: 100_000,
          riceGrams: 2_500,
          status: 'distributed',
        },
      );
      expect(zDist.res.status).toBe(201);

      const qPeriod = await requestJson<QurbanPeriodDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/qurban/periods`,
        adminA.cookie,
        'POST',
        { title: 'Iduladha 1448H', year: 2027 },
      );
      expect(qPeriod.res.status).toBe(201);
      if (!qPeriod.body.ok) throw new Error('qPeriod failed');

      const qAnimal = await requestJson<QurbanAnimalDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/qurban/animals`,
        adminA.cookie,
        'POST',
        {
          periodId: qPeriod.body.data.id,
          code: 'SAPI-RAHASIA-01',
          species: 'cow',
          pricePerShare: 3_500_000,
          notes: 'RAHASIA-CATATAN-HEWAN-809',
        },
      );
      expect(qAnimal.res.status).toBe(201);
      if (!qAnimal.body.ok) throw new Error('qAnimal failed');

      const qPart = await requestJson<QurbanParticipantDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/qurban/participants`,
        adminA.cookie,
        'POST',
        {
          animalId: qAnimal.body.data.id,
          participantName: 'RAHASIA-KURBAN-804',
          onBehalfOf: 'RAHASIA-ATASNAMA-805',
          paidAmount: 3_500_000,
          paymentStatus: 'paid',
        },
      );
      expect(qPart.res.status).toBe(201);

      const qDist = await requestJson<QurbanDistributionDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/qurban/distributions`,
        adminA.cookie,
        'POST',
        {
          periodId: qPeriod.body.data.id,
          recipientGroup: 'RAHASIA-PENERIMA-806',
          packetCount: 40,
          note: 'RAHASIA-CATATAN-KURBAN-810',
        },
      );
      expect(qDist.res.status).toBe(201);

      // Seed Masjid B seasonal data to verify zero cross-tenant leakage
      const zPeriodB = await requestJson<ZakatPeriodDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/zakat/periods`,
        adminB.cookie,
        'POST',
        { title: 'MASJID-B-ZAKAT', year: 2027, fitrahMoneyPerPerson: 50_000 },
      );
      if (zPeriodB.body.ok) {
        await requestJson<ZakatReceiptDto>(
          app,
          env,
          `/api/masjids/${masjidB.id}/zakat/receipts`,
          adminB.cookie,
          'POST',
          {
            periodId: zPeriodB.body.data.id,
            commandId: randomUUID(),
            date: '2027-03-20',
            kind: 'mal',
            muzakiName: 'MASJID-B-MUZAKI',
            moneyAmount: 9_999_000,
          },
        );
      }

      // Default publicShowSeasonal=false -> seasonal: null and 0 totals/PII on both /summary & /tv
      for (const path of [
        '/api/public/al-amanah-seasonal/summary',
        '/api/public/al-amanah-seasonal/tv',
      ]) {
        const hidden = await requestJson<{ seasonal: unknown }>(app, env, path, null);
        expect(hidden.res.status).toBe(200);
        if (!hidden.body.ok) throw new Error('hidden failed');
        expect(hidden.body.data.seasonal).toBeNull();
        expect(hidden.rawText).not.toContain('RAHASIA-MUZAKI-801');
        expect(hidden.rawText).not.toContain('135000');
      }

      // Enable ONLY publicShowSeasonal=true while setting publicShowCash=false, Targets=false, Schedules=false
      const toggleRes = await requestJson<MasjidDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}`,
        adminA.cookie,
        'PATCH',
        {
          publicShowCash: false,
          publicShowTargets: false,
          publicShowSchedules: false,
          publicShowSeasonal: true,
        },
      );
      expect(toggleRes.res.status).toBe(200);

      const summaryRes = await requestJson<PublicSummaryDto>(
        app,
        env,
        '/api/public/al-amanah-seasonal/summary',
        null,
      );
      const tvRes = await requestJson<PublicTvDto>(
        app,
        env,
        '/api/public/al-amanah-seasonal/tv',
        null,
      );

      expect(summaryRes.res.status).toBe(200);
      expect(tvRes.res.status).toBe(200);
      assertSecurityHeaders(summaryRes.res);
      assertSecurityHeaders(tvRes.res);
      if (!summaryRes.body.ok || !tvRes.body.ok) throw new Error('expected ok public seasonal');

      const expectedSeasonal = {
        zakat: {
          periodTitle: 'Ramadhan 1448H',
          year: 2027,
          status: 'open',
          summary: {
            collectedMoneyAmount: 135_000,
            collectedRiceGrams: 7_500,
            distributedMoneyAmount: 100_000,
            distributedRiceGrams: 2_500,
            plannedMoneyAmount: 0,
            plannedRiceGrams: 0,
            remainingMoneyAmount: 35_000,
            remainingRiceGrams: 5_000,
            isMoneyOverDistributed: false,
            isRiceOverDistributed: false,
            receiptCount: 1,
            totalSouls: 3,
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
            totalPaidAmount: 3_500_000,
            totalPackets: 40,
          },
        },
      };

      expect(summaryRes.body.data.cash).toBeNull();
      expect(summaryRes.body.data.targets).toEqual([]);
      expect(summaryRes.body.data.schedules).toBeNull();
      expect(summaryRes.body.data.seasonal).toEqual(expectedSeasonal);
      expect(tvRes.body.data.seasonal).toEqual(expectedSeasonal);

      const forbiddenStrings = [
        'RAHASIA-MUZAKI-801',
        'RAHASIA-MUSTAHIK-802',
        'RAHASIA-ALAMAT-803',
        'RAHASIA-KURBAN-804',
        'RAHASIA-ATASNAMA-805',
        'RAHASIA-PENERIMA-806',
        'RAHASIA-NOTA-ZAKAT-807',
        'RAHASIA-PRIORITAS-808',
        'RAHASIA-CATATAN-HEWAN-809',
        'RAHASIA-CATATAN-KURBAN-810',
        'SAPI-RAHASIA-01',
        'MASJID-B-ZAKAT',
        'MASJID-B-MUZAKI',
        'ketua-zakat-pub@masjid.test',
        'muzakiName',
        'participantName',
        'onBehalfOf',
        'recipientGroup',
        'priorityNote',
      ];
      for (const raw of [summaryRes.rawText, tvRes.rawText]) {
        for (const secret of forbiddenStrings) {
          expect(raw).not.toContain(secret);
        }
      }
    },
    15_000,
  );
});
