import { describe, expect, test } from 'vitest';
import {
  buildCreateMustahikPayload,
  buildCreateQurbanAnimalPayload,
  buildCreateQurbanParticipantPayload,
  buildCreateZakatDistPayload,
  buildUpdateMustahikPayload,
  buildUpdateQurbanAnimalPayload,
  buildUpdateQurbanParticipantPayload,
  buildUpdateZakatDistPayload,
  canAddParticipantToAnimal,
  classifySeasonalMutationError,
  computeStandardFitrahTexts,
  emptyQurbanAnimalForm,
  emptyQurbanDistributionForm,
  emptyQurbanParticipantForm,
  emptyQurbanPeriodForm,
  emptyZakatDistributionForm,
  emptyZakatMustahikForm,
  emptyZakatPeriodForm,
  emptyZakatReceiptForm,
  formatGramsInputFromInt,
  formatZakatMoneyAndRice,
  isAnimalFull,
  mapSeasonalFieldErrors,
  qurbanAnimalBadgeClass,
  qurbanPaymentBadgeClass,
  resolveScopedSnapshotView,
  resolveSelectedPeriodId,
  seasonalPeriodBadgeClass,
  seasonalPeriodStatusLabel,
  shouldKeepReceiptCommandId,
  validateQurbanAnimalForm,
  validateQurbanDistributionForm,
  validateQurbanParticipantForm,
  validateQurbanPeriodForm,
  validateZakatDistributionForm,
  validateZakatMustahikForm,
  validateZakatPeriodForm,
  validateZakatReceiptForm,
  zakatDistBadgeClass,
  zakatDistributionFormFromItem,
  zakatMustahikFormFromItem,
} from '../../src/client/features/seasonal/seasonal-helpers';
import type { QurbanAnimalWithParticipantsDto } from '../../src/client/api/client';
import type {
  QurbanParticipantDto,
  ZakatDistributionDto,
  ZakatMustahikDto,
} from '../../src/shared/contracts';

