import { selectCurrency } from '../../src/client/ui/book-money';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApiClient, type LedgerResponseDto, type TvSettingsInput } from '../../src/client/api/client';
import {
  clearMasjidReadCache,
  getLastMasjidId,
  LAST_MASJID_KEY,
  readReadCache,
  readThemePreference,
  readTvSnapshot,
  setLastMasjidId,
  writeReadCache,
  writeThemePreference,
  writeTvSnapshot,
  type ThemePreference,
} from '../../src/client/api/read-cache';
import { parseAppLocation } from '../../src/client/routing';
import { applyThemePreference, resolveThemePreference } from '../../src/client/ui/theme';
import type { PublicTvDto } from '../../src/shared/contracts';
import {
  buildCombinedFridayWaText,
  nextUpcomingFriday,
} from '../../src/client/features/schedules/combined-friday-wa';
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

  test('builds accurate Wave 2 schedules & inventory URLs, methods, queries, payloads, and error mappings', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse({ ok: true, data: {} })));
    const client = createApiClient(fetchMock);

    await client.listFridaySchedules('m/2', { from: '2026-12-01', to: '2026-12-31' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      '/api/masjids/m%2F2/friday-schedules?from=2026-12-01&to=2026-12-31',
    );
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('GET');

    await client.upsertFridaySchedule('m2', {
      fridayDate: '2026-12-18',
      khatib: 'Ust. Ahmad',
      imam: 'Ust. Budi',
    });
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/masjids/m2/friday-schedules');
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PUT');

    await client.deleteFridaySchedule('m2', 'fs/1');
    expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/masjids/m2/friday-schedules/fs%2F1');
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('DELETE');

    await client.listStudies('m2');
    expect(fetchMock.mock.calls[3]?.[0]).toBe('/api/masjids/m2/studies');

    await client.createStudy('m2', {
      title: 'Kajian Subuh',
      dayOfWeek: 0,
      startTime: '05:30',
      speaker: 'Ust. Ali',
    });
    expect(fetchMock.mock.calls[4]?.[0]).toBe('/api/masjids/m2/studies');
    expect(fetchMock.mock.calls[4]?.[1]?.method).toBe('POST');

    await client.updateStudy('m2', 'st/1', { isActive: false });
    expect(fetchMock.mock.calls[5]?.[0]).toBe('/api/masjids/m2/studies/st%2F1');
    expect(fetchMock.mock.calls[5]?.[1]?.method).toBe('PATCH');

    await client.deleteStudy('m2', 'st/1');
    expect(fetchMock.mock.calls[6]?.[0]).toBe('/api/masjids/m2/studies/st%2F1');
    expect(fetchMock.mock.calls[6]?.[1]?.method).toBe('DELETE');

    await client.listAnnouncements('m2');
    expect(fetchMock.mock.calls[7]?.[0]).toBe('/api/masjids/m2/announcements');

    await client.createAnnouncement('m2', {
      title: 'Kerja Bakti',
      body: 'Ahad pagi',
      startsAt: '2026-12-18',
      endsAt: null,
      showOnPublic: true,
    });
    expect(fetchMock.mock.calls[8]?.[0]).toBe('/api/masjids/m2/announcements');
    expect(fetchMock.mock.calls[8]?.[1]?.method).toBe('POST');

    await client.updateAnnouncement('m2', 'an/1', { showOnPublic: false });
    expect(fetchMock.mock.calls[9]?.[0]).toBe('/api/masjids/m2/announcements/an%2F1');
    expect(fetchMock.mock.calls[9]?.[1]?.method).toBe('PATCH');

    await client.deleteAnnouncement('m2', 'an/1');
    expect(fetchMock.mock.calls[10]?.[0]).toBe('/api/masjids/m2/announcements/an%2F1');
    expect(fetchMock.mock.calls[10]?.[1]?.method).toBe('DELETE');

    await client.listInventory('m/2', {
      q: 'mic',
      condition: 'good',
      source: 'wakaf',
      location: 'Aula',
    });
    expect(fetchMock.mock.calls[11]?.[0]).toBe(
      '/api/masjids/m%2F2/inventory?q=mic&condition=good&source=wakaf&location=Aula',
    );

    await client.createInventoryItem('m2', {
      code: 'INV-001',
      name: 'Mikrofon Wireless',
      quantity: 2,
      source: 'wakaf',
    });
    expect(fetchMock.mock.calls[12]?.[0]).toBe('/api/masjids/m2/inventory');
    expect(fetchMock.mock.calls[12]?.[1]?.method).toBe('POST');

    await client.updateInventoryItem('m2', 'inv/1', {
      quantity: 3,
      acquiredYear: null,
    });
    expect(fetchMock.mock.calls[13]?.[0]).toBe('/api/masjids/m2/inventory/inv%2F1');
    expect(fetchMock.mock.calls[13]?.[1]?.method).toBe('PATCH');
    const patchBody = fetchMock.mock.calls[13]?.[1]?.body;
    expect(typeof patchBody).toBe('string');
    expect(JSON.parse(patchBody as string)).toEqual({
      quantity: 3,
      acquiredYear: null,
    });

    await client.listInventoryLogs('m2', 'inv/1');
    expect(fetchMock.mock.calls[14]?.[0]).toBe('/api/masjids/m2/inventory/inv%2F1/logs');
    expect(fetchMock.mock.calls[14]?.[1]?.method).toBe('GET');

    await client.updateMasjid('m2', { publicShowSchedules: false });
    expect(fetchMock.mock.calls[15]?.[0]).toBe('/api/masjids/m2');
    expect(fetchMock.mock.calls[15]?.[1]?.method).toBe('PATCH');
    const masjidBody = fetchMock.mock.calls[15]?.[1]?.body;
    expect(typeof masjidBody).toBe('string');
    expect(JSON.parse(masjidBody as string)).toEqual({
      publicShowSchedules: false,
    });

    const errorFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            ok: false,
            error: {
              code: 'CONFLICT',
              message: 'Kode aset sudah dipakai oleh barang lain di masjid ini.',
              fieldErrors: { code: 'Kode aset sudah dipakai di masjid ini.' },
            },
          },
          409,
        ),
      )
      .mockRejectedValueOnce(new TypeError('Offline'));
    const errorClient = createApiClient(errorFetch);

    const conflictRes = await errorClient.createInventoryItem('m2', {
      code: 'INV-001',
      name: 'Speaker',
      quantity: 1,
    });
    expect(conflictRes).toEqual({
      ok: false,
      error: {
        code: 'CONFLICT',
        message: 'Kode aset sudah dipakai oleh barang lain di masjid ini.',
        fieldErrors: { code: 'Kode aset sudah dipakai di masjid ini.' },
      },
    });

    const netRes = await errorClient.upsertFridaySchedule('m2', {
      fridayDate: '2026-12-18',
      khatib: 'Ust. Ahmad',
    });
    expect(netRes.ok).toBe(false);
    if (!netRes.ok) {
      expect(netRes.error.code).toBe('NETWORK_ERROR');
      expect(netRes.error.message).toContain('Belum tersimpan ke server');
      expect(netRes.error.message).not.toContain('—');
    }
  });

  test('builds accurate Wave 3 Zakat, Kurban, TV Settings, Public TV, and publicShowSeasonal URLs, methods, payloads, and error codes', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse({ ok: true, data: {} })));
    const client = createApiClient(fetchMock);

    await client.updateMasjid('m3', { publicShowSeasonal: true });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/masjids/m3');
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('PATCH');
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      publicShowSeasonal: true,
    });

    await client.listZakatPeriods('m/3');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/masjids/m%2F3/zakat/periods');
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('GET');

    await client.createZakatPeriod('m3', {
      title: 'Ramadhan 1448H',
      year: 2027,
      fitrahMoneyPerPerson: 45_000,
      fitrahRiceGramsPerPerson: 2800,
    });
    expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/masjids/m3/zakat/periods');
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('POST');

    await client.updateZakatPeriod('m3', 'zp/1', { status: 'closed' });
    expect(fetchMock.mock.calls[3]?.[0]).toBe('/api/masjids/m3/zakat/periods/zp%2F1');
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('PATCH');

    await client.listZakatReceipts('m3', { periodId: 'zp1' });
    expect(fetchMock.mock.calls[4]?.[0]).toBe('/api/masjids/m3/zakat/receipts?periodId=zp1');

    await client.createZakatReceipt('m3', {
      periodId: 'zp1',
      commandId: '11111111-1111-4111-8111-111111111111',
      date: '2027-03-20',
      kind: 'fitrah',
      muzakiName: 'Ahmad',
      soulCount: 4,
      moneyAmount: 180_000,
      riceGrams: 0,
      note: 'Fitrah keluarga',
    });
    expect(fetchMock.mock.calls[5]?.[0]).toBe('/api/masjids/m3/zakat/receipts');
    expect(fetchMock.mock.calls[5]?.[1]?.method).toBe('POST');

    await client.listZakatMustahiks('m3', { periodId: 'zp1', asnaf: 'fakir' });
    expect(fetchMock.mock.calls[6]?.[0]).toBe(
      '/api/masjids/m3/zakat/mustahiks?periodId=zp1&asnaf=fakir',
    );

    await client.createZakatMustahik('m3', {
      periodId: 'zp1',
      name: 'Ibu Aminah',
      asnaf: 'miskin',
      area: 'RT 03',
      priorityNote: 'Lansia',
    });
    expect(fetchMock.mock.calls[7]?.[0]).toBe('/api/masjids/m3/zakat/mustahiks');
    expect(fetchMock.mock.calls[7]?.[1]?.method).toBe('POST');

    await client.updateZakatMustahik('m3', 'zm/1', { asnaf: 'gharimin', area: 'RT 04' });
    expect(fetchMock.mock.calls[8]?.[0]).toBe('/api/masjids/m3/zakat/mustahiks/zm%2F1');
    expect(fetchMock.mock.calls[8]?.[1]?.method).toBe('PATCH');

    await client.listZakatDistributions('m3', { periodId: 'zp1' });
    expect(fetchMock.mock.calls[9]?.[0]).toBe(
      '/api/masjids/m3/zakat/distributions?periodId=zp1',
    );

    await client.createZakatDistribution('m3', {
      periodId: 'zp1',
      mustahikId: 'zm1',
      date: '2027-03-21',
      moneyAmount: 100_000,
      riceGrams: 2800,
      status: 'planned',
    });
    expect(fetchMock.mock.calls[10]?.[0]).toBe('/api/masjids/m3/zakat/distributions');
    expect(fetchMock.mock.calls[10]?.[1]?.method).toBe('POST');

    await client.updateZakatDistribution('m3', 'zd/1', {
      status: 'distributed',
      confirmOverDistribution: true,
    });
    expect(fetchMock.mock.calls[11]?.[0]).toBe('/api/masjids/m3/zakat/distributions/zd%2F1');
    expect(fetchMock.mock.calls[11]?.[1]?.method).toBe('PATCH');

    await client.listQurbanPeriods('m3');
    expect(fetchMock.mock.calls[12]?.[0]).toBe('/api/masjids/m3/qurban/periods');

    await client.createQurbanPeriod('m3', { title: 'Idul Adha 1448H', year: 2027 });
    expect(fetchMock.mock.calls[13]?.[0]).toBe('/api/masjids/m3/qurban/periods');
    expect(fetchMock.mock.calls[13]?.[1]?.method).toBe('POST');

    await client.updateQurbanPeriod('m3', 'qp/1', { status: 'closed' });
    expect(fetchMock.mock.calls[14]?.[0]).toBe('/api/masjids/m3/qurban/periods/qp%2F1');
    expect(fetchMock.mock.calls[14]?.[1]?.method).toBe('PATCH');

    await client.listQurbanAnimals('m3', { periodId: 'qp1' });
    expect(fetchMock.mock.calls[15]?.[0]).toBe('/api/masjids/m3/qurban/animals?periodId=qp1');

    await client.createQurbanAnimal('m3', {
      periodId: 'qp1',
      code: 'SAPI-01',
      species: 'cow',
      maxShares: 7,
      pricePerShare: 3_000_000,
    });
    expect(fetchMock.mock.calls[16]?.[0]).toBe('/api/masjids/m3/qurban/animals');
    expect(fetchMock.mock.calls[16]?.[1]?.method).toBe('POST');

    await client.updateQurbanAnimal('m3', 'qa/1', { status: 'slaughtered' });
    expect(fetchMock.mock.calls[17]?.[0]).toBe('/api/masjids/m3/qurban/animals/qa%2F1');
    expect(fetchMock.mock.calls[17]?.[1]?.method).toBe('PATCH');

    await client.createQurbanParticipant('m3', {
      animalId: 'qa1',
      participantName: 'Bapak Budi',
      onBehalfOf: 'Keluarga Budi',
      paidAmount: 3_000_000,
      paymentStatus: 'paid',
    });
    expect(fetchMock.mock.calls[18]?.[0]).toBe('/api/masjids/m3/qurban/participants');
    expect(fetchMock.mock.calls[18]?.[1]?.method).toBe('POST');

    await client.updateQurbanParticipant('m3', 'qpar/1', { paymentStatus: 'partial' });
    expect(fetchMock.mock.calls[19]?.[0]).toBe('/api/masjids/m3/qurban/participants/qpar%2F1');
    expect(fetchMock.mock.calls[19]?.[1]?.method).toBe('PATCH');

    await client.listQurbanDistributions('m3', { periodId: 'qp1' });
    expect(fetchMock.mock.calls[20]?.[0]).toBe(
      '/api/masjids/m3/qurban/distributions?periodId=qp1',
    );

    await client.createQurbanDistribution('m3', {
      periodId: 'qp1',
      recipientGroup: 'Warga RT 02',
      packetCount: 40,
      distributedAt: '2027-05-18',
      note: 'Siang hari',
    });
    expect(fetchMock.mock.calls[21]?.[0]).toBe('/api/masjids/m3/qurban/distributions');
    expect(fetchMock.mock.calls[21]?.[1]?.method).toBe('POST');

    await client.getTvSettings('m/3');
    expect(fetchMock.mock.calls[22]?.[0]).toBe('/api/masjids/m%2F3/tv-settings');
    expect(fetchMock.mock.calls[22]?.[1]?.method).toBe('GET');

    const tvInput: TvSettingsInput = {
      latitude: -6.2088,
      longitude: 106.8456,
      calcMethod: 'kemenag',
      offsetSubuh: 2,
      offsetDzuhur: 0,
      offsetAshar: 0,
      offsetMaghrib: 1,
      offsetIsya: 0,
      slideSeconds: 15,
      showCash: true,
      showSchedules: true,
      showTargets: true,
      showAnnouncements: true,
      showQris: false,
      theme: 'dark_emerald',
    };
    await client.updateTvSettings('m3', tvInput);
    expect(fetchMock.mock.calls[23]?.[0]).toBe('/api/masjids/m3/tv-settings');
    expect(fetchMock.mock.calls[23]?.[1]?.method).toBe('PUT');
    expect(JSON.parse(fetchMock.mock.calls[23]?.[1]?.body as string)).toEqual(tvInput);

    await client.getPublicTv('masjid-al/ikhlas');
    expect(fetchMock.mock.calls[24]?.[0]).toBe('/api/public/masjid-al%2Fikhlas/tv');
    expect(fetchMock.mock.calls[24]?.[1]?.method).toBe('GET');

    const errorFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { ok: false, error: { code: 'ANIMAL_FULL', message: 'Kuota peserta hewan penuh.' } },
          409,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            ok: false,
            error: {
              code: 'OVER_DISTRIBUTION_CONFIRM_REQUIRED',
              message: 'Konfirmasi distribusi berlebih.',
            },
          },
          400,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { ok: false, error: { code: 'PERIOD_CLOSED', message: 'Periode sudah ditutup.' } },
          409,
        ),
      );
    const errClient = createApiClient(errorFetch);

    const animalFull = await errClient.createQurbanParticipant('m3', {
      animalId: 'qa1',
      participantName: 'Peserta 8',
    });
    expect(animalFull.ok).toBe(false);
    if (!animalFull.ok) expect(animalFull.error.code).toBe('ANIMAL_FULL');

    const overDist = await errClient.createZakatDistribution('m3', {
      periodId: 'zp1',
      mustahikId: 'zm1',
      date: '2027-03-21',
      moneyAmount: 500_000,
    });
    expect(overDist.ok).toBe(false);
    if (!overDist.ok) expect(overDist.error.code).toBe('OVER_DISTRIBUTION_CONFIRM_REQUIRED');

    const closedErr = await errClient.createZakatMustahik('m3', {
      periodId: 'zp1',
      name: 'Warga',
      asnaf: 'fakir',
    });
    expect(closedErr.ok).toBe(false);
    if (!closedErr.ok) expect(closedErr.error.code).toBe('PERIOD_CLOSED');
  });
});

