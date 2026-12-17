import { describe, expect, test } from 'vitest';
import type {
  ApiResult,
  ErrorCode,
  MasjidDto,
  PublicSummaryDto,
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

describe('RBAC permission matrix (FR-02, TECH_SPEC §1.3)', () => {
  const EXPECTED: Record<Role, readonly Permission[]> = {
    admin: [
      'ledger:read',
      'ledger:write',
      'masters:write',
      'targets:write',
      'import:write',
      'export:read',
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
    secretary: ['ledger:read'],
    auditor: ['ledger:read', 'export:read'],
  };

  test('enforces the exact matrix across all 4 roles and all 8 permissions', () => {
    expect(ROLES).toEqual(['admin', 'treasurer', 'secretary', 'auditor']);
    expect(PERMISSIONS).toHaveLength(8);

    for (const role of ROLES) {
      const allowed = new Set(EXPECTED[role]);
      for (const permission of PERMISSIONS) {
        expect(canPerform(role, permission), `${role} -> ${permission}`).toBe(allowed.has(permission));
      }
      expect(new Set(permissionsForRole(role))).toEqual(allowed);
    }
  });

  test('auditor is strictly read/export only and cannot write anything', () => {
    expect(canPerform('auditor', 'ledger:read')).toBe(true);
    expect(canPerform('auditor', 'export:read')).toBe(true);
    expect(canPerform('auditor', 'ledger:write')).toBe(false);
    expect(canPerform('auditor', 'masters:write')).toBe(false);
    expect(canPerform('auditor', 'targets:write')).toBe(false);
    expect(canPerform('auditor', 'import:write')).toBe(false);
    expect(canPerform('auditor', 'masjid:admin')).toBe(false);
    expect(canPerform('auditor', 'members:admin')).toBe(false);
  });

  test('treasurer manages cash, targets, import/export, but not masjid admin or members', () => {
    expect(canPerform('treasurer', 'ledger:write')).toBe(true);
    expect(canPerform('treasurer', 'masters:write')).toBe(true);
    expect(canPerform('treasurer', 'targets:write')).toBe(true);
    expect(canPerform('treasurer', 'import:write')).toBe(true);
    expect(canPerform('treasurer', 'export:read')).toBe(true);
    expect(canPerform('treasurer', 'masjid:admin')).toBe(false);
    expect(canPerform('treasurer', 'members:admin')).toBe(false);
  });

  test('secretary only has ledger:read in Wave 1 and cannot export or mutate cash', () => {
    expect(canPerform('secretary', 'ledger:read')).toBe(true);
    expect(canPerform('secretary', 'export:read')).toBe(false);
    expect(canPerform('secretary', 'ledger:write')).toBe(false);
    expect(canPerform('secretary', 'targets:write')).toBe(false);
    expect(canPerform('secretary', 'masjid:admin')).toBe(false);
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
    };

    expect(failRes.ok).toBe(false);
    expect(okTarget.ok).toBe(true);
    expect(pub.masjid.slug).toBe('al-ikhlas');
  });
});
