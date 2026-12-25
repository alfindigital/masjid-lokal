import { moneyClient } from './support/money-client';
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

interface MasjidRowCounts {
  entries: number;
  postings: number;
  funds: number;
  accounts: number;
  categories: number;
  auditEvents: number;
  ledgerRevision: number;
}

async function countMasjidRows(db: D1Database, masjidId: string): Promise<MasjidRowCounts> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM entries WHERE masjid_id = ?) AS entries,
         (SELECT COUNT(*) FROM postings WHERE masjid_id = ?) AS postings,
         (SELECT COUNT(*) FROM funds WHERE masjid_id = ?) AS funds,
         (SELECT COUNT(*) FROM accounts WHERE masjid_id = ?) AS accounts,
         (SELECT COUNT(*) FROM categories WHERE masjid_id = ?) AS categories,
         (SELECT COUNT(*) FROM audit_events WHERE masjid_id = ?) AS audit_events,
         (SELECT ledger_revision FROM masjids WHERE id = ?) AS ledger_revision`,
    )
    .bind(masjidId, masjidId, masjidId, masjidId, masjidId, masjidId, masjidId)
    .first<{
      entries: number;
      postings: number;
      funds: number;
      accounts: number;
      categories: number;
      audit_events: number;
      ledger_revision: number | null;
    }>();
  return {
    entries: row?.entries ?? -1,
    postings: row?.postings ?? -1,
    funds: row?.funds ?? -1,
    accounts: row?.accounts ?? -1,
    categories: row?.categories ?? -1,
    auditEvents: row?.audit_events ?? -1,
    ledgerRevision: row?.ledger_revision ?? -1,
  };
}

describe('Worker Ledger API (FR-03, FR-04, Review Focus #1 & #4)', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test.each(['IDR', 'USD'] as const)(
    '%s enforces Golden Fixture, commandId idempotency, 409 STALE_REVISION, restricted fund confirm, opening adjust, and cross-tenant RBAC',
    async (currency) => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = moneyClient(currency);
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
    const catKotakB = mustFind(initB.body.data.categories, 'Kotak Jumat');
    const catListrikB = mustFind(initB.body.data.categories, 'Listrik & Air');

    // Seed an opening and an expense on Masjid B for cross-tenant IDOR tests later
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

    const expenseBRes = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidB.id}/entries`,
      adminB.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 2,
        kind: 'expense',
        date: '2026-10-02',
        categoryId: catListrikB.id,
        publicNote: 'Beban masjid B',
        privateNote: '',
        postings: [{ fundId: fundOpB.id, accountId: accKasB.id, amount: -50_000 }],
      },
    );
    expect(expenseBRes.res.status).toBe(201);
    if (!expenseBRes.body.ok) throw new Error('expenseB failed');
    const expenseBId = expenseBRes.body.data.entry.id;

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

    // 6. Cross-tenant IDOR: POST /entries on Masjid A using fundId/accountId/categoryId from Masjid B -> 400, 0 rows written
    const countsBeforeCross = await countMasjidRows(ctx.db, masjidA.id);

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
        publicNote: 'Lintas tenant fund',
        privateNote: '',
        postings: [{ fundId: fundOpB.id, accountId: accKasA.id, amount: 10_000 }],
      },
    );
    expect([400, 404]).toContain(crossFund.res.status);
    expect(crossFund.body.ok).toBe(false);
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBeforeCross);

    const crossAccount = await postJson<EntryMutationData>(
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
        publicNote: 'Lintas tenant account',
        privateNote: '',
        postings: [{ fundId: fundOpA.id, accountId: accKasB.id, amount: 10_000 }],
      },
    );
    expect(crossAccount.res.status).toBe(400);
    expect(crossAccount.body.ok).toBe(false);
    if (!crossAccount.body.ok) expect(crossAccount.body.error.code).toBe('INVALID_REFERENCE');
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBeforeCross);

    const crossCategory = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 7,
        kind: 'income',
        date: '2026-10-05',
        categoryId: catKotakB.id,
        publicNote: 'Lintas tenant category',
        privateNote: '',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 10_000 }],
      },
    );
    expect(crossCategory.res.status).toBe(400);
    expect(crossCategory.body.ok).toBe(false);
    if (!crossCategory.body.ok) expect(crossCategory.body.error.code).toBe('INVALID_REFERENCE');
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBeforeCross);

    // Cross-tenant :entryId on POST /entries/:entryId/correct -> 404 NOT_FOUND, 0 rows written
    const crossCorrect = await postJson<CorrectionMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries/${expenseBId}/correct`,
      adminA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 7,
        reason: 'Coba koreksi transaksi masjid lain',
        replacement: {
          kind: 'expense',
          date: '2026-10-02',
          categoryId: catListrikA.id,
          publicNote: 'X',
          privateNote: '',
          postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: -25_000 }],
        },
      },
    );
    expect(crossCorrect.res.status).toBe(404);
    expect(crossCorrect.body.ok).toBe(false);
    if (!crossCorrect.body.ok) expect(crossCorrect.body.error.code).toBe('NOT_FOUND');
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBeforeCross);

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
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBeforeCross);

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
        {
          commandId: randomUUID(),
          expectedRevision: 7,
          type: 'funds',
          name: 'Dana Ilegal',
        },
      );
      expect(masterBlocked.res.status).toBe(403);

      const patchMasterBlocked = await postJson<MasterMutationData<FundDto>>(
        app,
        env,
        `/api/masjids/${masjidA.id}/masters/funds/${fundOpA.id}`,
        roleCookie,
        {
          commandId: randomUUID(),
          expectedRevision: 7,
          name: 'Diubah Ilegal',
        },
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
  },
    15_000,
  );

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
        commandId: randomUUID(),
        expectedRevision: 2,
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
        commandId: randomUUID(),
        expectedRevision: 2,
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
    expect(addCat.body.data.revision).toBe(3);

    // Patch fund metadata (archive)
    const archiveExtra = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${addFund.body.data.item.id}`,
      admin.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 3,
        archived: true,
      },
      'PATCH',
    );
    expect(archiveExtra.res.status).toBe(200);
    if (!archiveExtra.body.ok) throw new Error('archiveExtra failed');
    expect(archiveExtra.body.data.item.archived).toBe(true);
    expect(archiveExtra.body.data.revision).toBe(4);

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
      {
        commandId: randomUUID(),
        expectedRevision: curRev,
        archived: true,
      },
      'PATCH',
    );
    expect(archivePemb.res.status).toBe(200);
    if (!archivePemb.body.ok) throw new Error('archivePemb failed');

    const archiveLastFund = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${fundOp.id}`,
      admin.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: archivePemb.body.data.revision,
        archived: true,
      },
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
      {
        commandId: randomUUID(),
        expectedRevision: archivePemb.body.data.revision,
        name: 'Dibajak',
      },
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
  }, 15_000);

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
  }, 15_000);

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

    const byFundId = await fetchLedger(app, env, masjid.id, admin.cookie, `fundId=${fundPemb.id}`);
    expect(byFundId.res.status).toBe(200);
    if (!byFundId.body.ok) throw new Error('byFundId failed');
    expect(byFundId.body.data.totalEntries).toBe(1);
    expect(byFundId.body.data.entries[0]?.publicNote).toBe('Donasi renovasi atap');
    expect(byFundId.body.data.summary.income).toBe(500_000);

    const byAccountId = await fetchLedger(app, env, masjid.id, admin.cookie, `accountId=${accKas.id}`);
    expect(byAccountId.res.status).toBe(200);
    if (!byAccountId.body.ok) throw new Error('byAccountId failed');
    expect(byAccountId.body.data.totalEntries).toBe(2);
    expect(byAccountId.body.data.summary.closingBalance).toBe(60_000);

    const byCategoryId = await fetchLedger(
      app,
      env,
      masjid.id,
      admin.cookie,
      `categoryId=${catListrik.id}`,
    );
    expect(byCategoryId.res.status).toBe(200);
    if (!byCategoryId.body.ok) throw new Error('byCategoryId failed');
    expect(byCategoryId.body.data.totalEntries).toBe(1);
    expect(byCategoryId.body.data.entries[0]?.publicNote).toBe('Bayar air PDAM');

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
  }, 15_000);

  test('returns 409 CONFLICT (not STALE_REVISION) with 0 rows written on cross-masjid duplicate id', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const adminA = await registerUser(app, env, {
      name: 'Admin Konflik A',
      email: 'konflik-a@masjid.id',
      password: 'password-konflik-a',
    });
    const adminB = await registerUser(
      app,
      env,
      {
        name: 'Admin Konflik B',
        email: 'konflik-b@masjid.id',
        password: 'password-konflik-b',
      },
      '198.51.100.21',
    );
    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Konflik A',
      slug: 'konflik-a',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid Konflik B',
      slug: 'konflik-b',
    });

    const initA = await fetchLedger(app, env, masjidA.id, adminA.cookie);
    const initB = await fetchLedger(app, env, masjidB.id, adminB.cookie);
    if (!initA.body.ok || !initB.body.ok) throw new Error('init failed');

    const fundOpA = mustFind(initA.body.data.funds, 'Operasional');
    const accKasA = mustFind(initA.body.data.accounts, 'Kas');
    const catKotakA = mustFind(initA.body.data.categories, 'Kotak Jumat');
    const fundOpB = mustFind(initB.body.data.funds, 'Operasional');
    const accKasB = mustFind(initB.body.data.accounts, 'Kas');
    const catKotakB = mustFind(initB.body.data.categories, 'Kotak Jumat');

    // Seed an opening + income entry in Masjid A and an entry in Masjid B
    const openA = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      adminA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'opening',
        fundId: fundOpA.id,
        accountId: accKasA.id,
        amount: 100_000,
      },
    );
    expect(openA.res.status).toBe(201);
    if (!openA.body.ok) throw new Error('openA failed');

    const incomeA = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      adminA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 2,
        kind: 'income',
        date: '2026-10-02',
        categoryId: catKotakA.id,
        publicNote: 'Infak A',
        privateNote: '',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 50_000 }],
      },
    );
    expect(incomeA.res.status).toBe(201);
    if (!incomeA.body.ok) throw new Error('incomeA failed');

    const entryB = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidB.id}/entries`,
      adminB.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'income',
        date: '2026-10-02',
        categoryId: catKotakB.id,
        publicNote: 'Infak B',
        privateNote: '',
        postings: [{ fundId: fundOpB.id, accountId: accKasB.id, amount: 75_000 }],
      },
    );
    expect(entryB.res.status).toBe(201);
    if (!entryB.body.ok) throw new Error('entryB failed');
    const duplicateEntryId = entryB.body.data.entry.id;

    const countsBefore = await countMasjidRows(ctx.db, masjidA.id);

    // 1. POST /entries with id colliding with Masjid B's entry id -> 409 CONFLICT
    const dupEntryPost = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      adminA.cookie,
      {
        id: duplicateEntryId,
        commandId: randomUUID(),
        expectedRevision: 3,
        kind: 'income',
        date: '2026-10-03',
        categoryId: catKotakA.id,
        publicNote: 'Tabrak ID entri',
        privateNote: '',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 25_000 }],
      },
    );
    expect(dupEntryPost.res.status).toBe(409);
    expect(dupEntryPost.body.ok).toBe(false);
    if (!dupEntryPost.body.ok) {
      expect(dupEntryPost.body.error.code).toBe('CONFLICT');
      expect(dupEntryPost.body.error.currentRevision).toBeUndefined();
      expect(dupEntryPost.body.error.message).not.toContain('\u2014');
    }
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBefore);

    // 2. POST /entries/:entryId/correct with replacement.id or reversalId colliding with Masjid B's entry -> 409 CONFLICT
    const dupCorrect = await postJson<CorrectionMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries/${incomeA.body.data.entry.id}/correct`,
      adminA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 3,
        reason: 'Koreksi dengan ID bentrok',
        replacement: {
          id: duplicateEntryId,
          kind: 'income',
          date: '2026-10-02',
          categoryId: catKotakA.id,
          publicNote: 'Infak A baru',
          privateNote: '',
          postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 60_000 }],
        },
      },
    );
    expect(dupCorrect.res.status).toBe(409);
    expect(dupCorrect.body.ok).toBe(false);
    if (!dupCorrect.body.ok) expect(dupCorrect.body.error.code).toBe('CONFLICT');
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBefore);

    const dupReversalCorrect = await postJson<CorrectionMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries/${incomeA.body.data.entry.id}/correct`,
      adminA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 3,
        reversalId: duplicateEntryId,
        reason: 'Koreksi dengan reversalId bentrok',
        replacement: {
          kind: 'income',
          date: '2026-10-02',
          categoryId: catKotakA.id,
          publicNote: 'Infak A baru',
          privateNote: '',
          postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 60_000 }],
        },
      },
    );
    expect(dupReversalCorrect.res.status).toBe(409);
    expect(dupReversalCorrect.body.ok).toBe(false);
    if (!dupReversalCorrect.body.ok) expect(dupReversalCorrect.body.error.code).toBe('CONFLICT');
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBefore);

    // 3. POST /openings/:openingId/adjust with id colliding with Masjid B's entry -> 409 CONFLICT
    const dupAdjust = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/openings/${openA.body.data.entry.id}/adjust`,
      adminA.cookie,
      {
        id: duplicateEntryId,
        commandId: randomUUID(),
        expectedRevision: 3,
        correctOpeningAmount: 120_000,
        reason: 'Penyesuaian dengan ID bentrok',
      },
    );
    expect(dupAdjust.res.status).toBe(409);
    expect(dupAdjust.body.ok).toBe(false);
    if (!dupAdjust.body.ok) expect(dupAdjust.body.error.code).toBe('CONFLICT');
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBefore);

    // 4. POST /masters with id colliding with Masjid B's fund -> 409 CONFLICT
    const dupMaster = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjidA.id}/masters`,
      adminA.cookie,
      {
        id: fundOpB.id,
        commandId: randomUUID(),
        expectedRevision: 3,
        type: 'funds',
        name: 'Dana Bentrok Lintas Masjid',
      },
    );
    expect(dupMaster.res.status).toBe(409);
    expect(dupMaster.body.ok).toBe(false);
    if (!dupMaster.body.ok) expect(dupMaster.body.error.code).toBe('CONFLICT');
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBefore);
  }, 15_000);

  test('requires commandId/expectedRevision on /masters, rejects stale revisions, and verifies payload-fingerprint idempotency', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Master Strict',
      email: 'master-strict@masjid.id',
      password: 'password-master-strict',
    });
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Master Strict',
      slug: 'master-strict',
    });

    const init = await fetchLedger(app, env, masjid.id, admin.cookie);
    if (!init.body.ok) throw new Error('init failed');
    const fundOp = mustFind(init.body.data.funds, 'Operasional');

    const countsAtRev1 = await countMasjidRows(ctx.db, masjid.id);

    // Missing commandId / expectedRevision on POST /masters -> 400 VALIDATION_ERROR
    const addMissingCmd = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      { expectedRevision: 1, type: 'funds', name: 'Tanpa Cmd' },
    );
    expect(addMissingCmd.res.status).toBe(400);
    if (!addMissingCmd.body.ok) {
      expect(addMissingCmd.body.error.code).toBe('VALIDATION_ERROR');
      expect(addMissingCmd.body.error.fieldErrors?.commandId).toBeDefined();
    }

    const addMissingRev = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      { commandId: randomUUID(), type: 'funds', name: 'Tanpa Rev' },
    );
    expect(addMissingRev.res.status).toBe(400);
    if (!addMissingRev.body.ok) {
      expect(addMissingRev.body.error.code).toBe('VALIDATION_ERROR');
      expect(addMissingRev.body.error.fieldErrors?.expectedRevision).toBeDefined();
    }

    const addInvalidRev = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      { commandId: randomUUID(), expectedRevision: -1, type: 'funds', name: 'Rev Negatif' },
    );
    expect(addInvalidRev.res.status).toBe(400);
    if (!addInvalidRev.body.ok) expect(addInvalidRev.body.error.code).toBe('VALIDATION_ERROR');

    // Stale expectedRevision on POST /masters -> 409 STALE_REVISION
    const addStale = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      { commandId: randomUUID(), expectedRevision: 0, type: 'funds', name: 'Rev Basi' },
    );
    expect(addStale.res.status).toBe(409);
    if (!addStale.body.ok) {
      expect(addStale.body.error.code).toBe('STALE_REVISION');
      expect(addStale.body.error.currentRevision).toBe(1);
    }

    // Missing commandId / expectedRevision & stale expectedRevision on PATCH /masters -> 400 / 409
    const patchMissingCmd = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${fundOp.id}`,
      admin.cookie,
      { expectedRevision: 1, name: 'Ubah Tanpa Cmd' },
      'PATCH',
    );
    expect(patchMissingCmd.res.status).toBe(400);
    if (!patchMissingCmd.body.ok) {
      expect(patchMissingCmd.body.error.code).toBe('VALIDATION_ERROR');
      expect(patchMissingCmd.body.error.fieldErrors?.commandId).toBeDefined();
    }

    const patchMissingRev = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${fundOp.id}`,
      admin.cookie,
      { commandId: randomUUID(), name: 'Ubah Tanpa Rev' },
      'PATCH',
    );
    expect(patchMissingRev.res.status).toBe(400);
    if (!patchMissingRev.body.ok) {
      expect(patchMissingRev.body.error.code).toBe('VALIDATION_ERROR');
      expect(patchMissingRev.body.error.fieldErrors?.expectedRevision).toBeDefined();
    }

    const patchStale = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${fundOp.id}`,
      admin.cookie,
      { commandId: randomUUID(), expectedRevision: 0, name: 'Ubah Rev Basi' },
      'PATCH',
    );
    expect(patchStale.res.status).toBe(409);
    if (!patchStale.body.ok) {
      expect(patchStale.body.error.code).toBe('STALE_REVISION');
      expect(patchStale.body.error.currentRevision).toBe(1);
    }
    expect(await countMasjidRows(ctx.db, masjid.id)).toEqual(countsAtRev1);

    // Master add idempotency regression: C1 creates "Dana A" (sortOrder 10), C2 renames to "Dana B" (sortOrder 20)
    const c1Cmd = randomUUID();
    const c1Create = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: c1Cmd,
        expectedRevision: 1,
        type: 'funds',
        name: 'Dana A',
        isRestricted: false,
        sortOrder: 10,
      },
    );
    expect(c1Create.res.status).toBe(201);
    if (!c1Create.body.ok) throw new Error('c1Create failed');
    const targetFundId = c1Create.body.data.item.id;

    const c2Cmd = randomUUID();
    const c2Rename = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${targetFundId}`,
      admin.cookie,
      {
        commandId: c2Cmd,
        expectedRevision: 2,
        name: 'Dana B',
        isRestricted: true,
        sortOrder: 20,
      },
      'PATCH',
    );
    expect(c2Rename.res.status).toBe(200);
    if (!c2Rename.body.ok) throw new Error('c2Rename failed');
    expect(c2Rename.body.data.revision).toBe(3);

    // Retrying C1 with original "Dana A" & sortOrder 10 -> 200 idempotent!
    const c1RetryOriginal = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: c1Cmd,
        expectedRevision: 1,
        type: 'funds',
        name: 'Dana A',
        isRestricted: false,
        sortOrder: 10,
      },
    );
    expect(c1RetryOriginal.res.status).toBe(200);
    if (!c1RetryOriginal.body.ok) throw new Error('c1RetryOriginal failed');
    expect(c1RetryOriginal.body.data.revision).toBe(2);

    // Reusing C1 with current mutable name "Dana B" -> 409 DUPLICATE_COMMAND!
    const c1ReusedWithB = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: c1Cmd,
        expectedRevision: 1,
        type: 'funds',
        name: 'Dana B',
        isRestricted: false,
        sortOrder: 10,
      },
    );
    expect(c1ReusedWithB.res.status).toBe(409);
    if (!c1ReusedWithB.body.ok) expect(c1ReusedWithB.body.error.code).toBe('DUPLICATE_COMMAND');

    // Reusing C1 with "Dana A" but altered sortOrder -> 409 DUPLICATE_COMMAND!
    const c1ReusedSort = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: c1Cmd,
        expectedRevision: 1,
        type: 'funds',
        name: 'Dana A',
        isRestricted: false,
        sortOrder: 99,
      },
    );
    expect(c1ReusedSort.res.status).toBe(409);
    if (!c1ReusedSort.body.ok) expect(c1ReusedSort.body.error.code).toBe('DUPLICATE_COMMAND');

    // Master patch idempotency regression: C3 renames to "Dana C", C4 renames to "Dana D"
    const c3Cmd = randomUUID();
    const c3Patch = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${targetFundId}`,
      admin.cookie,
      {
        commandId: c3Cmd,
        expectedRevision: 3,
        name: 'Dana C',
      },
      'PATCH',
    );
    expect(c3Patch.res.status).toBe(200);

    const c4Patch = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${targetFundId}`,
      admin.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 4,
        name: 'Dana D',
      },
      'PATCH',
    );
    expect(c4Patch.res.status).toBe(200);

    // Retrying C3 with "Dana C" returns 200; reusing C3 with "Dana D" returns 409 DUPLICATE_COMMAND
    const c3RetryOriginal = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${targetFundId}`,
      admin.cookie,
      {
        commandId: c3Cmd,
        expectedRevision: 3,
        name: 'Dana C',
      },
      'PATCH',
    );
    expect(c3RetryOriginal.res.status).toBe(200);
    if (!c3RetryOriginal.body.ok) throw new Error('c3RetryOriginal failed');
    expect(c3RetryOriginal.body.data.revision).toBe(4);

    const c3ReusedWithD = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${targetFundId}`,
      admin.cookie,
      {
        commandId: c3Cmd,
        expectedRevision: 3,
        name: 'Dana D',
      },
      'PATCH',
    );
    expect(c3ReusedWithD.res.status).toBe(409);
    if (!c3ReusedWithD.body.ok) expect(c3ReusedWithD.body.error.code).toBe('DUPLICATE_COMMAND');

    // Archive then unarchive, then retry archive command -> 200
    const c5ArchiveCmd = randomUUID();
    const c5Archive = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${targetFundId}`,
      admin.cookie,
      { commandId: c5ArchiveCmd, expectedRevision: 5, archived: true },
      'PATCH',
    );
    expect(c5Archive.res.status).toBe(200);

    const c6Unarchive = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${targetFundId}`,
      admin.cookie,
      { commandId: randomUUID(), expectedRevision: 6, archived: false },
      'PATCH',
    );
    expect(c6Unarchive.res.status).toBe(200);

    const c5Retry = await postJson<MasterMutationData<FundDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/funds/${targetFundId}`,
      admin.cookie,
      { commandId: c5ArchiveCmd, expectedRevision: 5, archived: true },
      'PATCH',
    );
    expect(c5Retry.res.status).toBe(200);

    // Omitted sortOrder on POST /masters categories + PATCH icon/color fingerprint check
    const catCmd = randomUUID();
    const createCat = await postJson<MasterMutationData<CategoryDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: catCmd,
        expectedRevision: 7,
        type: 'categories',
        name: 'Zakat Fitrah',
        kind: 'income',
        icon: 'gift',
        color: 'emerald',
      },
    );
    expect(createCat.res.status).toBe(201);
    if (!createCat.body.ok) throw new Error('createCat failed');

    const patchCatCmd = randomUUID();
    const patchCat = await postJson<MasterMutationData<CategoryDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/categories/${createCat.body.data.item.id}`,
      admin.cookie,
      {
        commandId: patchCatCmd,
        expectedRevision: 8,
        icon: 'heart',
        color: 'amber',
      },
      'PATCH',
    );
    expect(patchCat.res.status).toBe(200);

    // Retry createCat without sortOrder (now that another category/revision exists) -> 200; adding sortOrder -> 409
    const createCatRetry = await postJson<MasterMutationData<CategoryDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: catCmd,
        expectedRevision: 7,
        type: 'categories',
        name: 'Zakat Fitrah',
        kind: 'income',
        icon: 'gift',
        color: 'emerald',
      },
    );
    expect(createCatRetry.res.status).toBe(200);

    const createCatDiffSort = await postJson<MasterMutationData<CategoryDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters`,
      admin.cookie,
      {
        commandId: catCmd,
        expectedRevision: 7,
        type: 'categories',
        name: 'Zakat Fitrah',
        kind: 'income',
        icon: 'gift',
        color: 'emerald',
        sortOrder: 99,
      },
    );
    expect(createCatDiffSort.res.status).toBe(409);
    if (!createCatDiffSort.body.ok) expect(createCatDiffSort.body.error.code).toBe('DUPLICATE_COMMAND');

    const patchCatDiffColor = await postJson<MasterMutationData<CategoryDto>>(
      app,
      env,
      `/api/masjids/${masjid.id}/masters/categories/${createCat.body.data.item.id}`,
      admin.cookie,
      {
        commandId: patchCatCmd,
        expectedRevision: 8,
        icon: 'heart',
        color: 'teal',
      },
      'PATCH',
    );
    expect(patchCatDiffColor.res.status).toBe(409);
    if (!patchCatDiffColor.body.ok) expect(patchCatDiffColor.body.error.code).toBe('DUPLICATE_COMMAND');

    // Ensure loadMasjidDataset + validateDataset still accepts all stored audit_events reasons
    const envelope = await loadMasjidDataset(ctx.db, masjid.id);
    expect(envelope).not.toBeNull();
    if (envelope !== null) {
      for (const audit of envelope.auditEvents) {
        expect(audit.reason.length).toBeLessThanOrEqual(280);
      }
      expect(validateDataset(envelope.dataset).ok).toBe(true);
    }
  }, 15_000);

  test('enforces per-masjid RBAC when a user is admin in Masjid A/C and auditor/secretary in Masjid B', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const adminA = await registerUser(app, env, {
      name: 'Ketua A Dual',
      email: 'dual-a@masjid.id',
      password: 'password-dual-a',
    });
    const adminB = await registerUser(
      app,
      env,
      {
        name: 'Ketua B Dual',
        email: 'dual-b@masjid.id',
        password: 'password-dual-b',
      },
      '198.51.100.31',
    );
    const adminC = await registerUser(
      app,
      env,
      {
        name: 'Ketua C Dual',
        email: 'dual-c@masjid.id',
        password: 'password-dual-c',
      },
      '198.51.100.32',
    );

    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Dual A',
      slug: 'dual-a',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid Dual B',
      slug: 'dual-b',
    });
    await createMasjid(app, env, adminC.cookie, {
      name: 'Masjid Dual C',
      slug: 'dual-c',
    });

    // adminA (admin of Masjid A) joins Masjid B as auditor; adminC (admin of Masjid C) joins Masjid B as secretary
    await inviteAndJoin(app, env, adminB.cookie, masjidB.id, adminA.cookie, 'auditor');
    await inviteAndJoin(app, env, adminB.cookie, masjidB.id, adminC.cookie, 'secretary');

    const initB = await fetchLedger(app, env, masjidB.id, adminB.cookie);
    if (!initB.body.ok) throw new Error('initB failed');
    const fundOpB = mustFind(initB.body.data.funds, 'Operasional');
    const accKasB = mustFind(initB.body.data.accounts, 'Kas');
    const catKotakB = mustFind(initB.body.data.categories, 'Kotak Jumat');

    const openB = await postJson<EntryMutationData>(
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
        amount: 300_000,
      },
    );
    expect(openB.res.status).toBe(201);
    if (!openB.body.ok) throw new Error('openB failed');

    const incomeB = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidB.id}/entries`,
      adminB.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 2,
        kind: 'income',
        date: '2026-10-02',
        categoryId: catKotakB.id,
        publicNote: 'Infak B',
        privateNote: '',
        postings: [{ fundId: fundOpB.id, accountId: accKasB.id, amount: 100_000 }],
      },
    );
    expect(incomeB.res.status).toBe(201);
    if (!incomeB.body.ok) throw new Error('incomeB failed');

    // adminA can still write to Masjid A
    const initA = await fetchLedger(app, env, masjidA.id, adminA.cookie);
    if (!initA.body.ok) throw new Error('initA failed');
    const writeOwnMasjid = await postJson<EntryMutationData>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      adminA.cookie,
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'opening',
        fundId: mustFind(initA.body.data.funds, 'Operasional').id,
        accountId: mustFind(initA.body.data.accounts, 'Kas').id,
        amount: 200_000,
      },
    );
    expect(writeOwnMasjid.res.status).toBe(201);

    const countsB = await countMasjidRows(ctx.db, masjidB.id);

    for (const [roleLabel, cookie] of [
      ['auditor', adminA.cookie],
      ['secretary', adminC.cookie],
    ] as const) {
      const readB = await fetchLedger(app, env, masjidB.id, cookie);
      expect(readB.res.status).toBe(200);
      if (readB.body.ok) expect(readB.body.data.role).toBe(roleLabel);

      const postBlocked = await postJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjidB.id}/entries`,
        cookie,
        {
          commandId: randomUUID(),
          expectedRevision: 3,
          kind: 'income',
          date: '2026-10-03',
          categoryId: catKotakB.id,
          publicNote: 'Tidak berhak tulis',
          privateNote: '',
          postings: [{ fundId: fundOpB.id, accountId: accKasB.id, amount: 50_000 }],
        },
      );
      expect(postBlocked.res.status).toBe(403);
      if (!postBlocked.body.ok) expect(postBlocked.body.error.code).toBe('FORBIDDEN');

      const correctBlocked = await postJson<CorrectionMutationData>(
        app,
        env,
        `/api/masjids/${masjidB.id}/entries/${incomeB.body.data.entry.id}/correct`,
        cookie,
        {
          commandId: randomUUID(),
          expectedRevision: 3,
          reason: 'Tidak berhak koreksi',
          replacement: {
            kind: 'income',
            date: '2026-10-02',
            categoryId: catKotakB.id,
            publicNote: 'Bajak',
            privateNote: '',
            postings: [{ fundId: fundOpB.id, accountId: accKasB.id, amount: 50_000 }],
          },
        },
      );
      expect(correctBlocked.res.status).toBe(403);
      if (!correctBlocked.body.ok) expect(correctBlocked.body.error.code).toBe('FORBIDDEN');

      const adjustBlocked = await postJson<EntryMutationData>(
        app,
        env,
        `/api/masjids/${masjidB.id}/openings/${openB.body.data.entry.id}/adjust`,
        cookie,
        {
          commandId: randomUUID(),
          expectedRevision: 3,
          correctOpeningAmount: 999_000,
          reason: 'Tidak berhak adjust',
        },
      );
      expect(adjustBlocked.res.status).toBe(403);
      if (!adjustBlocked.body.ok) expect(adjustBlocked.body.error.code).toBe('FORBIDDEN');

      const addMasterBlocked = await postJson<MasterMutationData<FundDto>>(
        app,
        env,
        `/api/masjids/${masjidB.id}/masters`,
        cookie,
        {
          commandId: randomUUID(),
          expectedRevision: 3,
          type: 'funds',
          name: 'Dana Terlarang',
        },
      );
      expect(addMasterBlocked.res.status).toBe(403);
      if (!addMasterBlocked.body.ok) expect(addMasterBlocked.body.error.code).toBe('FORBIDDEN');

      const patchMasterBlocked = await postJson<MasterMutationData<FundDto>>(
        app,
        env,
        `/api/masjids/${masjidB.id}/masters/funds/${fundOpB.id}`,
        cookie,
        {
          commandId: randomUUID(),
          expectedRevision: 3,
          name: 'Ubah Terlarang',
        },
        'PATCH',
      );
      expect(patchMasterBlocked.res.status).toBe(403);
      if (!patchMasterBlocked.body.ok) expect(patchMasterBlocked.body.error.code).toBe('FORBIDDEN');

      expect(await countMasjidRows(ctx.db, masjidB.id)).toEqual(countsB);
    }
  }, 15_000);
});
test('foreign books require version, immutable units and compatible public readers', async () => {
  const app = createWorkerApp();
  const {db,dispose} = await createTestDb();
  try {
    const env = {DB:db, ENABLE_FOREIGN_CURRENCY:'true'};
    const {cookie} = await registerUser(app,env,{name:'Treasurer',email:'test@example.org',password:'example-password-123'});
    const headers = {cookie,'content-type':'application/json','X-Money-Version':'2','X-Currency':'USD'};
    const url='http://localhost/api/masjids';
    const make=()=>new Request(url,{method:'POST',headers,body:JSON.stringify({currency:'USD',name:'New Mosque',slug:'new-mosque',startDate:'2026-01-01'})});
    expect((await app.fetch(make(),{DB:db})).status).toBe(400);
    const created=await app.fetch(make(),env);
    expect(created.status).toBe(201);
    const {data}=await created.json() as {data:MasjidDto};
    expect(data.currency).toBe('USD');
    for (const endpoint of [url, 'http://localhost/api/auth/me']) {
      const legacy = await app.fetch(new Request(endpoint, {headers: {cookie}}),env);
      expect(legacy.status).toBe(200);
      expect(await legacy.text()).not.toContain('new-mosque');
      const current = await app.fetch(new Request(endpoint, {headers}),env);
      expect(await current.text()).toContain('new-mosque');
    }
    const base=url+'/'+data.id;
    for (const path of [base+'/ledger',base+'/export/json','http://localhost/api/public/new-mosque/summary','http://localhost/api/public/new-mosque/tv']) {
      expect((await app.fetch(new Request(path,{headers:{cookie}}),env)).status).toBe(400);
      const read=await app.fetch(new Request(path,{headers}),env);
      expect(read.status).toBe(200);
      expect(read.headers.get('X-Currency')).toBe('USD');
    }
    const read = await app.fetch(new Request(base+'/ledger',{headers}),env);
    const ledger = (await read.json() as {data:LedgerResponseData}).data;
    const csv = async (code:string, unit:string) => app.fetch(new Request(base+'/import/csv',{
      method:'POST', headers:{...headers,'X-Currency':unit},
      body:JSON.stringify({mode:'commit',expectedRevision:ledger.revision,fundId:ledger.funds[0]?.id,accountId:ledger.accounts[0]?.id,
        defaultIncomeCategoryId:ledger.categories.find(c=>c.kind==='income')?.id,
        csvText:'Tanggal;Jenis;Keterangan;Jumlah;currency\n24/10/2026;Masuk;Infak;12.50;'+code})
    }),env);
    expect((await csv('MYR','USD')).status).toBe(400);
    expect((await csv('USD','MYR')).status).toBe(400);
    const valid=await csv('USD','USD');
    expect(valid.status).toBe(201);
    const saved = await loadMasjidDataset(db,data.id);
    expect(saved?.entries.flatMap(entry => entry.postings.map(posting => posting.amount))).toEqual([1250]);
    for (const code of ['MYR','USD']) {
      const res=await app.fetch(new Request(base,{method:'PATCH',headers:{...headers,'X-Currency':code},body:JSON.stringify({name:'Overwrite',currency:'MYR'})}),env);
      expect(res.status).toBe(400);
    }
  } finally {await dispose();}
});
