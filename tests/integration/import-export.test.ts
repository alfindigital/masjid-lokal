import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { canonicalJson, sha256Hex } from '../../src/domain/digest';
import type { BackupEnvelope, Summary } from '../../src/domain/model';
import { CSV_MAX_BYTES } from '../../src/domain/limits';
import type {
  AccountDto,
  AnnouncementDto,
  ApiResult,
  CategoryDto,
  EntryDto,
  FridayScheduleDto,
  FundDto,
  ImportResultDto,
  InventoryItemDto,
  InventoryLogDto,
  InviteDto,
  MasjidDto,
  MasjidExportDto,
  MeDto,
  QurbanAnimalDto,
  QurbanDistributionDto,
  QurbanParticipantDto,
  QurbanPeriodDto,
  RegularStudyDto,
  ReportResponseDto,
  TargetDto,
  TvSettingsDto,
  ZakatDistributionDto,
  ZakatMustahikDto,
  ZakatPeriodDto,
  ZakatReceiptDto,
} from '../../src/shared/contracts';
import type { Role } from '../../src/shared/rbac';
import { createWorkerApp } from '../../src/worker/app';
import { APP_VERSION_FIXTURE, EXPORTED_AT, richBook } from '../fixtures/backup';
import { goldenBook } from '../fixtures/book';
import { createTestDb } from './support/test-db';

interface CreatedInviteDto extends InviteDto {
  token: string;
}

interface LedgerSnapshotResponse {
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

interface CsvPreviewResponse extends ImportResultDto {
  preset: 'bca' | 'bsi' | 'mandiri' | null;
  delimiter: ';' | ',';
  sourceSha256: string;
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

async function requestJson<T>(
  app: ReturnType<typeof createWorkerApp>,
  env: { DB: D1Database },
  path: string,
  cookie: string | null,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' = 'GET',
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

async function countMasjidRows(
  db: D1Database,
  masjidId: string,
): Promise<{
  entries: number;
  postings: number;
  funds: number;
  accounts: number;
  categories: number;
  auditEvents: number;
  revision: number;
}> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM entries WHERE masjid_id = ?) AS entries,
         (SELECT COUNT(*) FROM postings WHERE masjid_id = ?) AS postings,
         (SELECT COUNT(*) FROM funds WHERE masjid_id = ?) AS funds,
         (SELECT COUNT(*) FROM accounts WHERE masjid_id = ?) AS accounts,
         (SELECT COUNT(*) FROM categories WHERE masjid_id = ?) AS categories,
         (SELECT COUNT(*) FROM audit_events WHERE masjid_id = ?) AS audit_events,
         (SELECT ledger_revision FROM masjids WHERE id = ?) AS revision`,
    )
    .bind(masjidId, masjidId, masjidId, masjidId, masjidId, masjidId, masjidId)
    .first<{
      entries: number;
      postings: number;
      funds: number;
      accounts: number;
      categories: number;
      audit_events: number;
      revision: number | null;
    }>();
  return {
    entries: row?.entries ?? -1,
    postings: row?.postings ?? -1,
    funds: row?.funds ?? -1,
    accounts: row?.accounts ?? -1,
    categories: row?.categories ?? -1,
    auditEvents: row?.audit_events ?? -1,
    revision: row?.revision ?? -1,
  };
}

function makeGoldenV1Envelope(): BackupEnvelope {
  const base = goldenBook();
  return {
    format: 'masjid-lokal',
    schemaVersion: 1,
    appVersion: APP_VERSION_FIXTURE,
    exportedAt: EXPORTED_AT,
    dataset: {
      ...base,
      revision: 5,
      book: {
        ...base.book,
        name: 'Musala Al-Fiktif',
      },
    },
  };
}

describe('Worker Import (CSV Bank Presets + v0.1.0 JSON Migration) & Full Export API (FR-09)', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test('supports BCA, BSI, Mandiri bank CSV presets (UTF-8 BOM, ; and ,), preview vs commit, commandId idempotency, and 409 DUPLICATE_IMPORT', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua CSV',
      email: 'ketua-csv@masjid.id',
      password: 'password-ketua-csv',
    });
    const treasurer = await registerUser(
      app,
      env,
      {
        name: 'Bendahara CSV',
        email: 'bendahara-csv@masjid.id',
        password: 'password-bendahara-csv',
      },
      '198.51.100.2',
    );
    const secretary = await registerUser(
      app,
      env,
      {
        name: 'Sekretaris CSV',
        email: 'sekretaris-csv@masjid.id',
        password: 'password-sekretaris-csv',
      },
      '198.51.100.3',
    );
    const auditor = await registerUser(
      app,
      env,
      {
        name: 'Pengawas CSV',
        email: 'auditor-csv@masjid.id',
        password: 'password-auditor-csv',
      },
      '198.51.100.4',
    );

    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Ikhlas CSV',
      slug: 'al-ikhlas-csv',
      startDate: '2026-10-01',
    });
    await inviteAndJoin(app, env, admin.cookie, masjid.id, treasurer.cookie, 'treasurer');
    await inviteAndJoin(app, env, admin.cookie, masjid.id, secretary.cookie, 'secretary');
    await inviteAndJoin(app, env, admin.cookie, masjid.id, auditor.cookie, 'auditor');

    const initialLedger = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjid.id}/ledger`,
      treasurer.cookie,
    );
    expect(initialLedger.res.status).toBe(200);
    if (!initialLedger.body.ok) throw new Error('ledger failed');

    const fundOp = mustFind(initialLedger.body.data.funds, 'Operasional');
    const accBank = mustFind(initialLedger.body.data.accounts, 'Bank');
    const accKas = mustFind(initialLedger.body.data.accounts, 'Kas');
    const catKotak = mustFind(initialLedger.body.data.categories, 'Kotak Jumat');
    const catListrik = mustFind(initialLedger.body.data.categories, 'Listrik & Air');

    // 1. BCA preset with UTF-8 BOM, ';' delimiter, CR/DB and signed amounts
    const bcaCsv = [
      '\uFEFFTanggal;Keterangan;Jumlah;Saldo',
      '17/10/2026;Transfer masuk jamaah;500.000,00 CR;500.000',
      '18/10/2026;Bayar token listrik;120.000 DB;380.000',
      '19/10/2026;Infak transfer;-20.000;360.000',
    ].join('\r\n');

