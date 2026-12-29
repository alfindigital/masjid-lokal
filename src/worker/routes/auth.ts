import { Hono } from 'hono';
import { textLength } from '../../domain/primitives';
import type { MeDto, UserDto } from '../../shared/contracts';
import { hashPassword, newId, verifyPassword } from '../auth/crypto';
import { requireUser, type WorkerAppEnv } from '../auth/middleware';
import {
  ACCOUNT_LIMIT,
  clearRateLimit,
  clientNetwork,
  insertAccountWithinLimit,
  getClientIp,
  isAccountLimitReached,
  isRateLimited,
  loginRateLimitKey,
  recordRateLimitFailure,
  registerRateLimitKey,
} from '../auth/rate-limit';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  createSession,
  deleteSessionByToken,
  readSessionCookie,
} from '../auth/session';
import { listUserMemberships } from '../db/masjid-repo';
import {
  errorJson,
  isUniqueConstraintError,
  okJson,
  readJsonObject,
} from '../lib/response';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 256;
const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;
const DUMMY_SALT = new Uint8Array(16).fill(0x5a);

interface UserAuthRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  password_salt: string;
  created_at: string;
}

export function createAuthRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.post('/register', async (c) => {
    const ip = getClientIp(c.req.raw);
    const network = clientNetwork(ip);
    const limitMessage = `Batas ${String(ACCOUNT_LIMIT)} akun per jam untuk jaringan ini tercapai. Coba lagi nanti atau gunakan data seluler.`;
    if (await isAccountLimitReached(c.env.DB, network)) {
      return errorJson(c, 429, 'RATE_LIMITED', limitMessage);
    }
    const rateKey = registerRateLimitKey(network);
    if (await isRateLimited(c.env.DB, rateKey)) {
      return errorJson(
        c,
        429,
        'RATE_LIMITED',
        'Terlalu banyak percobaan pendaftaran gagal. Silakan coba lagi dalam 15 menit.',
      );
    }

    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      await recordRateLimitFailure(c.env.DB, rateKey);
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const rawName = parsed.value['name'];
    const rawEmail = parsed.value['email'];
    const rawPassword = parsed.value['password'];

    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
    const password = typeof rawPassword === 'string' ? rawPassword : '';

    const fieldErrors: Record<string, string> = {};
    if (textLength(name) < 1 || textLength(name) > MAX_NAME_LENGTH) {
      fieldErrors['name'] = 'Nama harus diisi antara 1 hingga 100 karakter.';
    }
    if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
      fieldErrors['email'] = 'Format alamat email tidak valid.';
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      fieldErrors['password'] = 'Kata sandi minimal 10 karakter.';
    } else if (password.length > MAX_PASSWORD_LENGTH) {
      fieldErrors['password'] = 'Kata sandi maksimal 256 karakter.';
    }

    if (Object.keys(fieldErrors).length > 0) {
      await recordRateLimitFailure(c.env.DB, rateKey);
      return errorJson(
        c,
        400,
        'VALIDATION_ERROR',
        'Data pendaftaran belum lengkap atau tidak valid.',
        { fieldErrors },
      );
    }

    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string }>();
    if (existing !== null) {
      await recordRateLimitFailure(c.env.DB, rateKey);
      return errorJson(
        c,
        409,
        'EMAIL_EXISTS',
        'Email sudah terdaftar. Silakan masuk atau gunakan email lain.',
      );
    }

    const userId = newId();
    const createdAt = new Date().toISOString();
    const { hashHex, saltHex } = await hashPassword(password);

    try {
      // changes() reads the quota reservation in the same D1 transaction.
      const insert = c.env.DB.prepare(
        `INSERT INTO users (id, email, name, password_hash, password_salt, created_at)
         SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
      )
        .bind(userId, email, name, hashHex, saltHex, createdAt);
      const inserted = await insertAccountWithinLimit(c.env.DB, network, insert);
      if (!inserted) {
        return errorJson(c, 429, 'RATE_LIMITED', limitMessage);
      }
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        await recordRateLimitFailure(c.env.DB, rateKey);
        return errorJson(
          c,
          409,
          'EMAIL_EXISTS',
          'Email sudah terdaftar. Silakan masuk atau gunakan email lain.',
        );
      }
      throw err;
    }

    const session = await createSession(c.env.DB, userId);

    const user: UserDto = { id: userId, email, name, createdAt };
    const data: MeDto = { user, memberships: [] };
    c.header('Set-Cookie', buildSessionCookie(session.rawToken));
    return okJson(c, data, 201);
  });

  routes.post('/login', async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const rawEmail = parsed.value['email'];
    const rawPassword = parsed.value['password'];
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
    const password = typeof rawPassword === 'string' ? rawPassword : '';

    const fieldErrors: Record<string, string> = {};
    if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
      fieldErrors['email'] = 'Format alamat email tidak valid.';
    }
    if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
      fieldErrors['password'] = 'Kata sandi wajib diisi.';
    }
    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Email dan kata sandi wajib diisi.', {
        fieldErrors,
      });
    }

    const ip = getClientIp(c.req.raw);
    const rateKey = loginRateLimitKey(ip, email);
    const networkKey = `login-network:${clientNetwork(ip)}`;
    if (
      (await isRateLimited(c.env.DB, networkKey, Date.now(), 30)) ||
      (await isRateLimited(c.env.DB, rateKey))
    ) {
      return errorJson(
        c,
        429,
        'RATE_LIMITED',
        'Terlalu banyak percobaan masuk gagal. Silakan coba lagi dalam 15 menit.',
      );
    }

    const row = await c.env.DB.prepare(
      'SELECT id, email, name, password_hash, password_salt, created_at FROM users WHERE email = ?',
    )
      .bind(email)
      .first<UserAuthRow>();

    if (row === null) {
      await hashPassword(password, DUMMY_SALT);
      await recordRateLimitFailure(c.env.DB, [networkKey, rateKey]);
      return errorJson(c, 401, 'INVALID_CREDENTIALS', 'Email atau kata sandi salah.');
    }

    const valid = await verifyPassword(password, row.password_hash, row.password_salt);
    if (!valid) {
      await recordRateLimitFailure(c.env.DB, [networkKey, rateKey]);
      return errorJson(c, 401, 'INVALID_CREDENTIALS', 'Email atau kata sandi salah.');
    }

    await clearRateLimit(c.env.DB, rateKey);
    const session = await createSession(c.env.DB, row.id);
    const memberships = await listUserMemberships(c.env.DB, row.id, c.req.header('X-Money-Version'));

    const user: UserDto = {
      id: row.id,
      email: row.email,
      name: row.name,
      createdAt: row.created_at,
    };
    const data: MeDto = { user, memberships };
    c.header('Set-Cookie', buildSessionCookie(session.rawToken));
    return okJson(c, data, 200);
  });

  routes.post('/logout', async (c) => {
    const rawToken = readSessionCookie(c.req.header('cookie'));
    if (rawToken !== null) {
      await deleteSessionByToken(c.env.DB, rawToken);
    }
    c.header('Set-Cookie', buildClearSessionCookie());
    return okJson(c, { loggedOut: true }, 200);
  });

  routes.get('/me', requireUser, async (c) => {
    const user = c.get('user');
    const memberships = await listUserMemberships(c.env.DB, user.id, c.req.header('X-Money-Version'));
    const data: MeDto = { user, memberships };
    return okJson(c, data, 200);
  });

  return routes;
}
