import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApiClient, type LedgerResponseDto } from '../../src/client/api/client';
import {
  clearMasjidReadCache,
  getLastMasjidId,
  readReadCache,
  setLastMasjidId,
  writeReadCache,
} from '../../src/client/api/read-cache';
import { parseAppLocation } from '../../src/client/routing';
import {
  loadMasjidWorkspace,
  resolveFreshReloadLedger,
  type WorkspaceClient,
} from '../../src/client/workspace';
import { slugifyMasjidName } from '../../src/client/features/onboarding/slug';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('typed apiClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('returns NETWORK_ERROR with honest copy and keeps form data safe when fetch rejects', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const client = createApiClient(fetchMock);

    const mutationResult = await client.createEntry('masjid-1', {
      commandId: '11111111-1111-4111-8111-111111111111',
      expectedRevision: 3,
      kind: 'income',
      date: '2026-10-20',
      categoryId: '22222222-2222-4222-8222-222222222222',
      publicNote: 'Kotak Jumat',
      privateNote: '',
      donorName: '',
      postings: [
        {
          fundId: '33333333-3333-4333-8333-333333333333',
          accountId: '44444444-4444-4444-8444-444444444444',
          amount: 100_000,
        },
      ],
    });

    expect(mutationResult.ok).toBe(false);
    if (!mutationResult.ok) {
      expect(mutationResult.error.code).toBe('NETWORK_ERROR');
      expect(mutationResult.error.message).toContain('Belum tersimpan ke server');
      expect(mutationResult.error.message).not.toContain('—');
    }

    const getResult = await client.getMe();
    expect(getResult.ok).toBe(false);
    if (!getResult.ok) {
      expect(getResult.error.code).toBe('NETWORK_ERROR');
      expect(getResult.error.message).not.toContain('—');
    }

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('same-origin');
    expect(fetchMock.mock.calls[1]?.[1]?.credentials).toBe('same-origin');
  });

  test('maps 409 STALE_REVISION with currentRevision and 400 VALIDATION_ERROR with fieldErrors', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            ok: false,
            error: {
              code: 'STALE_REVISION',
              message: 'Kas baru saja diubah pengurus lain. Muat ulang data terbaru sebelum menyimpan.',
              currentRevision: 12,
            },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Data pendaftaran belum lengkap atau tidak valid.',
              fieldErrors: {
                email: 'Format alamat email tidak valid.',
                password: 'Kata sandi minimal 10 karakter.',
              },
            },
          },
          400,
        ),
      );
    const client = createApiClient(fetchMock);

    const stale = await client.adjustOpening('masjid-1', 'open-1', {
      commandId: '11111111-1111-4111-8111-111111111111',
      expectedRevision: 11,
      correctOpeningAmount: 500_000,
      reason: 'Koreksi hitung ulang',
    });
    expect(stale).toEqual({
      ok: false,
      error: {
        code: 'STALE_REVISION',
        message: 'Kas baru saja diubah pengurus lain. Muat ulang data terbaru sebelum menyimpan.',
        currentRevision: 12,
      },
    });

    const invalid = await client.register({
      name: 'Pengurus',
      email: 'bukan-email',
      password: '123',
    });
    expect(invalid).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Data pendaftaran belum lengkap atau tidak valid.',
        fieldErrors: {
          email: 'Format alamat email tidak valid.',
          password: 'Kata sandi minimal 10 karakter.',
        },
      },
    });
  });

  test('handles non-JSON 500, empty body, and unexpected JSON shapes safely without throwing', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }))
      .mockResolvedValueOnce(new Response('', { status: 500 }))
      .mockResolvedValueOnce(jsonResponse({ unexpected: true }, 200));

    const client = createApiClient(fetchMock);

    const r1 = await client.getMasjid('masjid-1');
    expect(r1.ok).toBe(false);
    if (!r1.ok) {
      expect(r1.error.code).toBe('INTERNAL_ERROR');
      expect(r1.error.message).not.toContain('—');
    }

    const r2 = await client.logout();
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.error.code).toBe('INTERNAL_ERROR');
    }

    const r3 = await client.listMasjids();
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.error.code).toBe('INTERNAL_ERROR');
    }
  });

  test('builds accurate URLs, query parameters, and same-origin credentials across Wave 1 endpoints', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse({ ok: true, data: {} })));
    const client = createApiClient(fetchMock);

    await client.getLedger('m/1', {
      q: 'kotak jumat',
      fundId: 'f1',
      kind: 'income',
      limit: 50,
      offset: 100,
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      '/api/masjids/m%2F1/ledger?q=kotak+jumat&fundId=f1&kind=income&limit=50&offset=100',
    );
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('same-origin');

    await client.getReport('m1', {
      mode: 'friday',
      from: '2026-10-10',
      to: '2026-10-16',
    });
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      '/api/masjids/m1/reports?mode=friday&from=2026-10-10&to=2026-10-16',
    );

    await client.getInvitePreview('tok/abc');
    expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/invites/tok%2Fabc');

    await client.acceptInvite('tok/abc');
    expect(fetchMock.mock.calls[3]?.[0]).toBe('/api/invites/tok%2Fabc/accept');
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('POST');

    await client.getPublicSummary('masjid-al-ikhlas');
    expect(fetchMock.mock.calls[4]?.[0]).toBe('/api/public/masjid-al-ikhlas/summary');
  });
});