    // Preview writes 0 rows to D1
    const previewRes = await requestJson<CsvPreviewResponse>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      treasurer.cookie,
      'POST',
      {
        mode: 'preview',
        csvText: bcaCsv,
        fundId: fundOp.id,
        accountId: accBank.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(previewRes.res.status).toBe(200);
    expect(previewRes.body.ok).toBe(true);
    if (previewRes.body.ok) {
      expect(previewRes.body.data.addedCount).toBe(3);
      expect(previewRes.body.data.preset).toBe('bca');
      expect(previewRes.body.data.delimiter).toBe(';');
    }
    expect((await countMasjidRows(ctx.db, masjid.id)).entries).toBe(0);

    // Commit BCA with commandId & expectedRevision
    const bcaCommandId = randomUUID();
    const bcaCommit = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      treasurer.cookie,
      'POST',
      {
        mode: 'commit',
        commandId: bcaCommandId,
        expectedRevision: 1,
        csvText: bcaCsv,
        fundId: fundOp.id,
        accountId: accBank.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(bcaCommit.res.status).toBe(201);
    expect(bcaCommit.body.ok).toBe(true);
    if (bcaCommit.body.ok) {
      expect(bcaCommit.body.data.addedCount).toBe(3);
      expect(bcaCommit.body.data.revision).toBe(2);
    }

    // Idempotent retry with exact same commandId & payload returns 200 without adding duplicate entries
    const bcaRetry = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      treasurer.cookie,
      'POST',
      {
        mode: 'commit',
        commandId: bcaCommandId,
        expectedRevision: 1,
        csvText: bcaCsv,
        fundId: fundOp.id,
        accountId: accBank.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(bcaRetry.res.status).toBe(200);
    expect(bcaRetry.body.ok).toBe(true);
    expect((await countMasjidRows(ctx.db, masjid.id)).entries).toBe(3);

    // Re-importing same CSV source with a different commandId (or no commandId) is rejected 409 DUPLICATE_IMPORT
    const bcaDup = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      treasurer.cookie,
      'POST',
      {
        mode: 'commit',
        commandId: randomUUID(),
        expectedRevision: 2,
        csvText: bcaCsv,
        fundId: fundOp.id,
        accountId: accKas.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(bcaDup.res.status).toBe(409);
    expect(bcaDup.body.ok).toBe(false);
    if (!bcaDup.body.ok) {
      expect(bcaDup.body.error.code).toBe('DUPLICATE_IMPORT');
    }

    // 2. BSI preset with ',' delimiter and split Debit/Kredit
    const bsiCsv = [
      'Tanggal,Deskripsi,Debit,Kredit,Saldo',
      '20-10-2026,"Donasi Jumat, tahap 1",0,300000,660000',
      '21-10-2026,Tagihan PDAM,50000,,610000',
    ].join('\n');
    const bsiCommit = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      admin.cookie,
      'POST',
      {
        csvText: bsiCsv,
        expectedRevision: 2,
        fundId: fundOp.id,
        accountId: accBank.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(bsiCommit.res.status).toBe(201);
    if (bsiCommit.body.ok) {
      expect(bsiCommit.body.data.addedCount).toBe(2);
      expect(bsiCommit.body.data.revision).toBe(3);
    }

    // 3. Mandiri preset with ',' delimiter and "1,000,000.00" quoted amounts
    const mandiriCsv = [
      'Post Date,Remarks,Debit,Credit,Balance',
      '22/10/2026,Wakaf tunai via Mandiri,0.00,"1,000,000.00","1,610,000.00"',
      '23/10/2026,Perawatan AC,"150,000.00",0.00,"1,460,000.00"',
    ].join('\n');
    const mandiriCommit = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      treasurer.cookie,
      'POST',
      {
        csvText: mandiriCsv,
        expectedRevision: 3,
        fundId: fundOp.id,
        accountId: accBank.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(mandiriCommit.res.status).toBe(201);
    if (mandiriCommit.body.ok) {
      expect(mandiriCommit.body.data.addedCount).toBe(2);
      expect(mandiriCommit.body.data.revision).toBe(4);
    }

    // Verify consolidated balance: BCA (500k - 120k - 20k = 360k) + BSI (300k - 50k = 250k) + Mandiri (1000k - 150k = 850k) = 1.460.000
    const afterLedger = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjid.id}/ledger`,
      auditor.cookie,
    );
    expect(afterLedger.res.status).toBe(200);
    if (afterLedger.body.ok) {
      expect(afterLedger.body.data.summary.closingBalance).toBe(1_460_000);
      expect(afterLedger.body.data.balances.byAccount[accBank.id]).toBe(1_460_000);
      expect(afterLedger.body.data.totalEntries).toBe(7);
    }

    // 4. Generic Indonesian CSV with Tanggal;Jenis;Keterangan;Jumlah (no manual mapping) must NOT be hijacked as BCA bank_single
    const genericIdCsv = [
      'Tanggal;Jenis;Keterangan;Jumlah',
      '24/10/2026;Masuk;Infak kotak malam;200.000',
      '24/10/2026;Keluar;Beli air minum;50.000',
    ].join('\n');

    const genericPreview = await requestJson<CsvPreviewResponse>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      treasurer.cookie,
      'POST',
      {
        mode: 'preview',
        csvText: genericIdCsv,
        fundId: fundOp.id,
        accountId: accKas.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(genericPreview.res.status).toBe(200);
    expect(genericPreview.body.ok).toBe(true);
    if (genericPreview.body.ok) {
      expect(genericPreview.body.data.preset).toBeNull();
      expect(genericPreview.body.data.addedCount).toBe(2);
    }

    const genericCommit = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      treasurer.cookie,
      'POST',
      {
        mode: 'commit',
        expectedRevision: 4,
        csvText: genericIdCsv,
        fundId: fundOp.id,
        accountId: accKas.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(genericCommit.res.status).toBe(201);
    if (genericCommit.body.ok) {
      expect(genericCommit.body.data.addedCount).toBe(2);
      expect(genericCommit.body.data.revision).toBe(5);
    }

    const afterGenericLedger = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjid.id}/ledger`,
      auditor.cookie,
    );
    expect(afterGenericLedger.res.status).toBe(200);
    if (afterGenericLedger.body.ok) {
      // Kas: +200.000 (Masuk) - 50.000 (Keluar) = 150.000; Consolidated: 1.460.000 + 150.000 = 1.610.000
      expect(afterGenericLedger.body.data.balances.byAccount[accKas.id]).toBe(150_000);
      expect(afterGenericLedger.body.data.summary.closingBalance).toBe(1_610_000);
      const masukEntry = afterGenericLedger.body.data.entries.find(
        (e) => e.publicNote === 'Infak kotak malam',
      );
      const keluarEntry = afterGenericLedger.body.data.entries.find(
        (e) => e.publicNote === 'Beli air minum',
      );
      expect(masukEntry?.kind).toBe('income');
      expect(masukEntry?.postings[0]?.amount).toBe(200_000);
      expect(keluarEntry?.kind).toBe('expense');
      expect(keluarEntry?.postings[0]?.amount).toBe(-50_000);
    }

    // Secretary & auditor are refused 403 FORBIDDEN on import:write
    for (const deniedCookie of [secretary.cookie, auditor.cookie]) {
      const denied = await requestJson<ImportResultDto>(
        app,
        env,
        `/api/masjids/${masjid.id}/import/csv`,
        deniedCookie,
        'POST',
        {
          csvText: 'Tanggal;Keterangan;Jumlah\n24/10/2026;Tes;10000',
          fundId: fundOp.id,
          accountId: accKas.id,
          defaultIncomeCategoryId: catKotak.id,
        },
      );
      expect(denied.res.status).toBe(403);
      if (!denied.body.ok) expect(denied.body.error.code).toBe('FORBIDDEN');
    }
  });

  test('rolls back entire CSV batch (0 rows written) when even 1 row has invalid nominal, date, or binary xlsx', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Validasi',
      email: 'ketua-val@masjid.id',
      password: 'password-ketua-val',
    });
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Mizan',
      slug: 'al-mizan-csv',
      startDate: '2026-10-01',
    });

    const ledgerRes = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjid.id}/ledger`,
      admin.cookie,
    );
    if (!ledgerRes.body.ok) throw new Error('ledger failed');
    const fundOp = mustFind(ledgerRes.body.data.funds, 'Operasional');
    const accKas = mustFind(ledgerRes.body.data.accounts, 'Kas');
    const catKotak = mustFind(ledgerRes.body.data.categories, 'Kotak Jumat');
    const catListrik = mustFind(ledgerRes.body.data.categories, 'Listrik & Air');

    const beforeCounts = await countMasjidRows(ctx.db, masjid.id);

    // Row 1 valid, Row 2 invalid decimal/broken nominal
    const badNominalCsv = [
      'date;kind;amount;fund;account;category;note',
      '2026-10-17;income;200000;Operasional;Kas;Kotak Jumat;Infak valid',
      '2026-10-18;expense;12,5;Operasional;Kas;Listrik & Air;Nominal rusak',
    ].join('\n');

    const badRes = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      admin.cookie,
      'POST',
      { csvText: badNominalCsv },
    );
    expect(badRes.res.status).toBe(400);
    expect(badRes.body.ok).toBe(false);
    if (!badRes.body.ok) {
      expect(badRes.body.error.code).toBe('VALIDATION_ERROR');
      expect(badRes.body.error.fieldErrors).toBeDefined();
    }
    expect(await countMasjidRows(ctx.db, masjid.id)).toEqual(beforeCounts);

    // Split BSI row with both Debit and Credit non-zero -> 400 VALIDATION_ERROR, 0 rows written
    const badSplitCsv = [
      'Tanggal,Deskripsi,Debit,Kredit',
      '17/10/2026,Valid,0,50000',
      '18/10/2026,Ambigu,10000,20000',
    ].join('\n');
    const badSplitRes = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      admin.cookie,
      'POST',
      {
        csvText: badSplitCsv,
        fundId: fundOp.id,
        accountId: accKas.id,
        defaultIncomeCategoryId: catKotak.id,
        defaultExpenseCategoryId: catListrik.id,
      },
    );
    expect(badSplitRes.res.status).toBe(400);
    if (!badSplitRes.body.ok) {
      expect(badSplitRes.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(await countMasjidRows(ctx.db, masjid.id)).toEqual(beforeCounts);

    // Binary .xlsx header rejected cleanly
    const xlsxRes = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/csv`,
      admin.cookie,
      'POST',
      {
        csvText: 'PK\u0003\u0004binary-excel-content',
        fundId: fundOp.id,
        accountId: accKas.id,
        defaultIncomeCategoryId: catKotak.id,
      },
    );
    expect(xlsxRes.res.status).toBe(400);
    if (!xlsxRes.body.ok) {
      expect(xlsxRes.body.error.code).toBe('VALIDATION_ERROR');
      expect(xlsxRes.body.error.message).toContain('CSV UTF-8');
    }
    expect(await countMasjidRows(ctx.db, masjid.id)).toEqual(beforeCounts);
  });

  test('rejects CSV and v1-json payloads larger than 5 MiB with 413 PAYLOAD_TOO_LARGE before parsing', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Limit',
      email: 'ketua-limit@masjid.id',
      password: 'password-ketua-limit',
    });
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Batas 5 MiB',
      slug: 'batas-5-mib',
    });

    const oversizeCsvBody = JSON.stringify({
      csvText: 'a'.repeat(CSV_MAX_BYTES + 100),
    });
    const csvRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjid.id}/import/csv`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
        },
        body: oversizeCsvBody,
      }),
      env,
    );
    expect(csvRes.status).toBe(413);
    const csvBody = (await csvRes.json()) as ApiResult<never>;
    expect(csvBody.ok).toBe(false);
    if (!csvBody.ok) {
      expect(csvBody.error.code).toBe('PAYLOAD_TOO_LARGE');
    }

    // Also reject spoofed small Content-Length when raw body exceeds 5 MiB
    const oversizeJsonBody = `{"dataset":"${'x'.repeat(CSV_MAX_BYTES + 200)}"}`;
    const jsonRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjid.id}/import/v1-json`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': '64',
          cookie: admin.cookie,
        },
        body: oversizeJsonBody,
      }),
      env,
    );
    expect(jsonRes.status).toBe(413);
    const jsonBody = (await jsonRes.json()) as ApiResult<never>;
    expect(jsonBody.ok).toBe(false);
    if (!jsonBody.ok) {
      expect(jsonBody.error.code).toBe('PAYLOAD_TOO_LARGE');
    }
  });

  test('migrates v0.1.0 Golden Fixture JSON to empty masjid, matches exact 1.120.000 (Kas 820.000, Bank 300.000), and isolates remapped IDs across two masjids', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const adminA = await registerUser(app, env, {
      name: 'Ketua Migrasi A',
      email: 'migrasi-a@masjid.id',
      password: 'password-migrasi-a',
    });
    const adminB = await registerUser(
      app,
      env,
      {
        name: 'Ketua Migrasi B',
        email: 'migrasi-b@masjid.id',
        password: 'password-migrasi-b',
      },
      '198.51.100.9',
    );

    // Cloud masjid starts on a later date; migration must sync startDate to 2026-10-01
    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Musala Al-Fiktif A',
      slug: 'musala-al-fiktif-a',
      startDate: '2026-12-01',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Musala Al-Fiktif B',
      slug: 'musala-al-fiktif-b',
      startDate: '2026-11-15',
    });

    const envelope = makeGoldenV1Envelope();
    const sha = sha256Hex(canonicalJson(envelope.dataset));

    const migA = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/import/v1-json`,
      adminA.cookie,
      'POST',
      {
        ...envelope,
        sha256: sha,
      },
    );
    expect(migA.res.status).toBe(201);
    expect(migA.body.ok).toBe(true);
    if (migA.body.ok) {
      expect(migA.body.data.addedCount).toBe(6);
      expect(migA.body.data.revision).toBe(2);
    }

    // Verify GET /ledger matches Golden Fixture totals exactly
    const ledgerA = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjidA.id}/ledger`,
      adminA.cookie,
    );
    expect(ledgerA.res.status).toBe(200);
    if (!ledgerA.body.ok) throw new Error('ledgerA failed');
    const kasAccA = mustFind(ledgerA.body.data.accounts, 'Kas');
    const bankAccA = mustFind(ledgerA.body.data.accounts, 'Bank');
    expect(ledgerA.body.data.masjid.startDate).toBe('2026-10-01');
    expect(ledgerA.body.data.summary.closingBalance).toBe(1_120_000);
    expect(ledgerA.body.data.balances.total).toBe(1_120_000);
    expect(ledgerA.body.data.balances.byAccount[kasAccA.id]).toBe(820_000);
    expect(ledgerA.body.data.balances.byAccount[bankAccA.id]).toBe(300_000);

    // Verify GET /reports matches Golden Fixture report 2026-10-17..2026-10-23
    const reportA = await requestJson<ReportResponseDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/reports?mode=friday&from=2026-10-17&to=2026-10-23`,
      adminA.cookie,
    );
    expect(reportA.res.status).toBe(200);
    if (reportA.body.ok) {
      expect(reportA.body.data.summary).toEqual({
        openingBalance: 1_000_000,
        openingMovements: 0,
        adjustments: 0,
        income: 200_000,
        expense: 80_000,
        transferIn: 300_000,
        transferOut: 300_000,
        closingBalance: 1_120_000,
      });
    }

    // Second masjid importing the exact same v0.1.0 JSON file succeeds without global PK collision
    const migBCmd = randomUUID();
    const migB = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/import/v1-json`,
      adminB.cookie,
      'POST',
      {
        backupText: JSON.stringify(envelope),
        expectedRevision: 1,
        commandId: migBCmd,
      },
    );
    expect(migB.res.status).toBe(201);

    // Idempotent retry on Masjid B returns 200 without duplicating entries
    const migBRetry = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/import/v1-json`,
      adminB.cookie,
      'POST',
      {
        backupText: JSON.stringify(envelope),
        expectedRevision: 1,
        commandId: migBCmd,
      },
    );
    expect(migBRetry.res.status).toBe(200);
    if (migBRetry.body.ok) {
      expect(migBRetry.body.data.addedCount).toBe(6);
      expect(migBRetry.body.data.revision).toBe(2);
    }

    const ledgerB = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjidB.id}/ledger`,
      adminB.cookie,
    );
    expect(ledgerB.res.status).toBe(200);
    if (ledgerB.body.ok) {
      expect(ledgerB.body.data.summary.closingBalance).toBe(1_120_000);
      expect(ledgerB.body.data.funds.map((f) => f.id)).not.toEqual(
        ledgerA.body.data.funds.map((f) => f.id),
      );
    }

    // Verify new entries can still be posted cleanly after v0.1.0 migration (dataset passes domain invariants)
    if (ledgerB.body.ok) {
      const postAfterMigration = await requestJson<{ entry: EntryDto; revision: number }>(
        app,
        env,
        `/api/masjids/${masjidB.id}/entries`,
        adminB.cookie,
        'POST',
        {
          commandId: randomUUID(),
          expectedRevision: 2,
          kind: 'income',
          date: '2026-10-21',
          categoryId: mustFind(ledgerB.body.data.categories, 'Donasi').id,
          publicNote: 'Pasca migrasi',
          postings: [
            {
              fundId: mustFind(ledgerB.body.data.funds, 'Operasional').id,
              accountId: mustFind(ledgerB.body.data.accounts, 'Kas').id,
              amount: 50_000,
            },
          ],
        },
      );
      expect(postAfterMigration.res.status).toBe(201);
    }

    // Third masjid importing richBook (adjust_opening + archived master + private notes) succeeds cleanly
    const adminC = await registerUser(
      app,
      env,
      {
        name: 'Ketua Migrasi C',
        email: 'migrasi-c@masjid.id',
        password: 'password-migrasi-c',
      },
      '198.51.100.19',
    );
    const masjidC = await createMasjid(app, env, adminC.cookie, {
      name: 'Musala Al-Fiktif C',
      slug: 'musala-al-fiktif-c',
      startDate: '2026-12-15',
    });
    const richEnvelope: BackupEnvelope = {
      format: 'masjid-lokal',
      schemaVersion: 1,
      appVersion: APP_VERSION_FIXTURE,
      exportedAt: EXPORTED_AT,
      dataset: { ...richBook(), revision: 7 },
    };
    const migC = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjidC.id}/import/v1-json`,
      adminC.cookie,
      'POST',
      richEnvelope,
    );
    expect(migC.res.status).toBe(201);
    const ledgerC = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjidC.id}/ledger`,
      adminC.cookie,
    );
    expect(ledgerC.res.status).toBe(200);
    if (ledgerC.body.ok) {
      // richBook = goldenBook (1.120.000) + income 150.000 + adjustOpening to 1.200.000 (+200.000) = 1.470.000
      expect(ledgerC.body.data.summary.closingBalance).toBe(1_470_000);
      expect(ledgerC.body.data.funds.some((f) => f.name === 'Ramadan' && f.archived)).toBe(true);
    }

    // Re-migrating into masjidA (now non-empty) must fail with 409 MASJID_NOT_EMPTY and leave rows unchanged
    const countsBefore = await countMasjidRows(ctx.db, masjidA.id);
    const nonEmptyRes = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/import/v1-json`,
      adminA.cookie,
      'POST',
      envelope,
    );
    expect(nonEmptyRes.res.status).toBe(409);
    if (!nonEmptyRes.body.ok) {
      expect(nonEmptyRes.body.error.code).toBe('MASJID_NOT_EMPTY');
    }
    expect(await countMasjidRows(ctx.db, masjidA.id)).toEqual(countsBefore);
  });

  test('rejects v0.1.0 JSON with dangling categoryId or bad checksum with 400 and writes 0 rows', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Rusak',
      email: 'ketua-rusak@masjid.id',
      password: 'password-ketua-rusak',
    });
    const masjid = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Kosong',
      slug: 'masjid-kosong-v1',
    });
    const beforeCounts = await countMasjidRows(ctx.db, masjid.id);

    const broken = makeGoldenV1Envelope();
    const badEnvelope: BackupEnvelope = {
      ...broken,
      dataset: {
        ...broken.dataset,
        entries: broken.dataset.entries.map((entry, idx) =>
          idx === 1 ? { ...entry, categoryId: randomUUID() } : entry,
        ),
      },
    };

    const badRefRes = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/v1-json`,
      admin.cookie,
      'POST',
      badEnvelope,
    );
    expect(badRefRes.res.status).toBe(400);
    expect(badRefRes.body.ok).toBe(false);
    expect(await countMasjidRows(ctx.db, masjid.id)).toEqual(beforeCounts);

    // Mismatched sha256 rejected 400
    const goodEnvelope = makeGoldenV1Envelope();
    const badShaRes = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/v1-json`,
      admin.cookie,
      'POST',
      {
        ...goodEnvelope,
        sha256: '0'.repeat(64),
      },
    );
    expect(badShaRes.res.status).toBe(400);
    expect(await countMasjidRows(ctx.db, masjid.id)).toEqual(beforeCounts);

    // Unsupported schemaVersion rejected 400 UNSUPPORTED_VERSION
    const badVersionRes = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/v1-json`,
      admin.cookie,
      'POST',
      {
        ...goodEnvelope,
        schemaVersion: 2,
      },
    );
    expect(badVersionRes.res.status).toBe(400);
    if (!badVersionRes.body.ok) {
      expect(badVersionRes.body.error.code).toBe('UNSUPPORTED_VERSION');
    }
    expect(await countMasjidRows(ctx.db, masjid.id)).toEqual(beforeCounts);

    // Stale expectedRevision rejected 409 STALE_REVISION
    const staleRes = await requestJson<ImportResultDto>(
      app,
      env,
      `/api/masjids/${masjid.id}/import/v1-json`,
      admin.cookie,
      'POST',
      {
        backup: goodEnvelope,
        expectedRevision: 99,
      },
    );
    expect(staleRes.res.status).toBe(409);
    if (!staleRes.body.ok) {
      expect(staleRes.body.error.code).toBe('STALE_REVISION');
      expect(staleRes.body.error.currentRevision).toBe(1);
    }
    expect(await countMasjidRows(ctx.db, masjid.id)).toEqual(beforeCounts);
  });

  test('exports complete tenant-scoped MasjidExportDto for admin/treasurer/auditor and refuses secretary and cross-tenant users (403)', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const adminA = await registerUser(app, env, {
      name: 'Ketua Ekspor A',
      email: 'ketua-exp-a@masjid.id',
      password: 'password-ketua-exp-a',
    });
    const treasurerA = await registerUser(
      app,
      env,
      {
        name: 'Bendahara Ekspor A',
        email: 'bendahara-exp-a@masjid.id',
        password: 'password-bendahara-exp-a',
      },
      '198.51.100.11',
    );
    const secretaryA = await registerUser(
      app,
      env,
      {
        name: 'Sekretaris Ekspor A',
        email: 'sekretaris-exp-a@masjid.id',
        password: 'password-sekretaris-exp-a',
      },
      '198.51.100.12',
    );
    const auditorA = await registerUser(
      app,
      env,
      {
        name: 'Pengawas Ekspor A',
        email: 'auditor-exp-a@masjid.id',
        password: 'password-auditor-exp-a',
      },
      '198.51.100.13',
    );
    const adminB = await registerUser(
      app,
      env,
      {
        name: 'Ketua Ekspor B',
        email: 'ketua-exp-b@masjid.id',
        password: 'password-ketua-exp-b',
      },
      '198.51.100.14',
    );

    const masjidA = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Ekspor A',
      slug: 'masjid-ekspor-a',
      startDate: '2026-10-01',
    });
    const masjidB = await createMasjid(app, env, adminB.cookie, {
      name: 'Masjid Ekspor B',
      slug: 'masjid-ekspor-b',
      startDate: '2026-10-01',
    });
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, treasurerA.cookie, 'treasurer');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, secretaryA.cookie, 'secretary');
    await inviteAndJoin(app, env, adminA.cookie, masjidA.id, auditorA.cookie, 'auditor');

    // Add entry with privateNote & donorName + target on Masjid A
    const ledgerA = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjidA.id}/ledger`,
      treasurerA.cookie,
    );
    if (!ledgerA.body.ok) throw new Error('ledgerA failed');
    const fundOpA = mustFind(ledgerA.body.data.funds, 'Operasional');
    const accKasA = mustFind(ledgerA.body.data.accounts, 'Kas');
    const catKotakA = mustFind(ledgerA.body.data.categories, 'Kotak Jumat');

    const postA = await requestJson<{ entry: EntryDto; revision: number }>(
      app,
      env,
      `/api/masjids/${masjidA.id}/entries`,
      treasurerA.cookie,
      'POST',
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'income',
        date: '2026-10-17',
        categoryId: catKotakA.id,
        publicNote: 'Infak A',
        privateNote: 'INTERNAL-EKSPOR-A',
        donorName: 'Donatur A',
        postings: [{ fundId: fundOpA.id, accountId: accKasA.id, amount: 250_000 }],
      },
    );
    expect(postA.res.status).toBe(201);

    const targetA = await requestJson<TargetDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/targets`,
      treasurerA.cookie,
      'POST',
      {
        title: 'Target A',
        fundId: fundOpA.id,
        targetAmount: 1_000_000,
        startDate: '2026-10-01',
      },
    );
    expect(targetA.res.status).toBe(201);

    // Seed Wave 2 Modul B & Modul C data on Masjid A
    const fridayA = await requestJson<FridayScheduleDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/friday-schedules`,
      secretaryA.cookie,
      'PUT',
      {
        fridayDate: '2026-10-23',
        khatib: 'Ust. Ahmad Ekspor A',
        imam: 'Ust. Budi A',
        notes: 'Catatan Internal Jumat A',
      },
    );
    expect(fridayA.res.status).toBe(201);

    const studyA = await requestJson<RegularStudyDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/studies`,
      secretaryA.cookie,
      'POST',
      {
        title: 'Kajian Tafsir A',
        dayOfWeek: 6,
        startTime: '06:00',
        speaker: 'Ust. Karim A',
        notes: 'Catatan Internal Kajian A',
      },
    );
    expect(studyA.res.status).toBe(201);

    const annA = await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/announcements`,
      secretaryA.cookie,
      'POST',
      {
        title: 'Rapat Pengurus A',
        body: 'Agenda internal DKM A.',
        startsAt: '2026-10-20',
        endsAt: '2026-10-25',
        showOnPublic: false,
      },
    );
    expect(annA.res.status).toBe(201);

    const invCreateA = await requestJson<{ item: InventoryItemDto; log: InventoryLogDto }>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory`,
      secretaryA.cookie,
      'POST',
      {
        code: 'INV-A-001',
        name: 'Karpet Masjid A',
        category: 'Perlengkapan',
        quantity: 6,
        unit: 'gulung',
        location: 'Ruang Utama',
        source: 'wakaf',
        acquiredYear: 2025,
        logNote: 'Catat awal ekspor A',
      },
    );
    expect(invCreateA.res.status).toBe(201);
    if (!invCreateA.body.ok) throw new Error('invCreateA failed');

    const invPatchA = await requestJson<{ item: InventoryItemDto; log: InventoryLogDto }>(
      app,
      env,
      `/api/masjids/${masjidA.id}/inventory/${invCreateA.body.data.item.id}`,
      adminA.cookie,
      'PATCH',
      {
        quantity: 5,
        logNote: 'Pindah 1 gulung ke serambi',
      },
    );
    expect(invPatchA.res.status).toBe(200);

    // Seed Wave 3 Modul D & Modul E data (9 tables) on Masjid A
    const zakatPeriodA = await requestJson<ZakatPeriodDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/zakat/periods`,
      treasurerA.cookie,
      'POST',
      {
        title: 'Ramadhan Ekspor A',
        year: 2027,
        fitrahMoneyPerPerson: 45_000,
        fitrahRiceGramsPerPerson: 2500,
      },
    );
    expect(zakatPeriodA.res.status).toBe(201);
    if (!zakatPeriodA.body.ok) throw new Error('zakatPeriodA failed');

    const zakatReceiptA = await requestJson<ZakatReceiptDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/zakat/receipts`,
      treasurerA.cookie,
      'POST',
      {
        periodId: zakatPeriodA.body.data.id,
        commandId: randomUUID(),
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'Muzaki Ekspor A',
        soulCount: 2,
        moneyAmount: 90_000,
        riceGrams: 5_000,
        note: 'Nota Zakat A',
      },
    );
    expect(zakatReceiptA.res.status).toBe(201);

    const zakatMustahikA = await requestJson<ZakatMustahikDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/zakat/mustahiks`,
      secretaryA.cookie,
      'POST',
      {
        periodId: zakatPeriodA.body.data.id,
        name: 'Mustahik Ekspor A',
        asnaf: 'fakir',
        area: 'RT 01 A',
        priorityNote: 'Prioritas A',
      },
    );
    expect(zakatMustahikA.res.status).toBe(201);
    if (!zakatMustahikA.body.ok) throw new Error('zakatMustahikA failed');

    const zakatDistA = await requestJson<ZakatDistributionDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/zakat/distributions`,
      treasurerA.cookie,
      'POST',
      {
        periodId: zakatPeriodA.body.data.id,
        mustahikId: zakatMustahikA.body.data.id,
        date: '2027-03-25',
        moneyAmount: 50_000,
        riceGrams: 2_500,
        status: 'distributed',
      },
    );
    expect(zakatDistA.res.status).toBe(201);

    const qurbanPeriodA = await requestJson<QurbanPeriodDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/qurban/periods`,
      secretaryA.cookie,
      'POST',
      { title: 'Iduladha Ekspor A', year: 2027 },
    );
    expect(qurbanPeriodA.res.status).toBe(201);
    if (!qurbanPeriodA.body.ok) throw new Error('qurbanPeriodA failed');

    const qurbanAnimalA = await requestJson<QurbanAnimalDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/qurban/animals`,
      secretaryA.cookie,
      'POST',
      {
        periodId: qurbanPeriodA.body.data.id,
        code: 'SAPI-EXP-A',
        species: 'cow',
        pricePerShare: 3_100_000,
        notes: 'Catatan Sapi A',
      },
    );
    expect(qurbanAnimalA.res.status).toBe(201);
    if (!qurbanAnimalA.body.ok) throw new Error('qurbanAnimalA failed');

    const qurbanPartA = await requestJson<QurbanParticipantDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/qurban/participants`,
      treasurerA.cookie,
      'POST',
      {
        animalId: qurbanAnimalA.body.data.id,
        participantName: 'Peserta Kurban Ekspor A',
        onBehalfOf: 'Keluarga Ekspor A',
        paidAmount: 3_100_000,
        paymentStatus: 'paid',
      },
    );
    expect(qurbanPartA.res.status).toBe(201);

    const qurbanDistA = await requestJson<QurbanDistributionDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/qurban/distributions`,
      secretaryA.cookie,
      'POST',
      {
        periodId: qurbanPeriodA.body.data.id,
        recipientGroup: 'Warga Ekspor A',
        packetCount: 35,
        distributedAt: '2027-05-18T10:00:00.000Z',
        note: 'Catatan Daging A',
      },
    );
    expect(qurbanDistA.res.status).toBe(201);

    const tvSettingsA = await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidA.id}/tv-settings`,
      secretaryA.cookie,
      'PUT',
      {
        latitude: -6.9175,
        longitude: 107.6191,
        calcMethod: 'kemenag',
        offsetSubuh: 1,
        offsetDzuhur: 2,
        offsetAshar: 0,
        offsetMaghrib: 2,
        offsetIsya: -1,
        slideSeconds: 20,
        showCash: true,
        showSchedules: true,
        showTargets: false,
        showAnnouncements: true,
        showQris: false,
        theme: 'high_contrast_light',
      },
    );
    expect(tvSettingsA.res.status).toBe(200);

    // Seed secret data on Masjid B to prove zero cross-tenant leakage
    const ledgerB = await requestJson<LedgerSnapshotResponse>(
      app,
      env,
      `/api/masjids/${masjidB.id}/ledger`,
      adminB.cookie,
    );
    if (!ledgerB.body.ok) throw new Error('ledgerB failed');
    const fundOpB = mustFind(ledgerB.body.data.funds, 'Operasional');
    const accKasB = mustFind(ledgerB.body.data.accounts, 'Kas');
    const catKotakB = mustFind(ledgerB.body.data.categories, 'Kotak Jumat');

    const postB = await requestJson<{ entry: EntryDto; revision: number }>(
      app,
      env,
      `/api/masjids/${masjidB.id}/entries`,
      adminB.cookie,
      'POST',
      {
        commandId: randomUUID(),
        expectedRevision: 1,
        kind: 'income',
        date: '2026-10-17',
        categoryId: catKotakB.id,
        publicNote: 'RAHASIA-MASJID-B',
        privateNote: 'PRIVATE-MASJID-B',
        donorName: 'Donatur B',
        postings: [{ fundId: fundOpB.id, accountId: accKasB.id, amount: 999_000 }],
      },
    );
    expect(postB.res.status).toBe(201);

    const fridayB = await requestJson<FridayScheduleDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/friday-schedules`,
      adminB.cookie,
      'PUT',
      { fridayDate: '2026-10-23', khatib: 'RAHASIA-JUMAT-B' },
    );
    expect(fridayB.res.status).toBe(201);

    const studyB = await requestJson<RegularStudyDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/studies`,
      adminB.cookie,
      'POST',
      {
        title: 'RAHASIA-KAJIAN-B',
        dayOfWeek: 1,
        startTime: '19:30',
        speaker: 'Ust. B',
      },
    );
    expect(studyB.res.status).toBe(201);

    const annB = await requestJson<AnnouncementDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/announcements`,
      adminB.cookie,
      'POST',
      {
        title: 'RAHASIA-PENGUMUMAN-B',
        body: 'Pengumuman B',
        startsAt: '2026-10-20',
      },
    );
    expect(annB.res.status).toBe(201);

    const invB = await requestJson<{ item: InventoryItemDto; log: InventoryLogDto }>(
      app,
      env,
      `/api/masjids/${masjidB.id}/inventory`,
      adminB.cookie,
      'POST',
      {
        code: 'INV-B-999',
        name: 'RAHASIA-INVENTARIS-B',
        quantity: 9,
        logNote: 'Log Rahasia B',
      },
    );
    expect(invB.res.status).toBe(201);

    // Seed Wave 3 data on Masjid B to prove zero cross-tenant leakage
    const zPeriodB = await requestJson<ZakatPeriodDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/zakat/periods`,
      adminB.cookie,
      'POST',
      { title: 'RAHASIA-ZAKAT-PERIOD-B', year: 2027, fitrahMoneyPerPerson: 45_000 },
    );
    expect(zPeriodB.res.status).toBe(201);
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
          muzakiName: 'RAHASIA-MUZAKI-B',
          moneyAmount: 500_000,
        },
      );
      const zMustahikB = await requestJson<ZakatMustahikDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/zakat/mustahiks`,
        adminB.cookie,
        'POST',
        {
          periodId: zPeriodB.body.data.id,
          name: 'RAHASIA-MUSTAHIK-B',
          asnaf: 'miskin',
        },
      );
      if (zMustahikB.body.ok) {
        await requestJson<ZakatDistributionDto>(
          app,
          env,
          `/api/masjids/${masjidB.id}/zakat/distributions`,
          adminB.cookie,
          'POST',
          {
            periodId: zPeriodB.body.data.id,
            mustahikId: zMustahikB.body.data.id,
            date: '2027-03-25',
            moneyAmount: 100_000,
          },
        );
      }
    }

    const qPeriodB = await requestJson<QurbanPeriodDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/qurban/periods`,
      adminB.cookie,
      'POST',
      { title: 'RAHASIA-QURBAN-PERIOD-B', year: 2027 },
    );
    expect(qPeriodB.res.status).toBe(201);
    if (qPeriodB.body.ok) {
      const qAnimalB = await requestJson<QurbanAnimalDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/qurban/animals`,
        adminB.cookie,
        'POST',
        { periodId: qPeriodB.body.data.id, code: 'SAPI-RAHASIA-B', species: 'cow' },
      );
      if (qAnimalB.body.ok) {
        await requestJson<QurbanParticipantDto>(
          app,
          env,
          `/api/masjids/${masjidB.id}/qurban/participants`,
          adminB.cookie,
          'POST',
          {
            animalId: qAnimalB.body.data.id,
            participantName: 'RAHASIA-PESERTA-B',
          },
        );
      }
      await requestJson<QurbanDistributionDto>(
        app,
        env,
        `/api/masjids/${masjidB.id}/qurban/distributions`,
        adminB.cookie,
        'POST',
        {
          periodId: qPeriodB.body.data.id,
          recipientGroup: 'RAHASIA-PENERIMA-B',
          packetCount: 99,
        },
      );
    }

    await requestJson<TvSettingsDto>(
      app,
      env,
      `/api/masjids/${masjidB.id}/tv-settings`,
      adminB.cookie,
      'PUT',
      {
        latitude: -2.5916,
        longitude: 140.669,
        calcMethod: 'kemenag',
        offsetSubuh: 0,
        offsetDzuhur: 0,
        offsetAshar: 0,
        offsetMaghrib: 0,
        offsetIsya: 0,
        slideSeconds: 30,
        showCash: false,
        showSchedules: false,
        showTargets: false,
        showAnnouncements: false,
        showQris: false,
        theme: 'dark_emerald',
      },
    );

    // admin, treasurer, auditor receive full MasjidExportDto for Masjid A only
    for (const cookie of [adminA.cookie, treasurerA.cookie, auditorA.cookie]) {
      const exp = await requestJson<MasjidExportDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/export/json`,
        cookie,
      );
      expect(exp.res.status).toBe(200);
      expect(exp.rawText).not.toContain('RAHASIA-MASJID-B');
      expect(exp.rawText).not.toContain('PRIVATE-MASJID-B');
      expect(exp.rawText).not.toContain('RAHASIA-JUMAT-B');
      expect(exp.rawText).not.toContain('RAHASIA-KAJIAN-B');
      expect(exp.rawText).not.toContain('RAHASIA-PENGUMUMAN-B');
      expect(exp.rawText).not.toContain('INV-B-999');
      expect(exp.rawText).not.toContain('RAHASIA-INVENTARIS-B');
      expect(exp.rawText).not.toContain('Log Rahasia B');
      expect(exp.rawText).not.toContain('RAHASIA-ZAKAT-PERIOD-B');
      expect(exp.rawText).not.toContain('RAHASIA-MUZAKI-B');
      expect(exp.rawText).not.toContain('RAHASIA-MUSTAHIK-B');
      expect(exp.rawText).not.toContain('RAHASIA-QURBAN-PERIOD-B');
      expect(exp.rawText).not.toContain('SAPI-RAHASIA-B');
      expect(exp.rawText).not.toContain('RAHASIA-PESERTA-B');
      expect(exp.rawText).not.toContain('RAHASIA-PENERIMA-B');
      expect(exp.body.ok).toBe(true);
      if (exp.body.ok) {
        expect(exp.body.data.format).toBe('masjid-lokal-cloud');
        expect(exp.body.data.schemaVersion).toBe(2);
        expect(exp.body.data.masjid.id).toBe(masjidA.id);
        expect(exp.body.data.entries).toHaveLength(1);
        expect(exp.body.data.entries[0]?.privateNote).toBe('INTERNAL-EKSPOR-A');
        expect(exp.body.data.entries[0]?.donorName).toBe('Donatur A');
        expect(exp.body.data.targets).toHaveLength(1);
        expect(exp.body.data.targets[0]?.title).toBe('Target A');
        expect(exp.body.data.auditEvents.length).toBeGreaterThanOrEqual(3);
        expect(exp.body.data.fridaySchedules).toHaveLength(1);
        expect(exp.body.data.fridaySchedules[0]).toMatchObject({
          masjidId: masjidA.id,
          khatib: 'Ust. Ahmad Ekspor A',
          notes: 'Catatan Internal Jumat A',
        });
        expect(exp.body.data.regularStudies).toHaveLength(1);
        expect(exp.body.data.regularStudies[0]).toMatchObject({
          masjidId: masjidA.id,
          title: 'Kajian Tafsir A',
          notes: 'Catatan Internal Kajian A',
        });
        expect(exp.body.data.announcements).toHaveLength(1);
        expect(exp.body.data.announcements[0]).toMatchObject({
          masjidId: masjidA.id,
          title: 'Rapat Pengurus A',
          showOnPublic: false,
        });
        expect(exp.body.data.inventoryItems).toHaveLength(1);
        expect(exp.body.data.inventoryItems[0]).toMatchObject({
          masjidId: masjidA.id,
          code: 'INV-A-001',
          quantity: 5,
          source: 'wakaf',
        });
        expect(exp.body.data.inventoryLogs).toHaveLength(2);
        expect(exp.body.data.inventoryLogs[0]).toMatchObject({
          masjidId: masjidA.id,
          actorName: 'Sekretaris Ekspor A',
          action: 'create',
          deltaQty: 6,
        });
        expect(exp.body.data.inventoryLogs[1]).toMatchObject({
          masjidId: masjidA.id,
          actorName: 'Ketua Ekspor A',
          action: 'adjust_qty',
          deltaQty: -1,
        });
        expect(exp.body.data.zakatPeriods).toHaveLength(1);
        expect(exp.body.data.zakatPeriods[0]).toMatchObject({
          masjidId: masjidA.id,
          title: 'Ramadhan Ekspor A',
          year: 2027,
        });
        expect(exp.body.data.zakatReceipts).toHaveLength(1);
        expect(exp.body.data.zakatReceipts[0]).toMatchObject({
          masjidId: masjidA.id,
          muzakiName: 'Muzaki Ekspor A',
          moneyAmount: 90_000,
          riceGrams: 5_000,
        });
        expect(exp.body.data.zakatMustahiks).toHaveLength(1);
        expect(exp.body.data.zakatMustahiks[0]).toMatchObject({
          masjidId: masjidA.id,
          name: 'Mustahik Ekspor A',
          asnaf: 'fakir',
          area: 'RT 01 A',
        });
        expect(exp.body.data.zakatDistributions).toHaveLength(1);
        expect(exp.body.data.zakatDistributions[0]).toMatchObject({
          masjidId: masjidA.id,
          moneyAmount: 50_000,
          riceGrams: 2_500,
          status: 'distributed',
        });
        expect(exp.body.data.qurbanPeriods).toHaveLength(1);
        expect(exp.body.data.qurbanPeriods[0]).toMatchObject({
          masjidId: masjidA.id,
          title: 'Iduladha Ekspor A',
          year: 2027,
        });
        expect(exp.body.data.qurbanAnimals).toHaveLength(1);
        expect(exp.body.data.qurbanAnimals[0]).toMatchObject({
          masjidId: masjidA.id,
          code: 'SAPI-EXP-A',
          species: 'cow',
        });
        expect(exp.body.data.qurbanParticipants).toHaveLength(1);
        expect(exp.body.data.qurbanParticipants[0]).toMatchObject({
          masjidId: masjidA.id,
          participantName: 'Peserta Kurban Ekspor A',
          onBehalfOf: 'Keluarga Ekspor A',
          paidAmount: 3_100_000,
        });
        expect(exp.body.data.qurbanDistributions).toHaveLength(1);
        expect(exp.body.data.qurbanDistributions[0]).toMatchObject({
          masjidId: masjidA.id,
          recipientGroup: 'Warga Ekspor A',
          packetCount: 35,
        });
        expect(exp.body.data.tvSettings).toMatchObject({
          masjidId: masjidA.id,
          latitude: -6.9175,
          longitude: 107.6191,
          slideSeconds: 20,
          showQris: false,
          theme: 'high_contrast_light',
        });
      }
    }

    // Export on a fresh masjid without TV settings returns tvSettings: null and empty Wave 3 arrays
    const masjidEmpty = await createMasjid(app, env, adminA.cookie, {
      name: 'Masjid Kosong Ekspor',
      slug: 'masjid-kosong-ekspor',
    });
    const emptyExp = await requestJson<MasjidExportDto>(
      app,
      env,
      `/api/masjids/${masjidEmpty.id}/export/json`,
      adminA.cookie,
    );
    expect(emptyExp.res.status).toBe(200);
    expect(emptyExp.body.ok).toBe(true);
    if (emptyExp.body.ok) {
      expect(emptyExp.body.data.zakatPeriods).toEqual([]);
      expect(emptyExp.body.data.zakatReceipts).toEqual([]);
      expect(emptyExp.body.data.zakatMustahiks).toEqual([]);
      expect(emptyExp.body.data.zakatDistributions).toEqual([]);
      expect(emptyExp.body.data.qurbanPeriods).toEqual([]);
      expect(emptyExp.body.data.qurbanAnimals).toEqual([]);
      expect(emptyExp.body.data.qurbanParticipants).toEqual([]);
      expect(emptyExp.body.data.qurbanDistributions).toEqual([]);
      expect(emptyExp.body.data.tvSettings).toBeNull();
    }

    // secretary and cross-tenant adminB are rejected 403 FORBIDDEN
    for (const deniedCookie of [secretaryA.cookie, adminB.cookie]) {
      const denied = await requestJson<MasjidExportDto>(
        app,
        env,
        `/api/masjids/${masjidA.id}/export/json`,
        deniedCookie,
      );
      expect(denied.res.status).toBe(403);
      if (!denied.body.ok) expect(denied.body.error.code).toBe('FORBIDDEN');
    }
  });
});
