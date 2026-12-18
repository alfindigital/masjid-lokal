import { describe, expect, test } from 'vitest';
import type {
  AnnouncementDto,
  ApiResult,
  ErrorCode,
  FridayScheduleDto,
  InventoryItemDto,
  InventoryListResponseDto,
  InventoryLogDto,
  InventorySummaryDto,
  MasjidDto,
  MasjidExportDto,
  PublicQurbanAggregateDto,
  PublicSchedulesDto,
  PublicSeasonalAggregateDto,
  PublicSummaryDto,
  PublicTvDto,
  PublicZakatAggregateDto,
  QurbanAnimalDto,
  QurbanDistributionDto,
  QurbanParticipantDto,
  QurbanPeriodDto,
  QurbanSummaryDto,
  RegularStudyDto,
  TargetDto,
  TvSettingsDto,
  TvTheme,
  ZakatDistributionDto,
  ZakatMustahikDto,
  ZakatPeriodDto,
  ZakatReceiptDto,
  ZakatSummaryDto,
} from '../../src/shared/contracts';
import {
  canPerform,
  isRole,
  PERMISSIONS,
  permissionsForRole,
  ROLES,
  type Permission,
  type Role,
} from '../../src/shared/rbac';

describe('RBAC permission matrix (FR-02, TECH_SPEC §1.3, Wave 1-3)', () => {
  const EXPECTED: Record<Role, readonly Permission[]> = {
    admin: [
      'ledger:read',
      'ledger:write',
      'masters:write',
      'targets:write',
      'import:write',
      'export:read',
      'schedules:write',
      'inventory:write',
      'seasonal:write',
      'tv:write',
      'masjid:admin',
      'members:admin',
    ],
    treasurer: [
      'ledger:read',
      'ledger:write',
      'masters:write',
      'targets:write',
      'import:write',
      'export:read',
      'seasonal:write',
    ],
    secretary: ['ledger:read', 'schedules:write', 'inventory:write', 'seasonal:write', 'tv:write'],
    auditor: ['ledger:read', 'export:read'],
  };

  test('enforces the exact matrix across all 4 roles and all 12 permissions', () => {
    expect(ROLES).toEqual(['admin', 'treasurer', 'secretary', 'auditor']);
    expect(PERMISSIONS).toHaveLength(12);

    for (const role of ROLES) {
      const allowed = new Set(EXPECTED[role]);
      for (const permission of PERMISSIONS) {
        expect(canPerform(role, permission), `${role} -> ${permission}`).toBe(allowed.has(permission));
      }
      expect(new Set(permissionsForRole(role))).toEqual(allowed);
    }
  });

  test('auditor is strictly read/export only and cannot write anything including Wave 2 and Wave 3 modules', () => {
    expect(canPerform('auditor', 'ledger:read')).toBe(true);
    expect(canPerform('auditor', 'export:read')).toBe(true);
    expect(canPerform('auditor', 'ledger:write')).toBe(false);
    expect(canPerform('auditor', 'masters:write')).toBe(false);
    expect(canPerform('auditor', 'targets:write')).toBe(false);
    expect(canPerform('auditor', 'import:write')).toBe(false);
    expect(canPerform('auditor', 'schedules:write')).toBe(false);
    expect(canPerform('auditor', 'inventory:write')).toBe(false);
    expect(canPerform('auditor', 'seasonal:write')).toBe(false);
    expect(canPerform('auditor', 'tv:write')).toBe(false);
    expect(canPerform('auditor', 'masjid:admin')).toBe(false);
    expect(canPerform('auditor', 'members:admin')).toBe(false);
  });

  test('treasurer manages cash, targets, import/export, and seasonal (Wave 3), but not schedules, inventory, TV, masjid admin, or members', () => {
    expect(canPerform('treasurer', 'ledger:write')).toBe(true);
    expect(canPerform('treasurer', 'masters:write')).toBe(true);
    expect(canPerform('treasurer', 'targets:write')).toBe(true);
    expect(canPerform('treasurer', 'import:write')).toBe(true);
    expect(canPerform('treasurer', 'export:read')).toBe(true);
    expect(canPerform('treasurer', 'seasonal:write')).toBe(true);
    expect(canPerform('treasurer', 'schedules:write')).toBe(false);
    expect(canPerform('treasurer', 'inventory:write')).toBe(false);
    expect(canPerform('treasurer', 'tv:write')).toBe(false);
    expect(canPerform('treasurer', 'masjid:admin')).toBe(false);
    expect(canPerform('treasurer', 'members:admin')).toBe(false);
  });

  test('secretary manages schedules, inventory, seasonal, and TV (Wave 2-3) and reads ledger, but cannot export or mutate cash', () => {
    expect(canPerform('secretary', 'ledger:read')).toBe(true);
    expect(canPerform('secretary', 'schedules:write')).toBe(true);
    expect(canPerform('secretary', 'inventory:write')).toBe(true);
    expect(canPerform('secretary', 'seasonal:write')).toBe(true);
    expect(canPerform('secretary', 'tv:write')).toBe(true);
    expect(canPerform('secretary', 'export:read')).toBe(false);
    expect(canPerform('secretary', 'ledger:write')).toBe(false);
    expect(canPerform('secretary', 'masters:write')).toBe(false);
    expect(canPerform('secretary', 'targets:write')).toBe(false);
    expect(canPerform('secretary', 'import:write')).toBe(false);
    expect(canPerform('secretary', 'masjid:admin')).toBe(false);
    expect(canPerform('secretary', 'members:admin')).toBe(false);
  });

  test('isRole validates canonical role strings only', () => {
    expect(isRole('admin')).toBe(true);
    expect(isRole('treasurer')).toBe(true);
    expect(isRole('secretary')).toBe(true);
    expect(isRole('auditor')).toBe(true);
    expect(isRole('owner')).toBe(false);
    expect(isRole('ADMIN')).toBe(false);
    expect(isRole('')).toBe(false);
  });
});