describe('combined Friday WA text builder and upcoming Friday date helper', () => {
  test('nextUpcomingFriday resolves same Friday or nearest following Friday', () => {
    expect(nextUpcomingFriday('2026-12-17')).toBe('2026-12-18');
    expect(nextUpcomingFriday('2026-12-18')).toBe('2026-12-18');
    expect(nextUpcomingFriday('2026-12-19')).toBe('2026-12-25');
  });

  test('buildCombinedFridayWaText projects only public fields and excludes notes, inactive studies, and non-public/expired announcements', () => {
    const text = buildCombinedFridayWaText({
      masjid: {
        name: 'Masjid Al-Ikhlas',
        city: 'Bekasi',
        slug: 'masjid-al-ikhlas',
        timeZone: 'Asia/Jakarta',
        publicEnabled: true,
      },
      report: {
        period: { from: '2026-12-12', to: '2026-12-18' },
        summary: {
          openingBalance: 1_000_000,
          openingMovements: 0,
          adjustments: 0,
          income: 500_000,
          expense: 100_000,
          transferIn: 0,
          transferOut: 0,
          closingBalance: 1_400_000,
        },
        issuedAt: '2026-12-18T04:00:00.000Z',
      },
      fridaySchedules: [
        {
          id: 'fs-1',
          masjidId: 'm1',
          fridayDate: '2026-12-18',
          khatib: 'Ust. Ahmad',
          imam: 'Ust. Budi',
          muazin: 'Pak Hasan',
          bilal: '',
          topic: 'Amanah Harta',
          notes: 'RAHASIA-JADWAL-INTERNAL',
          updatedByUserId: 'u1',
          updatedAt: '2026-12-18T00:00:00.000Z',
        },
      ],
      studies: [
        {
          id: 'st-1',
          masjidId: 'm1',
          title: 'Kajian Subuh',
          dayOfWeek: 0,
          startTime: '05:30',
          speaker: 'Ust. Ali',
          location: 'Ruang Utama',
          isActive: true,
          notes: 'RAHASIA-KAJIAN-INTERNAL',
          updatedAt: '2026-12-18T00:00:00.000Z',
        },
        {
          id: 'st-2',
          masjidId: 'm1',
          title: 'KAJIAN-NONAKTIF',
          dayOfWeek: 2,
          startTime: '19:30',
          speaker: 'Ust. Nonaktif',
          location: '',
          isActive: false,
          notes: '',
          updatedAt: '2026-12-18T00:00:00.000Z',
        },
      ],
      announcements: [
        {
          id: 'an-1',
          masjidId: 'm1',
          title: 'Kerja Bakti',
          body: 'Hadir pukul 07.00 WIB.',
          startsAt: '2026-12-15',
          endsAt: '2026-12-20',
          showOnPublic: true,
          showOnTv: true,
          createdByUserId: 'u1',
          createdAt: '2026-12-15T00:00:00.000Z',
        },
        {
          id: 'an-2',
          masjidId: 'm1',
          title: 'PENGUMUMAN-INTERNAL',
          body: 'Rapat pengurus internal',
          startsAt: '2026-12-15',
          endsAt: null,
          showOnPublic: false,
          showOnTv: false,
          createdByUserId: 'u1',
          createdAt: '2026-12-15T00:00:00.000Z',
        },
        {
          id: 'an-3',
          masjidId: 'm1',
          title: 'PENGUMUMAN-KADALUARSA',
          body: 'Sudah lewat',
          startsAt: '2026-12-01',
          endsAt: '2026-12-17',
          showOnPublic: true,
          showOnTv: true,
          createdByUserId: 'u1',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      today: '2026-12-18',
      origin: 'https://masjid.test',
    });

    expect(text).toContain('Masjid Al-Ikhlas (Bekasi)');
    expect(text).toContain('Rp1.400.000');
    expect(text).toContain('Khatib: Ust. Ahmad');
    expect(text).toContain('Imam: Ust. Budi');
    expect(text).toContain('Ahad 05:30: Kajian Subuh');
    expect(text).toContain('Kerja Bakti');
    expect(text).toContain('https://masjid.test/m/masjid-al-ikhlas');

    expect(text).not.toContain('RAHASIA-JADWAL-INTERNAL');
    expect(text).not.toContain('RAHASIA-KAJIAN-INTERNAL');
    expect(text).not.toContain('KAJIAN-NONAKTIF');
    expect(text).not.toContain('PENGUMUMAN-INTERNAL');
    expect(text).not.toContain('PENGUMUMAN-KADALUARSA');
    expect(text).not.toContain('Dana:');
    expect(text).not.toContain('Akun:');
    expect(text).not.toContain('—');

    const scopedText = buildCombinedFridayWaText({
      masjid: {
        name: 'Masjid Al-Ikhlas',
        city: 'Bekasi',
        slug: 'masjid-al-ikhlas',
        timeZone: 'Asia/Jakarta',
        publicEnabled: true,
      },
      report: {
        period: { from: '2026-12-12', to: '2026-12-18' },
        summary: {
          openingBalance: 200_000,
          openingMovements: 0,
          adjustments: 0,
          income: 100_000,
          expense: 0,
          transferIn: 0,
          transferOut: 0,
          closingBalance: 300_000,
        },
        issuedAt: '2026-12-18T04:00:00.000Z',
      },
      fundLabel: 'Pembangunan',
      accountLabel: 'Bank BSI',
      fridaySchedules: [],
      studies: [],
      announcements: [],
      today: '2026-12-18',
      origin: 'https://masjid.test',
    });
    expect(scopedText).toContain('Dana: Pembangunan');
    expect(scopedText).toContain('Akun: Bank BSI');
    expect(scopedText).not.toContain('—');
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

  test('persists theme preference safely, preserves it across masjid cache clears, and validates TV snapshots without secrets', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(readThemePreference()).toBe('system');
    expect(writeThemePreference('dark')).toBe(false);
    expect(readTvSnapshot('masjid-al-ikhlas')).toBeNull();

    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);

    expect(readThemePreference()).toBe('system');
    storage.setItem('masjid-lokal:v2:theme-preference', 'neon-invalid');
    expect(readThemePreference()).toBe('system');

    expect(writeThemePreference('dark')).toBe(true);
    expect(readThemePreference()).toBe('dark');
    expect(writeThemePreference('light')).toBe(true);
    expect(readThemePreference()).toBe('light');
    expect(writeThemePreference('invalid' as unknown as ThemePreference)).toBe(false);
    expect(readThemePreference()).toBe('light');

    const sampleTv: PublicTvDto = {
      masjid: {
        snapshotId: 'a'.repeat(64), currency: 'USD',
        slug: 'masjid-al-ikhlas',
        name: 'Masjid Al-Ikhlas',
        city: 'Sleman',
        address: 'Jl. Damai 1',
        timeZone: 'Asia/Jakarta',
        fridayWeekMode: 'sat_fri',
        logoDataUrl: null,
        qrisDataUrl: null,
        qrisLabel: '',
      },
      settings: {
        latitude: -7.7,
        longitude: 110.3,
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
        showQris: false,
        theme: 'dark_emerald',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
      cash: null,
      targets: [],
      fridaySchedules: [],
      regularStudies: [],
      announcements: [],
      seasonal: null,
      generatedAt: '2026-12-18T04:00:00.000Z',
    };

    expect(writeTvSnapshot('', sampleTv)).toBe(false);
    expect(writeTvSnapshot('masjid-al-ikhlas', sampleTv)).toBe(true);
    const loadedTv = readTvSnapshot('masjid-al-ikhlas');
    expect(loadedTv?.data.masjid.name).toBe('Masjid Al-Ikhlas');
    const reassigned = {...sampleTv, masjid:{...sampleTv.masjid, snapshotId:'b'.repeat(64), currency:'SAR' as const}};
    expect(writeTvSnapshot('masjid-al-ikhlas', reassigned)).toBe(true);
    expect(readTvSnapshot('masjid-al-ikhlas')?.data.masjid.currency).toBe('SAR');
    expect(writeTvSnapshot('another', reassigned)).toBe(false);
    const key = 'masjid-lokal:v2:cache:money2:SAR:tv:masjid-al-ikhlas:'+'b'.repeat(64);
    storage.setItem(key, (storage.getItem(key) ?? '').replace('SAR','USD'));
    expect(readTvSnapshot('masjid-al-ikhlas')).toBeNull();

    expect(
      writeTvSnapshot('masjid-al-ikhlas', {
        ...sampleTv,
        token: 'leak',
      } as unknown as PublicTvDto),
    ).toBe(false);

    clearMasjidReadCache();
    expect(readTvSnapshot('masjid-al-ikhlas')).toBeNull();
    expect(readThemePreference()).toBe('light');

    vi.stubGlobal('localStorage', createMemoryStorage({ throwOnSet: true, throwOnGet: true }));
    expect(readThemePreference()).toBe('system');
    expect(writeThemePreference('dark')).toBe(false);
    expect(readTvSnapshot('masjid-al-ikhlas')).toBeNull();
    expect(writeTvSnapshot('masjid-al-ikhlas', sampleTv)).toBe(false);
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
    const delayed = loadMasjidWorkspace('delayed', {client:{
      getLedger: () => Promise.resolve({ok:true, data:cachedLedger}),
      listTargets: () => Promise.resolve({ok:true, data:[]}),
    }});
    selectCurrency('MYR');
    await delayed;
    expect(readReadCache('ledger:delayed')).toBeNull();
    selectCurrency('IDR');
    expect(readReadCache('ledger:delayed')).not.toBeNull();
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
  test('parses /, /m/:slug, /tv/:slug, and /gabung/:token cleanly', () => {
    expect(parseAppLocation('/')).toEqual({ kind: 'app' });
    expect(parseAppLocation('/m/masjid-al-ikhlas')).toEqual({
      kind: 'public',
      slug: 'masjid-al-ikhlas',
    });
    expect(parseAppLocation('/m/masjid-al-ikhlas/')).toEqual({
      kind: 'public',
      slug: 'masjid-al-ikhlas',
    });
    expect(parseAppLocation('/tv/masjid-al-ikhlas')).toEqual({
      kind: 'tv',
      slug: 'masjid-al-ikhlas',
    });
    expect(parseAppLocation('/tv/masjid-al-ikhlas/')).toEqual({
      kind: 'tv',
      slug: 'masjid-al-ikhlas',
    });
    expect(parseAppLocation('/tv/')).toEqual({ kind: 'app' });
    expect(parseAppLocation('/tv/nested/path')).toEqual({ kind: 'app' });
    expect(parseAppLocation('/gabung/tok-123-abc')).toEqual({
      kind: 'invite',
      token: 'tok-123-abc',
    });
    expect(parseAppLocation('/unknown/nested/path')).toEqual({ kind: 'app' });
  });

  test('resolves and applies theme preference to document dataset.theme, theme-color meta, and system media listener', () => {
    expect(resolveThemePreference('light', true)).toBe('light');
    expect(resolveThemePreference('dark', false)).toBe('dark');
    expect(resolveThemePreference('system', true)).toBe('dark');
    expect(resolveThemePreference('system', false)).toBe('light');

    const listeners = new Set<() => void>();
    const fakeMediaQuery = {
      matches: false,
      addEventListener: (_event: string, cb: () => void) => {
        listeners.add(cb);
      },
      removeEventListener: (_event: string, cb: () => void) => {
        listeners.delete(cb);
      },
    };
    const metaEl = {
      attrs: new Map<string, string>([['content', '#F6F5F3']]),
      getAttribute(name: string) {
        return this.attrs.get(name) ?? null;
      },
      setAttribute(name: string, val: string) {
        this.attrs.set(name, val);
      },
    };
    const fakeDocument = {
      documentElement: { dataset: {} as { theme?: string } },
      querySelector: (selector: string) =>
        selector === 'meta[name="theme-color"]' ? metaEl : null,
    };
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', {
      matchMedia: () => fakeMediaQuery,
    });

    const cleanupDark = applyThemePreference('dark');
    expect(fakeDocument.documentElement.dataset.theme).toBe('dark');
    expect(metaEl.getAttribute('content')).toBe('#101412');
    cleanupDark();

    const cleanupSystem = applyThemePreference('system');
    expect(fakeDocument.documentElement.dataset.theme).toBe('light');
    expect(metaEl.getAttribute('content')).toBe('#F6F5F3');
    expect(listeners.size).toBe(1);

    fakeMediaQuery.matches = true;
    for (const cb of listeners) cb();
    expect(fakeDocument.documentElement.dataset.theme).toBe('dark');
    expect(metaEl.getAttribute('content')).toBe('#101412');

    cleanupSystem();
    expect(listeners.size).toBe(0);
  });

  test('slugifies mosque names safely', () => {
    expect(slugifyMasjidName('Masjid Al-Ikhlas Bekasi!')).toBe('masjid-al-ikhlas-bekasi');
    expect(slugifyMasjidName('  Musala   An-Nur 02  ')).toBe('musala-an-nur-02');
  });

  test('src/client and entry HTML/manifest contain zero inline styles, zero em-dashes, and zero sessionStorage', () => {
    const files = [
      ...walkFiles(resolve('src/client')),
      ...walkFiles(resolve('src/pages')),
      ...walkFiles(resolve('src/layouts')),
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
  test('public/boot.js reads the same last-masjid key as read-cache.ts and only sets data-returning', () => {
    const boot = readFileSync(resolve('public/boot.js'), 'utf8');
    expect(boot).toContain(`getItem('${LAST_MASJID_KEY}')`);
    expect(boot).toContain("setAttribute('data-returning', '1')");
    expect(boot).not.toContain('—');
    expect(boot).not.toContain('sessionStorage');
    expect(boot).not.toContain('setItem');
  });
});