function createMemoryStorage(options?: { throwOnSet?: boolean; throwOnGet?: boolean }): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      if (options?.throwOnGet === true) {
        throw new Error('SecurityError');
      }
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      if (options?.throwOnSet === true) {
        throw new Error('QuotaExceededError');
      }
      map.set(key, value);
    },
  };
}

describe('read-cache (weak-signal fallback without credentials)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('is safe when localStorage is unavailable or throws QuotaExceededError', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(writeReadCache('ledger:m1', { total: 100 })).toBe(false);
    expect(readReadCache('ledger:m1')).toBeNull();
    expect(() => {
      setLastMasjidId('m1');
    }).not.toThrow();
    expect(getLastMasjidId()).toBeNull();

    vi.stubGlobal('localStorage', createMemoryStorage({ throwOnSet: true, throwOnGet: true }));
    expect(writeReadCache('ledger:m1', { total: 100 })).toBe(false);
    expect(readReadCache('ledger:m1')).toBeNull();
    expect(getLastMasjidId()).toBeNull();
    expect(() => {
      clearMasjidReadCache();
    }).not.toThrow();
  });

  test('persists public read payloads and lastMasjidId while rejecting tokens/passwords/cookies', () => {
    const storage = createMemoryStorage();
    storage.setItem('unrelated:key', 'keep-me');
    vi.stubGlobal('localStorage', storage);

    setLastMasjidId('masjid-42');
    expect(getLastMasjidId()).toBe('masjid-42');

    const saved = writeReadCache('public:al-ikhlas', { masjid: { name: 'Masjid Al-Ikhlas' } });
    expect(saved).toBe(true);
    const loaded = readReadCache<{ masjid: { name: string } }>('public:al-ikhlas');
    expect(loaded?.data.masjid.name).toBe('Masjid Al-Ikhlas');

    // Never store credential/session fields or keys
    expect(writeReadCache('auth:session', { userId: 'u1' })).toBe(false);
    expect(writeReadCache('ledger:m1', { token: 'secret-token' })).toBe(false);
    expect(writeReadCache('ledger:m1', { nested: { password: 'secret-password' } })).toBe(false);
    expect(writeReadCache('ledger:m1', { cookie: 'ml_session=abc' })).toBe(false);

    clearMasjidReadCache();
    expect(getLastMasjidId()).toBeNull();
    expect(readReadCache('public:al-ikhlas')).toBeNull();
    expect(storage.getItem('unrelated:key')).toBe('keep-me');
  });

  test('rejects cached ledger fallback on fresh reload while preserving offline fallback on initial load', async () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);

    const cachedLedger: LedgerResponseDto = {
      masjid: {
        id: 'masjid-1',
        slug: 'masjid-al-ikhlas',
        name: 'Masjid Al-Ikhlas',
        city: 'Bekasi',
        address: 'Jl. Damai',
        timeZone: 'Asia/Jakarta',
        fridayWeekMode: 'sat_fri',
        startDate: '2026-10-01',
        ledgerRevision: 4,
        logoDataUrl: null,
        qrisDataUrl: null,
        qrisLabel: '',
        publicEnabled: true,
        publicShowCash: true,
        publicShowTargets: true,
        publicShowSchedules: true,
        publicShowSeasonal: true,
        createdAt: '2026-10-01T00:00:00.000Z',
      },
      role: 'treasurer',
      revision: 4,
      summary: {
        openingBalance: 1_000_000,
        openingMovements: 0,
        adjustments: 0,
        income: 0,
        expense: 0,
        transferIn: 0,
        transferOut: 0,
        closingBalance: 1_000_000,
      },
      balances: { total: 1_000_000, byFund: {}, byAccount: {} },
      funds: [],
      accounts: [],
      categories: [],
      entries: [],
      totalEntries: 0,
      hasMore: false,
    };
    writeReadCache('ledger:masjid-1', cachedLedger);

    const offlineClient: WorkspaceClient = {
      getLedger: () =>
        Promise.resolve({
          ok: false,
          error: {
            code: 'NETWORK_ERROR',
            message: 'Belum tersimpan ke server. Periksa sinyal lalu coba lagi.',
          },
        }),
      listTargets: () =>
        Promise.resolve({
          ok: false,
          error: {
            code: 'NETWORK_ERROR',
            message: 'Belum tersimpan ke server. Periksa sinyal lalu coba lagi.',
          },
        }),
    };

    // Initial load allows read-cache fallback (status: 'ready', fromCache: true),
    // yet resolveFreshReloadLedger still rejects cached fallback payloads.
    const initialLoad = await loadMasjidWorkspace('masjid-1', { client: offlineClient });
    expect(initialLoad.ledgerState.status).toBe('ready');
    expect(initialLoad.ledgerState.fromCache).toBe(true);
    expect(resolveFreshReloadLedger(initialLoad.ledgerState)).toBeNull();

    // Fresh reload (409 STALE_REVISION recovery) disables cache fallback completely.
    const freshReload = await loadMasjidWorkspace('masjid-1', {
      allowCacheFallback: false,
      client: offlineClient,
    });
    expect(freshReload.ledgerState.status).toBe('error');
    expect(freshReload.ledgerState.fromCache).toBe(false);
    expect(freshReload.ledgerState.data).toBeNull();
    expect(resolveFreshReloadLedger(freshReload.ledgerState)).toBeNull();

    // Fresh server response succeeds and passes resolveFreshReloadLedger.
    const onlineClient: WorkspaceClient = {
      getLedger: () => Promise.resolve({ ok: true, data: { ...cachedLedger, revision: 5 } }),
      listTargets: () => Promise.resolve({ ok: true, data: [] }),
    };
    const onlineReload = await loadMasjidWorkspace('masjid-1', {
      allowCacheFallback: false,
      client: onlineClient,
    });
    expect(onlineReload.ledgerState.status).toBe('ready');
    expect(onlineReload.ledgerState.fromCache).toBe(false);
    expect(resolveFreshReloadLedger(onlineReload.ledgerState)?.revision).toBe(5);
  });
});

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

