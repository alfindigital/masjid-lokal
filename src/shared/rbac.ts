// Canonical 4-role RBAC permission matrix for Masjid Lokal v2.0 (Wave 1-3).
// Pure TypeScript: shared by Cloudflare Worker middleware and React client.

export type Role = 'admin' | 'treasurer' | 'secretary' | 'auditor';

export type Permission =
  | 'ledger:read'
  | 'ledger:write'
  | 'masters:write'
  | 'targets:write'
  | 'import:write'
  | 'export:read'
  | 'schedules:write'
  | 'inventory:write'
  | 'seasonal:write'
  | 'tv:write'
  | 'masjid:admin'
  | 'members:admin';

export const ROLES: readonly Role[] = ['admin', 'treasurer', 'secretary', 'auditor'] as const;

export const PERMISSIONS: readonly Permission[] = [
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
] as const;

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  admin: new Set<Permission>([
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
  ]),
  treasurer: new Set<Permission>([
    'ledger:read',
    'ledger:write',
    'masters:write',
    'targets:write',
    'import:write',
    'export:read',
    'seasonal:write',
  ]),
  secretary: new Set<Permission>([
    'ledger:read',
    'schedules:write',
    'inventory:write',
    'seasonal:write',
    'tv:write',
  ]),
  auditor: new Set<Permission>(['ledger:read', 'export:read']),
};

export function canPerform(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function permissionsForRole(role: Role): readonly Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}