describe('Wave 3 seasonal UI helpers (Task 5)', () => {
  test('formats combined money/rice, integer grams input, and status labels/badges without em-dash', () => {
    expect(formatGramsInputFromInt(2500)).toBe('2,5');
    expect(formatGramsInputFromInt(2800)).toBe('2,8');
    expect(formatGramsInputFromInt(3000)).toBe('3');
    expect(formatGramsInputFromInt(0)).toBe('0');

    expect(formatZakatMoneyAndRice(180_000, 0)).toBe('Rp180.000');
    expect(formatZakatMoneyAndRice(0, 2800)).toBe('2,8 kg');
    expect(formatZakatMoneyAndRice(100_000, 2500)).toBe('Rp100.000 + 2,5 kg');
    expect(formatZakatMoneyAndRice(0, 0)).toBe('Rp0');

    expect(seasonalPeriodStatusLabel('open')).toBe('Periode Dibuka');
    expect(seasonalPeriodStatusLabel('closed')).toBe('Periode Ditutup');
    expect(seasonalPeriodBadgeClass('open')).toContain('entry-badge-primary');
    expect(seasonalPeriodBadgeClass('closed')).toContain('entry-badge-neutral');

    expect(zakatDistBadgeClass('distributed')).toContain('entry-badge-primary');
    expect(zakatDistBadgeClass('planned')).toContain('entry-badge-warning');

    expect(qurbanAnimalBadgeClass('open')).toContain('entry-badge-primary');
    expect(qurbanAnimalBadgeClass('full')).toContain('entry-badge-warning');
    expect(qurbanAnimalBadgeClass('slaughtered')).toContain('entry-badge-neutral');
    expect(qurbanAnimalBadgeClass('distributed')).toContain('entry-badge-primary');

    expect(qurbanPaymentBadgeClass('paid')).toContain('entry-badge-primary');
    expect(qurbanPaymentBadgeClass('partial')).toContain('entry-badge-warning');
    expect(qurbanPaymentBadgeClass('unpaid')).toContain('entry-badge-danger');
  });

  test('validates Zakat period form and converts decimal kg fitrah rate to exact integer grams', () => {
    const valid = validateZakatPeriodForm({
      ...emptyZakatPeriodForm('2027-03-10'),
      title: ' Ramadhan 1448H ',
      year: '2027',
      fitrahMoneyText: '45.000',
      fitrahRiceKgText: '2.8',
    });
    expect(valid).toEqual({
      ok: true,
      value: {
        title: 'Ramadhan 1448H',
        year: 2027,
        fitrahMoneyPerPerson: 45_000,
        fitrahRiceGramsPerPerson: 2800,
      },
    });

    const invalid = validateZakatPeriodForm({
      title: ' ',
      year: '1999',
      fitrahMoneyText: '',
      fitrahRiceKgText: '2.5555',
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.fieldErrors.title).toBeTruthy();
      expect(invalid.fieldErrors.year).toBeTruthy();
      expect(invalid.fieldErrors.fitrahMoneyText).toBeTruthy();
      expect(invalid.fieldErrors.fitrahRiceKgText).toBeTruthy();
      expect(invalid.message).not.toContain('\u2014');
    }
  });

  test('validates Zakat receipt form with money/rice/both modes, exact grams, and commandId error rule', () => {
    expect(shouldKeepReceiptCommandId('NETWORK_ERROR')).toBe(true);
    expect(shouldKeepReceiptCommandId('VALIDATION_ERROR')).toBe(false);
    expect(shouldKeepReceiptCommandId('PERIOD_CLOSED')).toBe(false);
    expect(shouldKeepReceiptCommandId('DUPLICATE_COMMAND')).toBe(false);

    const cmdId = '11111111-1111-4111-8111-111111111111';
    expect(
      computeStandardFitrahTexts(
        { fitrahMoneyPerPerson: 45_000, fitrahRiceGramsPerPerson: 2800 },
        '3',
      ),
    ).toEqual({
      moneyText: '135.000',
      riceKgText: '8,4',
    });
    expect(
      computeStandardFitrahTexts(
        { fitrahMoneyPerPerson: 45_000, fitrahRiceGramsPerPerson: 2500 },
        '0',
      ),
    ).toBeNull();

    const bothValid = validateZakatReceiptForm(
      {
        ...emptyZakatReceiptForm('2027-03-20'),
        kind: 'fitrah',
        muzakiName: ' Bapak Ahmad ',
        soulCount: '4',
        paymentForm: 'both',
        moneyText: '180.000',
        riceKgText: '2.8',
        note: ' Sekeluarga ',
      },
      'zp-1',
      cmdId,
    );
    expect(bothValid).toEqual({
      ok: true,
      value: {
        periodId: 'zp-1',
        commandId: cmdId,
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'Bapak Ahmad',
        soulCount: 4,
        moneyAmount: 180_000,
        riceGrams: 2800,
        note: 'Sekeluarga',
      },
    });

    const riceOnly = validateZakatReceiptForm(
      {
        ...emptyZakatReceiptForm('2027-03-20'),
        kind: 'fitrah',
        muzakiName: 'Ibu Sari',
        soulCount: '1',
        paymentForm: 'rice',
        moneyText: '999.000',
        riceKgText: '2,5',
      },
      'zp-1',
      cmdId,
    );
    expect(riceOnly).toEqual({
      ok: true,
      value: {
        periodId: 'zp-1',
        commandId: cmdId,
        date: '2027-03-20',
        kind: 'fitrah',
        muzakiName: 'Ibu Sari',
        soulCount: 1,
        moneyAmount: 0,
        riceGrams: 2500,
      },
    });

    const zeroBoth = validateZakatReceiptForm(
      {
        ...emptyZakatReceiptForm('2027-03-20'),
        muzakiName: 'Warga',
        paymentForm: 'both',
        moneyText: '0',
        riceKgText: '0',
      },
      'zp-1',
      cmdId,
    );
    expect(zeroBoth.ok).toBe(false);
    if (!zeroBoth.ok) {
      expect(zeroBoth.fieldErrors.moneyText).toBeTruthy();
      expect(zeroBoth.fieldErrors.riceKgText).toBeTruthy();
    }
  });

  test('validates Zakat mustahik and distribution forms and produces minimal patches', () => {
    const mustahikValid = validateZakatMustahikForm({
      ...emptyZakatMustahikForm(),
      name: ' Ibu Aminah ',
      asnaf: 'miskin',
      area: ' RT 03 ',
      priorityNote: ' Lansia ',
    });
    expect(mustahikValid.ok).toBe(true);
    if (!mustahikValid.ok) return;
    expect(buildCreateMustahikPayload('zp-1', mustahikValid.value)).toEqual({
      periodId: 'zp-1',
      name: 'Ibu Aminah',
      asnaf: 'miskin',
      area: 'RT 03',
      priorityNote: 'Lansia',
    });

    const originalMustahik: ZakatMustahikDto = {
      id: 'zm-1',
      masjidId: 'm-1',
      periodId: 'zp-1',
      name: 'Ibu Aminah',
      asnaf: 'miskin',
      area: 'RT 03',
      priorityNote: '',
      createdAt: '2027-03-20T00:00:00.000Z',
    };
    const unchangedM = validateZakatMustahikForm(zakatMustahikFormFromItem(originalMustahik));
    expect(unchangedM.ok).toBe(true);
    if (!unchangedM.ok) return;
    expect(buildUpdateMustahikPayload(originalMustahik, unchangedM.value)).toEqual({});

    const editedM = validateZakatMustahikForm({
      ...zakatMustahikFormFromItem(originalMustahik),
      asnaf: 'fakir',
      area: '',
    });
    expect(editedM.ok).toBe(true);
    if (!editedM.ok) return;
    expect(buildUpdateMustahikPayload(originalMustahik, editedM.value)).toEqual({
      asnaf: 'fakir',
      area: '',
    });

    const distValid = validateZakatDistributionForm({
      ...emptyZakatDistributionForm('2027-03-21', 'zm-1'),
      paymentForm: 'rice',
      riceKgText: '2.8',
      status: 'planned',
    });
    expect(distValid.ok).toBe(true);
    if (!distValid.ok) return;
    expect(buildCreateZakatDistPayload('zp-1', distValid.value)).toEqual({
      periodId: 'zp-1',
      mustahikId: 'zm-1',
      date: '2027-03-21',
      moneyAmount: 0,
      riceGrams: 2800,
      status: 'planned',
    });

    const origDist: ZakatDistributionDto = {
      id: 'zd-1',
      masjidId: 'm-1',
      periodId: 'zp-1',
      mustahikId: 'zm-1',
      date: '2027-03-21',
      moneyAmount: 100_000,
      riceGrams: 2800,
      status: 'planned',
      distributedAt: null,
      actorUserId: 'u-1',
    };
    const distFromItem = zakatDistributionFormFromItem(origDist);
    expect(distFromItem.paymentForm).toBe('both');
    expect(distFromItem.moneyText).toBe('100.000');
    expect(distFromItem.riceKgText).toBe('2,8');

    const unchangedDist = validateZakatDistributionForm(distFromItem);
    expect(unchangedDist.ok).toBe(true);
    if (!unchangedDist.ok) return;
    expect(buildUpdateZakatDistPayload(origDist, unchangedDist.value)).toEqual({});
  });

  test('validates Kurban period, animal species caps, participant defaults, share guards, and meat distributions', () => {
    const qpValid = validateQurbanPeriodForm({
      ...emptyQurbanPeriodForm('2027-05-10'),
      title: ' Iduladha 1448H ',
    });
    expect(qpValid).toEqual({
      ok: true,
      value: { title: 'Iduladha 1448H', year: 2027 },
    });

    const cowInvalid = validateQurbanAnimalForm({
      ...emptyQurbanAnimalForm(),
      code: 'SAPI-01',
      species: 'cow',
      maxShares: '8',
    });
    expect(cowInvalid.ok).toBe(false);
    if (!cowInvalid.ok) {
      expect(cowInvalid.fieldErrors.maxShares).toBeTruthy();
    }

    const goatInvalid = validateQurbanAnimalForm({
      ...emptyQurbanAnimalForm(),
      code: 'KMB-01',
      species: 'goat',
      maxShares: '2',
    });
    expect(goatInvalid.ok).toBe(false);

    const cowValid = validateQurbanAnimalForm({
      ...emptyQurbanAnimalForm(),
      code: ' SAPI-01 ',
      species: 'cow',
      maxShares: '7',
      pricePerShareText: '3.000.000',
      notes: ' Limosin ',
    });
    expect(cowValid.ok).toBe(true);
    if (!cowValid.ok) return;
    expect(buildCreateQurbanAnimalPayload('qp-1', cowValid.value)).toEqual({
      periodId: 'qp-1',
      code: 'SAPI-01',
      species: 'cow',
      maxShares: 7,
      pricePerShare: 3_000_000,
      notes: 'Limosin',
    });
    expect(
      buildUpdateQurbanAnimalPayload(
        {
          id: 'qa-1',
          masjidId: 'm-1',
          periodId: 'qp-1',
          code: 'SAPI-01',
          species: 'cow',
          maxShares: 7,
          pricePerShare: 3_000_000,
          status: 'open',
          notes: 'Limosin',
        },
        cowValid.value,
      ),
    ).toEqual({});

    const openCow: QurbanAnimalWithParticipantsDto = {
      id: 'qa-1',
      masjidId: 'm-1',
      periodId: 'qp-1',
      code: 'SAPI-01',
      species: 'cow',
      maxShares: 7,
      pricePerShare: 3_000_000,
      status: 'open',
      notes: '',
      participantCount: 6,
      participants: [],
    };
    expect(isAnimalFull(openCow)).toBe(false);
    expect(canAddParticipantToAnimal(openCow, 'open')).toBe(true);
    expect(canAddParticipantToAnimal(openCow, 'closed')).toBe(false);

    const fullCow: QurbanAnimalWithParticipantsDto = {
      ...openCow,
      status: 'full',
      participantCount: 7,
    };
    expect(isAnimalFull(fullCow)).toBe(true);
    expect(canAddParticipantToAnimal(fullCow, 'open')).toBe(false);

    const slaughteredCow: QurbanAnimalWithParticipantsDto = {
      ...openCow,
      status: 'slaughtered',
      participantCount: 5,
    };
    expect(canAddParticipantToAnimal(slaughteredCow, 'open')).toBe(false);

    const defaultPartForm = emptyQurbanParticipantForm('qa-1');
    expect(defaultPartForm.paidAmountText).toBe('0');
    expect(defaultPartForm.paymentStatus).toBe('unpaid');

    const partValid = validateQurbanParticipantForm({
      ...defaultPartForm,
      participantName: ' Bapak Budi ',
      onBehalfOf: ' Keluarga ',
      paidAmountText: '3.000.000',
      paymentStatus: 'paid',
    });
    expect(partValid.ok).toBe(true);
    if (!partValid.ok) return;
    expect(buildCreateQurbanParticipantPayload(partValid.value)).toEqual({
      animalId: 'qa-1',
      participantName: 'Bapak Budi',
      onBehalfOf: 'Keluarga',
      paidAmount: 3_000_000,
      paymentStatus: 'paid',
    });

    const origPart: QurbanParticipantDto = {
      id: 'qp-part-1',
      masjidId: 'm-1',
      animalId: 'qa-1',
      participantName: 'Bapak Budi',
      onBehalfOf: 'Keluarga',
      paidAmount: 3_000_000,
      paymentStatus: 'paid',
      createdAt: '2027-05-10T00:00:00.000Z',
    };
    expect(buildUpdateQurbanParticipantPayload(origPart, partValid.value)).toEqual({});

    const qDistValid = validateQurbanDistributionForm(
      {
        ...emptyQurbanDistributionForm('2027-05-18'),
        recipientGroup: ' Warga RT 02 ',
        packetCount: '40',
        note: ' Siang hari ',
      },
      'qp-1',
    );
    expect(qDistValid).toEqual({
      ok: true,
      value: {
        periodId: 'qp-1',
        recipientGroup: 'Warga RT 02',
        packetCount: 40,
        distributedAt: '2027-05-18',
        note: 'Siang hari',
      },
    });
  });

  test('resolves period selection and remaps Worker seasonal fieldErrors cleanly', () => {
    const periods = [
      { id: 'p-closed', status: 'closed' as const },
      { id: 'p-open', status: 'open' as const },
    ];
    expect(resolveSelectedPeriodId(periods, null)).toBe('p-open');
    expect(resolveSelectedPeriodId(periods, 'p-closed')).toBe('p-closed');
    expect(resolveSelectedPeriodId(periods, 'missing')).toBe('p-open');
    expect(resolveSelectedPeriodId([{ id: 'p-1', status: 'closed' }], null)).toBe('p-1');
    expect(resolveSelectedPeriodId([], null)).toBeNull();

    expect(
      mapSeasonalFieldErrors({
        moneyAmount: 'Isi uang',
        riceGrams: 'Isi beras',
        fitrahMoneyPerPerson: 'Isi tarif',
        fitrahRiceGramsPerPerson: 'Isi takaran',
        pricePerShare: 'Isi iuran',
        paidAmount: 'Isi setoran',
        muzakiName: 'Wajib diisi',
      }),
    ).toEqual({
      moneyText: 'Isi uang',
      riceKgText: 'Isi beras',
      fitrahMoneyText: 'Isi tarif',
      fitrahRiceKgText: 'Isi takaran',
      pricePerShareText: 'Isi iuran',
      paidAmountText: 'Isi setoran',
      muzakiName: 'Wajib diisi',
    });
  });

  test('resolveScopedSnapshotView preserves last ready periods/detail across background refreshes and resets cleanly on masjid or period switches', () => {
    const periodsSnapshot = [
      { id: 'zp-1', status: 'open' as const },
      { id: 'zp-2', status: 'closed' as const },
    ];
    const detailSnapshot = { count: 4 };

    // Initial load: no snapshot yet
    expect(
      resolveScopedSnapshotView({
        scopeKey: 'm-1',
        activeState: null,
        lastReady: null,
      }),
    ).toEqual({
      readyData: null,
      isInitialLoading: true,
      isRefreshing: false,
      errorMessage: null,
    });

    // Null scope (e.g. no activePeriodId yet): stays empty and not loading
    expect(
      resolveScopedSnapshotView({
        scopeKey: null,
        activeState: null,
        lastReady: { scopeKey: 'm-1:zp-1', data: detailSnapshot },
      }),
    ).toEqual({
      readyData: null,
      isInitialLoading: false,
      isRefreshing: false,
      errorMessage: null,
    });

    // Background refresh tick for same masjid: retains periods snapshot & keeps activePeriodId stable
    const refreshingPeriods = resolveScopedSnapshotView({
      scopeKey: 'm-1',
      activeState: null,
      lastReady: { scopeKey: 'm-1', data: periodsSnapshot },
    });
    expect(refreshingPeriods).toEqual({
      readyData: periodsSnapshot,
      isInitialLoading: false,
      isRefreshing: true,
      errorMessage: null,
    });
    expect(resolveSelectedPeriodId(refreshingPeriods.readyData ?? [], 'zp-1')).toBe('zp-1');

    // Background refresh tick for same masjid + period detail: retains detail snapshot (no DOM unmount)
    expect(
      resolveScopedSnapshotView({
        scopeKey: 'm-1:zp-1',
        activeState: null,
        lastReady: { scopeKey: 'm-1:zp-1', data: detailSnapshot },
      }),
    ).toEqual({
      readyData: detailSnapshot,
      isInitialLoading: false,
      isRefreshing: true,
      errorMessage: null,
    });

    // Switching masjidId resets periods snapshot cleanly (no cross-tenant bleed)
    expect(
      resolveScopedSnapshotView({
        scopeKey: 'm-2',
        activeState: null,
        lastReady: { scopeKey: 'm-1', data: periodsSnapshot },
      }),
    ).toEqual({
      readyData: null,
      isInitialLoading: true,
      isRefreshing: false,
      errorMessage: null,
    });

    // Switching activePeriodId resets detail snapshot cleanly (no cross-period bleed)
    expect(
      resolveScopedSnapshotView({
        scopeKey: 'm-1:zp-2',
        activeState: null,
        lastReady: { scopeKey: 'm-1:zp-1', data: detailSnapshot },
      }),
    ).toEqual({
      readyData: null,
      isInitialLoading: true,
      isRefreshing: false,
      errorMessage: null,
    });

    // Initial error without snapshot
    expect(
      resolveScopedSnapshotView({
        scopeKey: 'm-1',
        activeState: { key: 'm-1:zp:0', status: 'error', errorMessage: 'Gagal memuat periode.' },
        lastReady: null,
      }),
    ).toEqual({
      readyData: null,
      isInitialLoading: false,
      isRefreshing: false,
      errorMessage: 'Gagal memuat periode.',
    });

    // Transient background refresh error keeps existing snapshot mounted while exposing errorMessage
    expect(
      resolveScopedSnapshotView({
        scopeKey: 'm-1:zp-1',
        activeState: { key: 'm-1:zd:zp-1:1', status: 'error', errorMessage: 'Koneksi terputus.' },
        lastReady: { scopeKey: 'm-1:zp-1', data: detailSnapshot },
      }),
    ).toEqual({
      readyData: detailSnapshot,
      isInitialLoading: false,
      isRefreshing: false,
      errorMessage: 'Koneksi terputus.',
    });

    // Fresh ready state supersedes prior lastReady
    const nextDetail = { count: 5 };
    expect(
      resolveScopedSnapshotView({
        scopeKey: 'm-1:zp-1',
        activeState: { key: 'm-1:zd:zp-1:2', status: 'ready', data: nextDetail },
        lastReady: { scopeKey: 'm-1:zp-1', data: detailSnapshot },
      }),
    ).toEqual({
      readyData: nextDetail,
      isInitialLoading: false,
      isRefreshing: false,
      errorMessage: null,
    });
  });

  test('classifySeasonalMutationError promotes PERIOD_CLOSED to banner, closes forms, refreshes, and preserves ANIMAL_FULL/NETWORK_ERROR semantics', () => {
    // 409 PERIOD_CLOSED from open item form (or over-distribution confirm with open form)
    expect(
      classifySeasonalMutationError(
        {
          code: 'PERIOD_CLOSED',
          message: 'Periode zakat sudah ditutup oleh pengurus lain.',
        },
        { hasOpenForm: true },
      ),
    ).toEqual({
      target: 'banner',
      bannerMessage: 'Periode zakat sudah ditutup oleh pengurus lain.',
      formAlert: null,
      formFieldErrors: {},
      closeItemForms: true,
      shouldRefresh: true,
      keepReceiptCommandId: false,
    });

    // 409 PERIOD_CLOSED from inline/quick action or over-distribution confirm without open form
    expect(
      classifySeasonalMutationError(
        {
          code: 'PERIOD_CLOSED',
          message: 'Periode kurban sudah ditutup.',
        },
        { hasOpenForm: false },
      ),
    ).toEqual({
      target: 'banner',
      bannerMessage: 'Periode kurban sudah ditutup.',
      formAlert: null,
      formFieldErrors: {},
      closeItemForms: true,
      shouldRefresh: true,
      keepReceiptCommandId: false,
    });

    // 409 ANIMAL_FULL keeps open participant form alive with local alert while refreshing quotas in background
    expect(
      classifySeasonalMutationError(
        {
          code: 'ANIMAL_FULL',
          message: 'Kuota hewan kurban ini sudah penuh.',
        },
        { hasOpenForm: true },
      ),
    ).toEqual({
      target: 'form',
      bannerMessage: null,
      formAlert: 'Kuota hewan kurban ini sudah penuh.',
      formFieldErrors: {},
      closeItemForms: false,
      shouldRefresh: true,
      keepReceiptCommandId: false,
    });

    // NETWORK_ERROR in receipt form preserves idempotent commandId and stays in form
    expect(
      classifySeasonalMutationError(
        {
          code: 'NETWORK_ERROR',
          message: 'Koneksi bermasalah. Coba kirim ulang.',
        },
        { hasOpenForm: true },
      ),
    ).toEqual({
      target: 'form',
      bannerMessage: null,
      formAlert: 'Koneksi bermasalah. Coba kirim ulang.',
      formFieldErrors: {},
      closeItemForms: false,
      shouldRefresh: false,
      keepReceiptCommandId: true,
    });

    // Validation error remaps API fieldErrors to local form field names
    expect(
      classifySeasonalMutationError(
        {
          code: 'VALIDATION_ERROR',
          message: 'Periksa isian.',
          fieldErrors: { moneyAmount: 'Nominal tidak valid', riceGrams: 'Berat tidak valid' },
        },
        { hasOpenForm: true },
      ),
    ).toEqual({
      target: 'form',
      bannerMessage: null,
      formAlert: 'Periksa isian.',
      formFieldErrors: { moneyText: 'Nominal tidak valid', riceKgText: 'Berat tidak valid' },
      closeItemForms: false,
      shouldRefresh: false,
      keepReceiptCommandId: false,
    });

    // Inline quick action error routes to banner and respects alwaysRefreshOnError
    expect(
      classifySeasonalMutationError(
        {
          code: 'CONFLICT',
          message: 'Status hewan gagal diperbarui.',
        },
        { hasOpenForm: false, alwaysRefreshOnError: true },
      ),
    ).toEqual({
      target: 'banner',
      bannerMessage: 'Status hewan gagal diperbarui.',
      formAlert: null,
      formFieldErrors: {},
      closeItemForms: false,
      shouldRefresh: true,
      keepReceiptCommandId: false,
    });
  });
});
