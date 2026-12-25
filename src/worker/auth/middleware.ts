import type { Currency } from '../../domain/money';
import type { Context, MiddlewareHandler, Next } from 'hono';
import type { UserDto } from '../../shared/contracts';
import { canPerform, isRole, type Permission, type Role } from '../../shared/rbac';
import type { WorkerEnv } from '../env';
import { errorJson } from '../lib/response';
import { buildSessionCookie, findSessionUser, readSessionCookie } from './session';

export interface WorkerVars {
  user: UserDto;
  sessionId: string;
  masjidId: string;
  memberRole: Role;
  currency: Currency;
}

export interface WorkerAppEnv {
  Bindings: WorkerEnv;
  Variables: WorkerVars;
}

async function authenticateContext(c: Context<WorkerAppEnv>): Promise<UserDto | null> {
  const vars: Partial<WorkerVars> = c.var;
  if (vars.user !== undefined) {
    return vars.user;
  }

  const rawToken = readSessionCookie(c.req.header('cookie'));
  if (rawToken === null) {
    return null;
  }

  const resolved = await findSessionUser(c.env.DB, rawToken);
  if (resolved === null) {
    return null;
  }

  if (resolved.refreshed) {
    c.header('Set-Cookie', buildSessionCookie(rawToken), { append: true });
  }

  c.set('user', resolved.user);
  c.set('sessionId', resolved.sessionId);
  return resolved.user;
}

export async function requireUser(
  c: Context<WorkerAppEnv>,
  next: Next,
): Promise<Response | undefined> {
  const user = await authenticateContext(c);
  if (user === null) {
    return errorJson(c, 401, 'UNAUTHORIZED', 'Silakan masuk terlebih dahulu.');
  }
  await next();
  return undefined;
}

interface MembershipRoleRow {
  currency: Currency;
  role: string;
  status: string;
}

export function requireMasjidRole(permission: Permission): MiddlewareHandler<WorkerAppEnv> {
  return async (c, next) => {
    const user = await authenticateContext(c);
    if (user === null) {
      return errorJson(c, 401, 'UNAUTHORIZED', 'Silakan masuk terlebih dahulu.');
    }

    const masjidId = c.req.param('id')?.trim();
    if (masjidId === undefined || masjidId.length === 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'ID masjid wajib diisi.');
    }

    const row = await c.env.DB.prepare(
      'SELECT m.role, m.status, s.currency FROM memberships m JOIN masjids s ON s.id=m.masjid_id WHERE m.masjid_id = ? AND m.user_id = ?',
    )
      .bind(masjidId, user.id)
      .first<MembershipRoleRow>();

    if (row?.status !== 'active' || !isRole(row.role)) {
      return errorJson(c, 403, 'FORBIDDEN', 'Anda tidak memiliki akses ke masjid ini.');
    }

    if (!canPerform(row.role, permission)) {
      return errorJson(
        c,
        403,
        'FORBIDDEN',
        'Peran Anda tidak diizinkan melakukan tindakan ini.',
      );
    }

    const supplied = c.req.header('X-Currency');
    const foreign = row.currency !== 'IDR';
    const write = !['GET', 'HEAD'].includes(c.req.method);
    if ((foreign && c.req.header('X-Money-Version') !== '2') ||
        ((supplied !== undefined || (foreign && write)) && supplied !== row.currency)) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Perbarui aplikasi dan periksa mata uang masjid.');
    }
    c.header('X-Currency', row.currency);
    c.set('currency', row.currency);
    c.set('masjidId', masjidId);
    c.set('memberRole', row.role);
    await next();
    return;
  };
}
