import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import type { Summary } from '../../src/domain/model';
import { validateDataset } from '../../src/domain/validate';
import type {
  AccountDto,
  ApiResult,
  CategoryDto,
  EntryDto,
  FundDto,
  InviteDto,
  MasjidDto,
  MeDto,
} from '../../src/shared/contracts';
import type { Role } from '../../src/shared/rbac';
import { createWorkerApp } from '../../src/worker/app';
import { loadMasjidDataset } from '../../src/worker/db/ledger-repo';
import { createTestDb } from './support/test-db';

interface LedgerResponseData {
  masjid: MasjidDto;
  role: Role;
  revision: number;
  summary: Summary;
  balances: {
    total: number;
    byFund: Record<string, number>;
    byAccount: Record<string, number>;
  };
  funds: FundDto[];
  accounts: AccountDto[];
  categories: CategoryDto[];
  entries: EntryDto[];
  totalEntries: number;
  hasMore: boolean;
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

interface MasterMutationData<T> {
  type: 'funds' | 'accounts' | 'categories';
  item: T;
  revision: number;
}

interface CreatedInviteDto extends InviteDto {
  token: string;
  invitePath: string;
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
  input: { name: string; slug: string; startDate?: string },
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
  query = '',
): Promise<{ res: Response; body: ApiResult<LedgerResponseData> }> {
  const suffix = query.length > 0 ? `?${query}` : '';
  const res = await app.fetch(
    new Request(`http://localhost/api/masjids/${masjidId}/ledger${suffix}`, {
      headers: { cookie },
    }),
    env,
  );
  const body = (await res.json()) as ApiResult<LedgerResponseData>;
  return { res, body };
}

async function postJson<T>(
  app: ReturnType<typeof createWorkerApp>,
  env: { DB: D1Database },
  path: string,
  cookie: string,
  payload: unknown,
  method: 'POST' | 'PATCH' = 'POST',
): Promise<{ res: Response; body: ApiResult<T> }> {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload),
    }),
    env,
  );
  const body = (await res.json()) as ApiResult<T>;
  return { res, body };
}

function mustFind<T extends { name: string }>(items: readonly T[], name: string): T {
  const found = items.find((item) => item.name === name);
  if (found === undefined) throw new Error(`Missing seeded master: ${name}`);
  return found;
}