describe('Shared v2 contracts shape check', () => {
  test('ApiResult, ErrorCode, MasjidDto, TargetDto, and PublicSummaryDto type-check cleanly', () => {
    const code: ErrorCode = 'STALE_REVISION';
    const failRes: ApiResult<MasjidDto> = {
      ok: false,
      error: { code, message: 'Data sudah berubah.', currentRevision: 6 },
    };
    const okTarget: ApiResult<TargetDto> = {
      ok: true,
      data: {
        id: '00000000-0000-4000-8000-000000000001',
        masjidId: '00000000-0000-4000-8000-000000000002',
        title: 'Renovasi Atap',
        description: 'Perbaikan atap sisi selatan',
        fundId: '00000000-0000-4000-8000-000000000003',
        categoryId: null,
        targetAmount: 25_000_000,
        startDate: '2026-10-01',
        endDate: null,
        isPublic: true,
        status: 'active',
        createdAt: '2026-10-01T00:00:00.000Z',
        progress: {
          collectedAmount: 10_000_000,
          targetAmount: 25_000_000,
          remainingAmount: 15_000_000,
          percent: 40,
          clampedPercent: 40,
          entryCount: 2,
          isReached: false,
        },
      },
    };
    const pubSchedules: PublicSchedulesDto = {
      fridaySchedules: [
        {
          id: 'fs-1',
          fridayDate: '2026-12-18',
          khatib: 'Ust. Ahmad',
          imam: 'Ust. Budi',
          muazin: 'Pak Hasan',
          bilal: '',
          topic: 'Akhlak Mulia',
        },
      ],
      regularStudies: [
        {
          id: 'rs-1',
          title: 'Tafsir Al-Quran',
          dayOfWeek: 0,
          startTime: '06:00',
          speaker: 'Ust. Ali',
          location: 'Ruang Utama',
        },
      ],
      announcements: [
        {
          id: 'an-1',
          title: 'Kerja Bakti',
          body: 'Ahad pagi jam 07.00 WIB.',
          startsAt: '2026-12-15',
          endsAt: '2026-12-20',
        },
      ],
    };
    const pub: PublicSummaryDto = {
      masjid: {
        slug: 'al-ikhlas',
        name: 'Masjid Al-Ikhlas',
        city: 'Bekasi',
        address: 'Jl. Melati No. 1',
        timeZone: 'Asia/Jakarta',
        fridayWeekMode: 'sat_fri',
        logoDataUrl: null,
        qrisDataUrl: null,
        qrisLabel: '',
      },
      cash: null,
      targets: [],
      schedules: pubSchedules,
      seasonal: null,
    };
    const friday: FridayScheduleDto = {
      id: 'fs-1',
      masjidId: 'm-1',
      fridayDate: '2026-12-18',
      khatib: 'Ust. Ahmad',
      imam: 'Ust. Budi',
      muazin: 'Pak Hasan',
      bilal: '',
      topic: 'Akhlak Mulia',
      notes: 'Catatan internal',
      updatedByUserId: 'u-1',
      updatedAt: '2026-12-17T08:00:00.000Z',
    };
    const study: RegularStudyDto = {
      id: 'rs-1',
      masjidId: 'm-1',
      title: 'Tafsir',
      dayOfWeek: 0,
      startTime: '06:00',
      speaker: 'Ust. Ali',
      location: 'Aula',
      isActive: true,
      notes: '',
      updatedAt: '2026-12-17T08:00:00.000Z',
    };
    const ann: AnnouncementDto = {
      id: 'an-1',
      masjidId: 'm-1',
      title: 'Kerja Bakti',
      body: 'Pagi',
      startsAt: '2026-12-15',
      endsAt: null,
      showOnPublic: true,
      showOnTv: true,
      createdByUserId: 'u-1',
      createdAt: '2026-12-17T08:00:00.000Z',
    };
    const invItem: InventoryItemDto = {
      id: 'inv-1',
      masjidId: 'm-1',
      code: 'INV-001',
      name: 'Sound System',
      category: 'Elektronik',
      quantity: 2,
      unit: 'unit',
      location: 'Ruang Utama',
      condition: 'good',
      acquiredYear: 2024,
      source: 'wakaf',
      notes: '',
      updatedAt: '2026-12-17T08:00:00.000Z',
    };
    const invLog: InventoryLogDto = {
      id: 'log-1',
      masjidId: 'm-1',
      itemId: 'inv-1',
      actorUserId: 'u-1',
      actorName: 'Sekretaris',
      action: 'create',
      deltaQty: 2,
      conditionAfter: 'good',
      note: 'Awal pencatatan',
      createdAt: '2026-12-17T08:00:00.000Z',
    };
    const invSummary: InventorySummaryDto = {
      totalTypes: 1,
      activeTypes: 1,
      totalActiveUnits: 2,
      byCondition: { good: 1, needs_repair: 0, damaged: 0, disposed: 0 },
      bySource: { wakaf: 1, beli: 0, hibah: 0 },
    };
    const invList: InventoryListResponseDto = {
      items: [invItem],
      summary: invSummary,
    };
    const exportSample: Pick<
      MasjidExportDto,
      'fridaySchedules' | 'regularStudies' | 'announcements' | 'inventoryItems' | 'inventoryLogs'
    > = {
      fridaySchedules: [friday],
      regularStudies: [study],
      announcements: [ann],
      inventoryItems: [invItem],
      inventoryLogs: [invLog],
    };

    expect(failRes.ok).toBe(false);
    expect(okTarget.ok).toBe(true);
    expect(pub.masjid.slug).toBe('al-ikhlas');
    expect(invList.summary.totalActiveUnits).toBe(2);
    expect(exportSample.inventoryLogs).toHaveLength(1);
  });

  test('Wave 3 seasonal, TV, public aggregate, and error code contracts type-check cleanly', () => {
    const wave3Codes: ErrorCode[] = [
      'ANIMAL_FULL',
      'OVER_DISTRIBUTION_CONFIRM_REQUIRED',
      'PERIOD_CLOSED',
    ];
    expect(wave3Codes).toHaveLength(3);

    const zakatPeriod: ZakatPeriodDto = {
      id: 'zp-1',
      masjidId: 'm-1',
      title: 'Ramadhan 1448H',
      year: 2027,
      fitrahMoneyPerPerson: 45_000,
      fitrahRiceGramsPerPerson: 2500,
      status: 'open',
      createdAt: '2027-03-01T00:00:00.000Z',
    };
    const zakatReceipt: ZakatReceiptDto = {
      id: 'zr-1',
      masjidId: 'm-1',
      periodId: 'zp-1',
      commandId: '11111111-1111-4111-8111-111111111111',
      date: '2027-03-20',
      kind: 'fitrah',
      muzakiName: 'Bapak Ahmad',
      soulCount: 4,
      moneyAmount: 0,
      riceGrams: 11_200,
      note: 'Fitrah keluarga',
      createdByUserId: 'u-1',
      createdAt: '2027-03-20T08:00:00.000Z',
    };
    const zakatMustahik: ZakatMustahikDto = {
      id: 'zm-1',
      masjidId: 'm-1',
      periodId: 'zp-1',
      name: 'Ibu Aminah',
      asnaf: 'fakir',
      area: 'RT 02',
      priorityNote: 'Lansia',
      createdAt: '2027-03-20T09:00:00.000Z',
    };
    const zakatDistribution: ZakatDistributionDto = {
      id: 'zd-1',
      masjidId: 'm-1',
      periodId: 'zp-1',
      mustahikId: 'zm-1',
      date: '2027-03-28',
      moneyAmount: 200_000,
      riceGrams: 5000,
      status: 'distributed',
      distributedAt: '2027-03-28T10:00:00.000Z',
      actorUserId: 'u-1',
    };
    const zakatSummary: ZakatSummaryDto = {
      collectedMoneyAmount: 500_000,
      collectedRiceGrams: 11_200,
      distributedMoneyAmount: 200_000,
      distributedRiceGrams: 5000,
      plannedMoneyAmount: 0,
      plannedRiceGrams: 0,
      remainingMoneyAmount: 300_000,
      remainingRiceGrams: 6200,
      isMoneyOverDistributed: false,
      isRiceOverDistributed: false,
      receiptCount: 1,
      totalSouls: 4,
      mustahikCount: 1,
      distributedCount: 1,
      plannedCount: 0,
    };

    const qurbanPeriod: QurbanPeriodDto = {
      id: 'qp-1',
      masjidId: 'm-1',
      title: 'Iduladha 1448H',
      year: 2027,
      status: 'open',
      createdAt: '2027-05-01T00:00:00.000Z',
    };
    const qurbanAnimal: QurbanAnimalDto = {
      id: 'qa-1',
      masjidId: 'm-1',
      periodId: 'qp-1',
      code: 'SAPI-01',
      species: 'cow',
      maxShares: 7,
      pricePerShare: 3_250_000,
      status: 'open',
      notes: '',
    };
    const qurbanParticipant: QurbanParticipantDto = {
      id: 'qpart-1',
      masjidId: 'm-1',
      animalId: 'qa-1',
      participantName: 'Pak Hasan',
      onBehalfOf: 'Keluarga Hasan',
      paidAmount: 3_250_000,
      paymentStatus: 'paid',
      createdAt: '2027-05-10T08:00:00.000Z',
    };
    const qurbanDistribution: QurbanDistributionDto = {
      id: 'qd-1',
      masjidId: 'm-1',
      periodId: 'qp-1',
      recipientGroup: 'Jamaah RT 01',
      packetCount: 45,
      distributedAt: '2027-05-18T11:00:00.000Z',
      note: '',
    };
    const qurbanSummary: QurbanSummaryDto = {
      animalCount: 1,
      cowCount: 1,
      goatSheepCount: 0,
      totalSharesMax: 7,
      participantCount: 1,
      totalPaidAmount: 3_250_000,
      totalPackets: 45,
    };

    const theme: TvTheme = 'dark_emerald';
    const tvSettings: TvSettingsDto = {
      masjidId: 'm-1',
      latitude: -6.2088,
      longitude: 106.8456,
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
      showQris: true,
      theme,
      updatedAt: '2026-12-18T00:00:00.000Z',
    };

    const pubZakat: PublicZakatAggregateDto = {
      periodTitle: zakatPeriod.title,
      year: zakatPeriod.year,
      status: zakatPeriod.status,
      summary: zakatSummary,
    };
    const pubQurban: PublicQurbanAggregateDto = {
      periodTitle: qurbanPeriod.title,
      year: qurbanPeriod.year,
      status: qurbanPeriod.status,
      summary: qurbanSummary,
    };
    const pubSeasonal: PublicSeasonalAggregateDto = {
      zakat: pubZakat,
      qurban: pubQurban,
    };
    const pubWithSeasonal: PublicSummaryDto = {
      masjid: {
        slug: 'al-ikhlas',
        name: 'Masjid Al-Ikhlas',
        city: 'Bekasi',
        address: 'Jl. Melati No. 1',
        timeZone: 'Asia/Jakarta',
        fridayWeekMode: 'sat_fri',
        logoDataUrl: null,
        qrisDataUrl: null,
        qrisLabel: '',
      },
      cash: null,
      targets: [],
      schedules: null,
      seasonal: pubSeasonal,
    };
    const publicTv: PublicTvDto = {
      masjid: pubWithSeasonal.masjid,
      settings: {
        latitude: tvSettings.latitude,
        longitude: tvSettings.longitude,
        calcMethod: tvSettings.calcMethod,
        offsetSubuh: tvSettings.offsetSubuh,
        offsetDzuhur: tvSettings.offsetDzuhur,
        offsetAshar: tvSettings.offsetAshar,
        offsetMaghrib: tvSettings.offsetMaghrib,
        offsetIsya: tvSettings.offsetIsya,
        slideSeconds: tvSettings.slideSeconds,
        showCash: tvSettings.showCash,
        showSchedules: tvSettings.showSchedules,
        showTargets: tvSettings.showTargets,
        showAnnouncements: tvSettings.showAnnouncements,
        showQris: tvSettings.showQris,
        theme: tvSettings.theme,
        updatedAt: tvSettings.updatedAt,
      },
      cash: null,
      targets: [],
      fridaySchedules: [],
      regularStudies: [],
      announcements: [],
      seasonal: pubSeasonal,
      generatedAt: '2026-12-18T05:00:00.000Z',
    };

    const wave3ExportFields: Pick<
      MasjidExportDto,
      | 'zakatPeriods'
      | 'zakatReceipts'
      | 'zakatMustahiks'
      | 'zakatDistributions'
      | 'qurbanPeriods'
      | 'qurbanAnimals'
      | 'qurbanParticipants'
      | 'qurbanDistributions'
      | 'tvSettings'
    > = {
      zakatPeriods: [zakatPeriod],
      zakatReceipts: [zakatReceipt],
      zakatMustahiks: [zakatMustahik],
      zakatDistributions: [zakatDistribution],
      qurbanPeriods: [qurbanPeriod],
      qurbanAnimals: [qurbanAnimal],
      qurbanParticipants: [qurbanParticipant],
      qurbanDistributions: [qurbanDistribution],
      tvSettings,
    };

    expect(pubWithSeasonal.seasonal?.zakat?.summary.totalSouls).toBe(4);
    expect(publicTv.settings.theme).toBe('dark_emerald');
    expect(wave3ExportFields.qurbanDistributions).toHaveLength(1);
  });
});