describe('shell routing, slugification, and strict CSP/copy invariants', () => {
  test('parses /, /m/:slug, and /gabung/:token cleanly', () => {
    expect(parseAppLocation('/')).toEqual({ kind: 'app' });
    expect(parseAppLocation('/m/masjid-al-ikhlas')).toEqual({
      kind: 'public',
      slug: 'masjid-al-ikhlas',
    });
    expect(parseAppLocation('/m/masjid-al-ikhlas/')).toEqual({
      kind: 'public',
      slug: 'masjid-al-ikhlas',
    });
    expect(parseAppLocation('/gabung/tok-123-abc')).toEqual({
      kind: 'invite',
      token: 'tok-123-abc',
    });
    expect(parseAppLocation('/unknown/nested/path')).toEqual({ kind: 'app' });
  });

  test('slugifies mosque names safely', () => {
    expect(slugifyMasjidName('Masjid Al-Ikhlas Bekasi!')).toBe('masjid-al-ikhlas-bekasi');
    expect(slugifyMasjidName('  Musala   An-Nur 02  ')).toBe('musala-an-nur-02');
  });

  test('src/client and entry HTML/manifest contain zero inline styles, zero em-dashes, and zero sessionStorage', () => {
    const files = [
      ...walkFiles(resolve('src/client')),
      resolve('index.html'),
      resolve('public/manifest.webmanifest'),
    ];
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `em-dash found in ${file}`).not.toContain('—');
      expect(content, `inline style attribute found in ${file}`).not.toMatch(/style\s*=\s*["'{]/);
      expect(content, `sessionStorage found in ${file}`).not.toContain('sessionStorage');
      if (!file.endsWith('read-cache.ts')) {
        expect(content, `direct localStorage found outside read-cache.ts in ${file}`).not.toContain(
          'localStorage',
        );
      }
    }
  });
});