describe('Worker Ledger API (FR-03, FR-04, Review Focus #1 & #4)', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test('enforces Golden Fixture, commandId idempotency, 409 STALE_REVISION, restricted fund confirm, opening adjust, and cross-tenant RBAC', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    // 1. Seed Masjid A (admin + treasurer + secretary + auditor) & Masjid B (admin)
    const adminA = await registerUser(app, env, {
      name: 'Ketua A',
      email: 'admin-a@masjid.id',
      password: 'password-admin-a-123',
    });
    const treasurerA = await registerUser(
      app,
      env,
      {
        name: 'Bendahara A',
        email: 'bendahara-a@masjid.id',
        password: 'password-bendahara-a',
      },
      '198.51.100.2',
    );
    const secretaryA = await registerUser(
      app,
      env,
      {
        name: 'Sekretaris A',
        email: 'sekretaris-a@masjid.id',
        password: 'password-sekretaris-a',
      },
      '198.51.100.3',
    );
    const auditorA = await registerUser(
      app,
      env,
      {
        name: 'Pengawas A',
        email: 'auditor-a@masjid.id',
        password: 'password-auditor-a',
      },
      '198.51.100.4',
    );
    const adminB = await registerUser(
      app,
      env,
      {
        name: 'Ketua B',
        email: 'admin-b@masjid.id',
        password: 'password-admin-b-123',
      },
      '198.51.100.5',
    );

    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Al-Ikhlas',
      slug: 'al-ikhlas',
      startDate: '2026-10-01',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid An-Nur',
      slug: 'an-nur',
      startDate: '2026-10-01',
    });

    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, treasurerA.cookie, 'treasurer');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, secretaryA.cookie, 'secretary');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, auditorA.cookie, 'auditor');

    const initA = await fetchLedger(app, env, masjidA.id, treasurerA.cookie);
    expect(initA.res.status).toBe(200);
    if (!initA.body.ok) throw new Error('initA failed');
    expect(initA.body.data.revision).toBe(1);
    expect(initA.body.data.balances.total).toBe(0);

    const initB = await fetchLedger(app, env, masjidB.id, adminB.cookie);
    expect(initB.res.status).toBe(200);
    if (!initB.body.ok) throw new Error('initB failed');

    const fundOpA = mustFind(initA.body.data.funds, 'Operasional');
    const fundPembA = mustFind(initA.body.data.funds, 'Pembangunan');
    const accKasA = mustFind(initA.body.data.accounts, 'Kas');
    const accBankA = mustFind(initA.body.data.accounts, 'Bank');
    const catKotakA = mustFind(initA.body.data.categories, 'Kotak Jumat');
    const catListrikA = mustFind(initA.body.data.categories, 'Listrik & Air');
    const fundOpB = mustFind(initB.body.data.funds, 'Operasional');
    const accKasB = mustFind(initB.body.data.accounts, 'Kas');

    // Seed an opening on Masjid B for cross-tenant IDOR tests later
    const openingBRes = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidB.id}/entries`,
      adminB.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'opening',
        fundId: fundOpB.id,
        accountId: accKasB.id,
        amount: 500_000,
      },
    );
    expect(openingBRes.res.status).toBe(201);
    if (!openingBRes.body.ok) throw new Error('openingB failed');
    const openingBId = openingBRes.body.data.entry.id;

    // 2. Golden Fixture on Masjid A:
    //    Opening 1.000.000, income 200.000, expense 100.000 -> correct 80.000, transfer 300.000 Kas->Bank
    const openingRes = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'opening',
        fundId: fundOpA.id,
        accountId: accKasA.id,
        amount: 1_000_000,
      },
    );
    expect(openingRes.res.status).toBe(201);
    if (!openingRes.body.ok) throw new Error('opening failed');
    const openingAId = openingRes.body.data.entry.id;
    expect(openingRes.body.data.revision).toBe(2);

    const incomeCmdId = randomUUID();
    const incomePayload = {
      commandId: incomeCmdId,
      expectedRevision: 2,
      kind: 'income' as const,
      date: '2026-10-02',
      categoryId: catKotakA.id,
      publicNote: 'Kotak Jumat pekan 1',
      privateNote: 'Dihitung bersama Pak RT',
      donorName: 'Hamba Allah',
      postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 200_000 }],
    };
    const incomeRes = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      incomePayload,
    );
    expect(incomeRes.res.status).toBe(201);
    if (!incomeRes.body.ok) throw new Error('income failed');
    expect(incomeRes.body.data.revision).toBe(3);
    expect(incomeRes.body.data.entry.donorName).toBe('Hamba Allah');
    expect(incomeRes.body.data.entry.createdByUserId).toBe(treasurerA.userId);

    const expenseRes = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 3,
        kind: 'expense',
        date: '2026-10-03',
        categoryId: catListrikA.id,
        publicNote: 'Token listrik masjid',
        privateNote: 'Nota awal salah baca',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: -100_000 }],
      },
    );
    expect(expenseRes.res.status).toBe(201);
    if (!expenseRes.body.ok) throw new Error('expense failed');
    const expenseAId = expenseRes.body.data.entry.id;
    expect(expenseRes.body.data.revision).toBe(4);

    const correctCmdId = randomUUID();
    const correctPayload = {
      commandId: correctCmdId,
      expectedRevision: 4,
      reason: 'Koreksi nominal nota listrik menjadi Rp80.000',
      replacement: {
        kind: 'expense' as const,
        date: '2026-10-03',
        categoryId: catListrikA.id,
        publicNote: 'Token listrik masjid',
        privateNote: 'Nota asli Rp80.000',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: -80_000 }],
      },
    };
    const correctRes = await postJson<CorrectionMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries/${expenseAId}/correct`,
      treasurerA.cookie,
      correctPayload,
    );
    expect(correctRes.res.status).toBe(201);
    if (!correctRes.body.ok) throw new Error('correct failed');
    expect(correctRes.body.data.revision).toBe(5);
    expect(correctRes.body.data.reversal.kind).toBe('reversal');
    expect(correctRes.body.data.reversal.reversalOf).toBe(expenseAId);
    expect(correctRes.body.data.replacement.replacesId).toBe(expenseAId);

    // Repeating same correction commandId returns 200 idempotent even with stale expectedRevision
    const correctRetry = await postJson<CorrectionMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries/${expenseAId}/correct`,
      treasurerA.cookie,
      correctPayload,
    );
    expect(correctRetry.res.status).toBe(200);
    if (!correctRetry.body.ok) throw new Error('correct retry failed');
    expect(correctRetry.body.data.reversal.id).toBe(correctRes.body.data.reversal.id);
    expect(correctRetry.body.data.replacement.id).toBe(correctRes.body.data.replacement.id);

    // Correcting an already-reversed entry with a new commandId -> 409 ALREADY_REVERSED
    const doubleCorrect = await postJson<CorrectionMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries/${expenseAId}/correct`,
      treasurerA.cookie,
      {
        ...correctPayload,
        commandId: randomUUID(),
        expectedRevision: 5,
      },
    );
    expect(doubleCorrect.res.status).toBe(409);
    expect(doubleCorrect.body.ok).toBe(false);
    if (!doubleCorrect.body.ok) expect(doubleCorrect.body.error.code).toBe('ALREADY_REVERSED');

    const transferRes = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      adminA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 5,
        kind: 'transfer',
        date: '2026-10-04',
        publicNote: 'Setor kas ke bank syariah',
        privateNote: 'Bukti setor #14',
        reason: 'Keamanan penyimpanan dana operasional',
        postings: [
          { fundId: fundOpA.id, accountId: accKasA.id, amount: -300_000 },
          { fundId: fundOpA.id, accountId: accBankA.id, amount: 300_000 },
        ],
      },
    );
    expect(transferRes.res.status).toBe(201);
    if (!transferRes.body.ok) throw new Error('transfer failed');
    expect(transferRes.body.data.revision).toBe(6);

    const golden = await fetchLedger(app, env, masjidA.id, treasurerA.cookie);
    expect(golden.res.status).toBe(200);
    if (!golden.body.ok) throw new Error('golden fetch failed');
    expect(golden.body.data.revision).toBe(6);
    expect(golden.body.data.summary.closingBalance).toBe(1_120_000);
    expect(golden.body.data.summary.openingMovements).toBe(1_000_000);
    expect(golden.body.data.summary.income).toBe(200_000);
    expect(golden.body.data.summary.expense).toBe(80_000);
    expect(golden.body.data.summary.transferIn).toBe(300_000);
    expect(golden.body.data.summary.transferOut).toBe(300_000);
    expect(golden.body.data.balances.total).toBe(1_120_000);
    expect(golden.body.data.balances.byAccount[accKasA.id]).toBe(820_000);
    expect(golden.body.data.balances.byAccount[accBankA.id]).toBe(300_000);
    expect(golden.body.data.balances.byFund[fundOpA.id]).toBe(1_120_000);
    const entryCountAfterGolden = golden.body.data.totalEntries;
    expect(entryCountAfterGolden).toBe(6);

    // 3. Repeat POST /entries with identical commandId (even with old expectedRevision 2!) -> 200, entry count unchanged
    const retryIncome = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      incomePayload,
    );
    expect(retryIncome.res.status).toBe(200);
    if (!retryIncome.body.ok) throw new Error('retryIncome failed');
    expect(retryIncome.body.data.entry.id).toBe(incomeRes.body.data.entry.id);
    expect(retryIncome.body.data.revision).toBe(3);

    // Same commandId with modified amount -> 409 DUPLICATE_COMMAND
    const conflictCmd = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      {
        ...incomePayload,
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 250_000 }],
      },
    );
    expect(conflictCmd.res.status).toBe(409);
    expect(conflictCmd.body.ok).toBe(false);
    if (!conflictCmd.body.ok) expect(conflictCmd.body.error.code).toBe('DUPLICATE_COMMAND');

    const afterRetry = await fetchLedger(app, env, masjidA.id, treasurerA.cookie);
    if (!afterRetry.body.ok) throw new Error('afterRetry failed');
    expect(afterRetry.body.data.totalEntries).toBe(entryCountAfterGolden);
    expect(afterRetry.body.data.revision).toBe(6);

    // 4. POST /entries with expectedRevision = currentRevision - 1 -> 409 STALE_REVISION with currentRevision
    const staleRes = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 5,
        kind: 'income',
        date: '2026-10-05',
        categoryId: catKotakA.id,
        publicNote: 'Basi',
        privateNote: '',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 50_000 }],
      },
    );
    expect(staleRes.res.status).toBe(409);
    expect(staleRes.body.ok).toBe(false);
    if (!staleRes.body.ok) {
      expect(staleRes.body.error.code).toBe('STALE_REVISION');
      expect(staleRes.body.error.currentRevision).toBe(6);
    }

    // 5. Transfer from is_restricted=1 fund without confirmRestrictedTransfer -> 400 RESTRICTED_FUND_CONFIRM_REQUIRED
    const restrictedBlocked = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 6,
        kind: 'transfer',
        date: '2026-10-05',
        publicNote: 'Pindah dana pembangunan',
        privateNote: '',
        reason: 'Butuh konfirmasi dana terikat',
        postings: [
          { fundId: fundPembA.id, accountId: accKasA.id, amount: -100_000 },
          { fundId: fundOpA.id, accountId: accKasA.id, amount: 100_000 },
        ],
      },
    );
    expect(restrictedBlocked.res.status).toBe(400);
    expect(restrictedBlocked.body.ok).toBe(false);
    if (!restrictedBlocked.body.ok) {
      expect(restrictedBlocked.body.error.code).toBe('RESTRICTED_FUND_CONFIRM_REQUIRED');
    }

    // With confirmRestrictedTransfer: true -> accepted (201)
    const restrictedAllowed = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 6,
        kind: 'transfer',
        date: '2026-10-05',
        publicNote: 'Pindah dana pembangunan ke bank',
        privateNote: '',
        reason: 'Persetujuan rapat DKM',
        confirmRestrictedTransfer: true,
        postings: [
          { fundId: fundPembA.id, accountId: accKasA.id, amount: -50_000 },
          { fundId: fundPembA.id, accountId: accBankA.id, amount: 50_000 },
        ],
      },
    );
    expect(restrictedAllowed.res.status).toBe(201);
    if (!restrictedAllowed.body.ok) throw new Error('restrictedAllowed failed');
    expect(restrictedAllowed.body.data.revision).toBe(7);

    // Cross-tenant query filter fundId from Masjid B rejected with 400 INVALID_REFERENCE
    const crossFilter = await fetchLedger(
      app,
      env,
      masjidA.id,
      treasurerA.cookie,
      `fundId=${fundOpB.id}`,
    );
    expect(crossFilter.res.status).toBe(400);
    if (!crossFilter.body.ok) expect(crossFilter.body.error.code).toBe('INVALID_REFERENCE');

    // Correcting an entry into a restricted-fund transfer without confirmation -> 400 RESTRICTED_FUND_CONFIRM_REQUIRED
    const restrictedCorrectBlocked = await postJson<CorrectionMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries/${transferRes.body.data.entry.id}/correct`,
      treasurerA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 7,
        reason: 'Ganti sumber ke dana terikat',
        replacement: {
          kind: 'transfer',
          date: '2026-10-04',
          publicNote: 'Pindah pembangunan',
          privateNote: '',
          reason: 'Alasan internal',
          postings: [
            { fundId: fundPembA.id, accountId: accKasA.id, amount: -50_000 },
            { fundId: fundOpA.id, accountId: accBankA.id, amount: 50_000 },
          ],
        },
      },
    );
    expect(restrictedCorrectBlocked.res.status).toBe(400);
    if (!restrictedCorrectBlocked.body.ok) {
      expect(restrictedCorrectBlocked.body.error.code).toBe('RESTRICTED_FUND_CONFIRM_REQUIRED');
    }

    // 6. Cross-tenant IDOR: POST /entries on Masjid A using fundId from Masjid B -> 400, 0 rows written
    const crossFund = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 7,
        kind: 'income',
        date: '2026-10-05',
        categoryId: catKotakA.id,
        publicNote: 'Lintas tenant',
        privateNote: '',
        postings: [{ fundId: fundOpB.id, accountId: accKasA.id, amount: 10_000 }],
      },
    );
    expect([400, 404]).toContain(crossFund.res.status);
    expect(crossFund.body.ok).toBe(false);

    // Cross-tenant opening adjust targeting Masjid B's opening via Masjid A URL -> 404, 0 rows written
    const crossAdjust = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/openings/${openingBId}/adjust`,
      adminA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 7,
        correctOpeningAmount: 999_000,
        reason: 'Coba lintas masjid',
      },
    );
    expect(crossAdjust.res.status).toBe(404);

    // Admin B gets 403 FORBIDDEN on Masjid A ledger read and write
    const crossRead = await fetchLedger(app, env, masjidA.id, adminB.cookie);
    expect(crossRead.res.status).toBe(403);
    const crossWrite = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      adminB.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 7,
        kind: 'income',
        date: '2026-10-05',
        categoryId: catKotakA.id,
        publicNote: 'Tidak berhak',
        privateNote: '',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 10_000 }],
      },
    );
    expect(crossWrite.res.status).toBe(403);

    // 7. secretary & auditor can read GET /ledger (200), but get 403 FORBIDDEN on all write endpoints
    for (const roleCookie of [secretaryA.cookie, auditorA.cookie]) {
      const canRead = await fetchLedger(app, env, masjidA.id, roleCookie);
      expect(canRead.res.status).toBe(200);

      const postBlocked = await postJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/entries`,
        roleCookie,
        {
          commandId: randomUUID(),
          expectedRevision: 7,
          kind: 'income',
          date: '2026-10-05',
          categoryId: catKotakA.id,
          publicNote: 'Dilarang',
          privateNote: '',
          postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 10_000 }],
        },
      );
      expect(postBlocked.res.status).toBe(403);
      if (!postBlocked.body.ok) expect(postBlocked.body.error.code).toBe('FORBIDDEN');

      const correctBlocked = await postJson<CorrectionMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/entries/${incomeRes.body.data.entry.id}/correct`,
        roleCookie,
        {
          commandId: randomUUID(),
          expectedRevision: 7,
          reason: 'Dilarang',
          replacement: {
            kind: 'income',
            date: '2026-10-02',
            categoryId: catKotakA.id,
            publicNote: 'X',
            privateNote: '',
            postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 10_000 }],
          },
        },
      );
      expect(correctBlocked.res.status).toBe(403);

      const adjustBlocked = await postJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjidA.id}/openings/${openingAId}/adjust`,
        roleCookie,
        {
          commandId: randomUUID(),
          expectedRevision: 7,
          correctOpeningAmount: 1_200_000,
          reason: 'Dilarang',
        },
      );
      expect(adjustBlocked.res.status).toBe(403);

      const masterBlocked = await postJson<MasterMutationData<FundDto>>(
        app,
        env,
        `/api/masjids/${masjidA.id}/masters`,
        roleCookie,
        { type: 'funds', name: 'Dana Ilegal' },
      );
      expect(masterBlocked.res.status).toBe(403);

      const patchMasterBlocked = await postJson<MasterMutationData<FundDto>>(
        app,
        env,
        `/api/masjids/${masjidA.id}/masters/funds/${fundOpA.id}`,
        roleCookie,
        { name: 'Diubah Ilegal' },
        'PATCH',
      );
      expect(patchMasterBlocked.res.status).toBe(403);
    }

    // 8. POST /openings/:openingId/adjust (+200.000) -> adjustments === 200_000, income unchanged
    const adjustCmdId = randomUUID();
    const adjustPayload = {
      commandId: adjustCmdId,
      expectedRevision: 7,
      correctOpeningAmount: 1_200_000,
      reason: 'Rekonsiliasi saldo kas awal bulan Oktober',
    };
    const adjustRes = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/openings/${openingAId}/adjust`,
      treasurerA.cookie,
      adjustPayload,
    );
    expect(adjustRes.res.status).toBe(201);
    if (!adjustRes.body.ok) throw new Error('adjust failed');
    expect(adjustRes.body.data.revision).toBe(8);
    expect(adjustRes.body.data.entry.kind).toBe('adjustment');
    expect(adjustRes.body.data.entry.postings[0]?.amount).toBe(200_000);

    // Retry adjust with identical commandId -> 200 idempotent
    const adjustRetry = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/openings/${openingAId}/adjust`,
      treasurerA.cookie,
      adjustPayload,
    );
    expect(adjustRetry.res.status).toBe(200);
    if (!adjustRetry.body.ok) throw new Error('adjustRetry failed');
    expect(adjustRetry.body.data.entry.id).toBe(adjustRes.body.data.entry.id);

    const afterAdjust = await fetchLedger(app, env, masjidA.id, adminA.cookie);
    if (!afterAdjust.body.ok) throw new Error('afterAdjust failed');
    expect(afterAdjust.body.data.revision).toBe(8);
    expect(afterAdjust.body.data.summary.adjustments).toBe(200_000);
    expect(afterAdjust.body.data.summary.income).toBe(200_000);
    expect(afterAdjust.body.data.summary.closingBalance).toBe(1_320_000);

    // Confirm loadMasjidDataset produces a 100% domain-valid Dataset
    const envelope = await loadMasjidDataset(ctx.db, masjidA.id);
    expect(envelope).not.toBeNull();
    if (envelope !== null) {
      const validated = validateDataset(envelope.dataset);
      expect(validated.ok).toBe(true);
    }
  });

  test('manages masters via domain rules, prevents archiving last active master, and preserves transfer reversal posting order', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Master',
      email: 'master@masjid.id',
      password: 'password-master-123',
    });
    const adminOther = await registerUser(
      app,
      env,
      {
        name: 'Ketua Lain',
        email: 'other@masjid.id',
        password: 'password-other-123',
      },
      '198.51.100.9',
    );
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Mujahidin',
      slug: 'al-mujahidin',
    });
    const masjidOther = await createMasjid(app, env, adminOther.cookie, {
      name: 'Masjid Lain',
      slug: 'masjid-lain',
    });

    const initial = await fetchLedger(app, env, masjid.id, admin.cookie);
    if (!initial.body.ok) throw new Error('initial failed');
    const fundOp = mustFind(initial.body.data.funds, 'Operasional');
    const fundPemb = mustFind(initial.body.data.funds, 'Pembangunan');
    const accKas = mustFind(initial.body.data.accounts, 'Kas');
    const accBank = mustFind(initial.body.data.accounts, 'Bank');
    const catKotak = mustFind(initial.body.data.categories, 'Kotak Jumat');

    const otherLedger = await fetchLedger(app, env, masjidOther.id, adminOther.cookie);
    if (!otherLedger.body.ok) throw new Error('otherLedger failed');
    const otherFund = mustFind(otherLedger.body.data.funds, 'Operasional');

    // Add fund, account, category
    const addFundCmdId = randomUUID();
    const addFund = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: addFundCmdId,
        expectedRevision: 1,
        type: 'funds',
        name: 'Dana Sosial Yatim',
        isRestricted: true,
      },
    );
    expect(addFund.res.status).toBe(201);
    if (!addFund.body.ok) throw new Error('addFund failed');
    expect(addFund.body.data.item.isRestricted).toBe(true);
    expect(addFund.body.data.revision).toBe(2);

    // Retry addFund with identical commandId -> 200 idempotent
    const addFundRetry = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: addFundCmdId,
        expectedRevision: 1,
        type: 'funds',
        name: 'Dana Sosial Yatim',
        isRestricted: true,
      },
    );
    expect(addFundRetry.res.status).toBe(200);
    if (!addFundRetry.body.ok) throw new Error('addFundRetry failed');
    expect(addFundRetry.body.data.item.id).toBe(addFund.body.data.item.id);

    // Duplicate name (case-insensitive) rejected by domain addMaster
    const dupFund = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        type: 'funds',
        name: '  dana sosial yatim  ',
      },
    );
    expect(dupFund.res.status).toBe(400);

    // Add category with icon & color
    const addCat = await postJson<MasterMutationData<CategoryDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        type: 'categories',
        name: 'Wakaf Tunai',
        kind: 'income',
        icon: 'sparkles',
        color: 'teal',
      },
    );
    expect(addCat.res.status).toBe(201);
    if (!addCat.body.ok) throw new Error('addCat failed');
    expect(addCat.body.data.item.icon).toBe('sparkles');
    expect(addCat.body.data.item.color).toBe('teal');

    // Patch fund metadata (rename + archive)
    const archiveExtra = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${addFund.body.data.item.id}`,
      admin.cookie,
      { archived: true },
      'PATCH',
    );
    expect(archiveExtra.res.status).toBe(200);
    if (!archiveExtra.body.ok) throw new Error('archiveExtra failed');
    expect(archiveExtra.body.data.item.archived).toBe(true);

    // Cannot post new entry against archived fund
    const curRev = archiveExtra.body.data.revision;
    const postArchived = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjid.id}/entries`,
      admin.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: curRev,
        kind: 'income',
        date: '2026-10-02',
        categoryId: catKotak.id,
        publicNote: 'Ke dana arsip',
        privateNote: '',
        postings: [{ fundId: addFund.body.data.item.id, accountId: accKas.id, amount: 50_000 }],
      },
    );
    expect(postArchived.res.status).toBe(400);

    // Archive Pembangunan (leaves only Operasional active), then archiving Operasional must fail
    const archivePemb = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${fundPemb.id}`,
      admin.cookie,
      { archived: true },
      'PATCH',
    );
    expect(archivePemb.res.status).toBe(200);

    const archiveLastFund = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${fundOp.id}`,
      admin.cookie,
      { archived: true },
      'PATCH',
    );
    expect(archiveLastFund.res.status).toBe(400);
    expect(archiveLastFund.body.ok).toBe(false);
    if (!archiveLastFund.body.ok) expect(archiveLastFund.body.error.code).toBe('VALIDATION_ERROR');

    // Cross-tenant master PATCH returns 404
    const crossMasterPatch = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${otherFund.id}`,
      admin.cookie,
      { name: 'Dibajak' },
      'PATCH',
    );
    expect(crossMasterPatch.res.status).toBe(404);

    // Transfer followed by transfer correction followed by another post proves posting order stays exact
    const afterMasters = await fetchLedger(app, env, masjid.id, admin.cookie);
    if (!afterMasters.body.ok) throw new Error('afterMasters failed');
    let rev = afterMasters.body.data.revision;

    const txTransfer = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjid.id}/entries`,
      admin.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: rev,
        kind: 'transfer',
        date: '2026-10-03',
        publicNote: 'Pindah ke bank',
        privateNote: '',
        reason: 'Setoran rutin',
        postings: [
          { fundId: fundOp.id, accountId: accKas.id, amount: -250_000 },
          { fundId: fundOp.id, accountId: accBank.id, amount: 250_000 },
        ],
      },
    );
    expect(txTransfer.res.status).toBe(201);
    if (!txTransfer.body.ok) throw new Error('txTransfer failed');
    rev = txTransfer.body.data.revision;

    const correctTransfer = await postJson<CorrectionMutationData>(
      app,
      env,
      `/api/masjids/${masjid.id}/entries/${txTransfer.body.data.entry.id}/correct`,
      admin.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: rev,
        reason: 'Nominal setoran sebenarnya Rp200.000',
        replacement: {
          kind: 'transfer',
          date: '2026-10-03',
          publicNote: 'Pindah ke bank',
          privateNote: '',
          reason: 'Setoran rutin terkoreksi',
          postings: [
            { fundId: fundOp.id, accountId: accKas.id, amount: -200_000 },
            { fundId: fundOp.id, accountId: accBank.id, amount: 200_000 },
          ],
        },
      },
    );
    expect(correctTransfer.res.status).toBe(201);
    if (!correctTransfer.body.ok) throw new Error('correctTransfer failed');
    rev = correctTransfer.body.data.revision;

    // Subsequent post re-validates the entire dataset including the reversed transfer's posting order
    const followUp = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjid.id}/entries`,
      admin.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: rev,
        kind: 'income',
        date: '2026-10-04',
        categoryId: catKotak.id,
        publicNote: 'Infak Ahad',
        privateNote: '',
        postings: [{ fundId: fundOp.id, accountId: accKas.id, amount: 100_000 }],
      },
    );
    expect(followUp.res.status).toBe(201);
  });

  test('enforces atomic CAS with zero partial writes under concurrent POST /entries races', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Race',
      email: 'race-admin@masjid.id',
      password: 'password-race-admin',
    });
    const treasurer = await registerUser(
      app,
      env,
      {
        name: 'Bendahara Race',
        email: 'race-treasurer@masjid.id',
        password: 'password-race-treasurer',
      },
      '198.51.100.12',
    );
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Konkurensi',
      slug: 'masjid-konkurensi',
    });
    await inviteAndJoin(app, env, admin.cookie, masjid.id, treasurer.cookie, 'treasurer');

    const init = await fetchLedger(app, env, masjid.id, admin.cookie);
    if (!init.body.ok) throw new Error('init failed');
    const fundOp = mustFind(init.body.data.funds, 'Operasional');
    const accKas = mustFind(init.body.data.accounts, 'Kas');
    const catKotak = mustFind(init.body.data.categories, 'Kotak Jumat');

    // Race 1: Two distinct commands with identical expectedRevision = 1
    const [r1, r2] = await Promise.all([
      postJson<EntryMutationData>(app, env, `/api/masjids/${masjid.id}/entries`, admin.cookie, {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'income',
        date: '2026-10-02',
        categoryId: catKotak.id,
        publicNote: 'Input Ketua',
        privateNote: '',
        postings: [{ fundId: fundOp.id, accountId: accKas.id, amount: 100_000 }],
      }),
      postJson<EntryMutationData>(app, env, `/api/masjids/${masjid.id}/entries`, treasurer.cookie, {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'income',
        date: '2026-10-02',
        categoryId: catKotak.id,
        publicNote: 'Input Bendahara',
        privateNote: '',
        postings: [{ fundId: fundOp.id, accountId: accKas.id, amount: 250_000 }],
      }),
    ]);

    const statuses = [r1.res.status, r2.res.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const loser = r1.res.status === 409 ? r1 : r2;
    expect(loser.body.ok).toBe(false);
    if (!loser.body.ok) {
      expect(loser.body.error.code).toBe('STALE_REVISION');
      expect(loser.body.error.currentRevision).toBe(2);
    }

    // Verify D1 has strictly 1 entry, 1 posting, and ledger_revision = 2
    const entryCount = await ctx.db
      .prepare('SELECT COUNT(*) AS count FROM entries WHERE masjid_id = ?')
      .bind(masjid.id)
      .first<{ count: number }>();
    const postingCount = await ctx.db
      .prepare('SELECT COUNT(*) AS count FROM postings WHERE masjid_id = ?')
      .bind(masjid.id)
      .first<{ count: number }>();
    const masjidRev = await ctx.db
      .prepare('SELECT ledger_revision FROM masjids WHERE id = ?')
      .bind(masjid.id)
      .first<{ ledger_revision: number }>();
    expect(entryCount?.count).toBe(1);
    expect(postingCount?.count).toBe(1);
    expect(masjidRev?.ledger_revision).toBe(2);

    // Race 2: Concurrent duplicate retry with identical commandId and expectedRevision = 2
    const sharedCmdId = randomUUID();
    const sharedPayload = {
      commandId: sharedCmdId,
      expectedRevision: 2,
      kind: 'income' as const,
      date: '2026-10-03',
      categoryId: catKotak.id,
      publicNote: 'Double tap simpan',
      privateNote: '',
      postings: [{ fundId: fundOp.id, accountId: accKas.id, amount: 75_000 }],
    };
    const [dup1, dup2] = await Promise.all([
      postJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjid.id}/entries`,
        treasurer.cookie,
        sharedPayload,
      ),
      postJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjid.id}/entries`,
        treasurer.cookie,
        sharedPayload,
      ),
    ]);
    const dupStatuses = [dup1.res.status, dup2.res.status].sort((a, b) => a - b);
    expect(dupStatuses).toEqual([200, 201]);
    if (dup1.body.ok && dup2.body.ok) {
      expect(dup1.body.data.entry.id).toBe(dup2.body.data.entry.id);
    }

    const finalEntries = await ctx.db
      .prepare('SELECT COUNT(*) AS count FROM entries WHERE masjid_id = ?')
      .bind(masjid.id)
      .first<{ count: number }>();
    expect(finalEntries?.count).toBe(2);
  });

  test('supports GET /ledger filtering (q, fundId, accountId, categoryId, kind, from, to) and pagination (limit, offset, hasMore)', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Filter',
      email: 'filter@masjid.id',
      password: 'password-filter-123',
    });
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Filter',
      slug: 'masjid-filter',
      startDate: '2026-10-01',
    });

    const init = await fetchLedger(app, env, masjid.id, admin.cookie);
    if (!init.body.ok) throw new Error('init failed');
    const fundOp = mustFind(init.body.data.funds, 'Operasional');
    const fundPemb = mustFind(init.body.data.funds, 'Pembangunan');
    const accKas = mustFind(init.body.data.accounts, 'Kas');
    const accBank = mustFind(init.body.data.accounts, 'Bank');
    const catKotak = mustFind(init.body.data.categories, 'Kotak Jumat');
    const catDonasi = mustFind(init.body.data.categories, 'Infak & Donasi');
    const catListrik = mustFind(init.body.data.categories, 'Listrik & Air');

    const seeds = [
      {
        kind: 'income' as const,
        date: '2026-10-02',
        categoryId: catKotak.id,
        publicNote: 'Kotak Jumat awal',
        privateNote: 'Catatan rahasia alpha',
        donorName: '',
        postings: [{ fundId: fundOp.id, accountId: accKas.id, amount: 150_000 }],
      },
      {
        kind: 'income' as const,
        date: '2026-10-05',
        categoryId: catDonasi.id,
        publicNote: 'Donasi renovasi atap',
        privateNote: '',
        donorName: 'Bapak Ahmad',
        postings: [{ fundId: fundPemb.id, accountId: accBank.id, amount: 500_000 }],
      },
      {
        kind: 'expense' as const,
        date: '2026-10-08',
        categoryId: catListrik.id,
        publicNote: 'Bayar air PDAM',
        privateNote: '',
        donorName: '',
        postings: [{ fundId: fundOp.id, accountId: accKas.id, amount: -90_000 }],
      },
    ];

    let rev = 1;
    for (const seed of seeds) {
      const created = await postJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjid.id}/entries`,
        admin.cookie,
        {
          commandId: randomUUID(),
          expectedRevision: rev,
          ...seed,
        },
      );
      expect(created.res.status).toBe(201);
      if (!created.body.ok) throw new Error('seed failed');
      rev = created.body.data.revision;
    }

    // Search q by donorName
    const byDonor = await fetchLedger(app, env, masjid.id, admin.cookie, 'q=ahmad');
    expect(byDonor.res.status).toBe(200);
    if (!byDonor.body.ok) throw new Error('byDonor failed');
    expect(byDonor.body.data.totalEntries).toBe(1);
    expect(byDonor.body.data.entries[0]?.donorName).toBe('Bapak Ahmad');

    // Search q by privateNote
    const byPrivate = await fetchLedger(app, env, masjid.id, admin.cookie, 'q=alpha');
    expect(byPrivate.res.status).toBe(200);
    if (!byPrivate.body.ok) throw new Error('byPrivate failed');
    expect(byPrivate.body.data.totalEntries).toBe(1);

    // Search q by fund name
    const byFundName = await fetchLedger(app, env, masjid.id, admin.cookie, 'q=pembangunan');
    expect(byFundName.res.status).toBe(200);
    if (!byFundName.body.ok) throw new Error('byFundName failed');
    expect(byFundName.body.data.totalEntries).toBe(1);

    // Filter by kind, fundId, accountId, categoryId, date range
    const byKind = await fetchLedger(app, env, masjid.id, admin.cookie, 'kind=expense');
    if (!byKind.body.ok) throw new Error('byKind failed');
    expect(byKind.body.data.totalEntries).toBe(1);

    const byDateRange = await fetchLedger(
      app,
      env,
      masjid.id,
      admin.cookie,
      'from=2026-10-03&to=2026-10-07',
    );
    if (!byDateRange.body.ok) throw new Error('byDateRange failed');
    expect(byDateRange.body.data.totalEntries).toBe(1);
    expect(byDateRange.body.data.entries[0]?.date).toBe('2026-10-05');

    // Pagination: limit=2&offset=0 -> 2 items, totalEntries=3, hasMore=true; offset=2 -> 1 item, hasMore=false
    const page1 = await fetchLedger(app, env, masjid.id, admin.cookie, 'limit=2&offset=0');
    if (!page1.body.ok) throw new Error('page1 failed');
    expect(page1.body.data.entries).toHaveLength(2);
    expect(page1.body.data.totalEntries).toBe(3);
    expect(page1.body.data.hasMore).toBe(true);
    expect(page1.body.data.entries[0]?.date).toBe('2026-10-08');

    const page2 = await fetchLedger(app, env, masjid.id, admin.cookie, 'limit=2&offset=2');
    if (!page2.body.ok) throw new Error('page2 failed');
    expect(page2.body.data.entries).toHaveLength(1);
    expect(page2.body.data.totalEntries).toBe(3);
    expect(page2.body.data.hasMore).toBe(false);
    expect(page2.body.data.entries[0]?.date).toBe('2026-10-02');

    // Query with `to` earlier than masjid startDate succeeds cleanly with 0 entries
    const beforeStart = await fetchLedger(app, env, masjid.id, admin.cookie, 'to=2026-09-15');
    expect(beforeStart.res.status).toBe(200);
    if (!beforeStart.body.ok) throw new Error('beforeStart failed');
    expect(beforeStart.body.data.totalEntries).toBe(0);
    expect(beforeStart.body.data.summary.closingBalance).toBe(0);
  });
});
