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
  PublicSchedulesDto,
  PublicSummaryDto,
  RegularStudyDto,
  TargetDto,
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

describe('RBAC permission matrix (FR-02, TECH_SPEC §1.3, Wave 2)', () => {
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
    ],
    secretary: ['ledger:read', 'schedules:write', 'inventory:write'],
    auditor: ['ledger:read', 'export:read'],
  };

  test('enforces the exact matrix across all 4 roles and all 10 permissions', () => {
    expect(ROLES).toEqual(['admin', 'treasurer', 'secretary', 'auditor']);
    expect(PERMISSIONS).toHaveLength(10);

    for (const role of ROLES) {
      const allowed = new Set(EXPECTED[role]);
      for (const permission of PERMISSIONS) {
        expect(canPerform(role, permission), `${role} -> ${permission}`).toBe(allowed.has(permission));
      }
      expect(new Set(permissionsForRole(role))).toEqual(allowed);
    }
  });

  test('auditor is strictly read/export only and cannot write anything including Wave 2 modules', () => {
    expect(canPerform('auditor', 'ledger:read')).toBe(true);
    expect(canPerform('auditor', 'export:read')).toBe(true);
    expect(canPerform('auditor', 'ledger:write')).toBe(false);
    expect(canPerform('auditor', 'masters:write')).toBe(false);
    expect(canPerform('auditor', 'targets:write')).toBe(false);
    expect(canPerform('auditor', 'import:write')).toBe(false);
    expect(canPerform('auditor', 'schedules:write')).toBe(false);
    expect(canPerform('auditor', 'inventory:write')).toBe(false);
    expect(canPerform('auditor', 'masjid:admin')).toBe(false);
    expect(canPerform('auditor', 'members:admin')).toBe(false);
  });

  test('treasurer manages cash, targets, import/export, but not schedules, inventory, masjid admin, or members', () => {
    expect(canPerform('treasurer', 'ledger:write')).toBe(true);
    expect(canPerform('treasurer', 'masters:write')).toBe(true);
    expect(canPerform('treasurer', 'targets:write')).toBe(true);
    expect(canPerform('treasurer', 'import:write')).toBe(true);
    expect(canPerform('treasurer', 'export:read')).toBe(true);
    expect(canPerform('treasurer', 'schedules:write')).toBe(false);
    expect(canPerform('treasurer', 'inventory:write')).toBe(false);
    expect(canPerform('treasurer', 'masjid:admin')).toBe(false);
    expect(canPerform('treasurer', 'members:admin')).toBe(false);
  });

  test('secretary manages schedules and inventory (Wave 2) and reads ledger, but cannot export or mutate cash', () => {
    expect(canPerform('secretary', 'ledger:read')).toBe(true);
    expect(canPerform('secretary', 'schedules:write')).toBe(true);
    expect(canPerform('secretary', 'inventory:write')).toBe(true);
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
});
