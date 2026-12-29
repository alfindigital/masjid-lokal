import * as crypto from '../../src/worker/auth/crypto';
import { recordRateLimitFailure } from '../../src/worker/auth/rate-limit';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type {
  ApiResult,
  InviteDto,
  InvitePreviewDto,
  MasjidDto,
  MasjidMembershipSummaryDto,
  MeDto,
  MemberDto,
} from '../../src/shared/contracts';
import { createWorkerApp } from '../../src/worker/app';
import { hashPassword, timingSafeEqual, verifyPassword } from '../../src/worker/auth/crypto';
import { validateRasterDataUrl } from '../../src/worker/lib/image-check';
import { createTestDb } from './support/test-db';

const PNG_1X1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const FAKE_SVG_AS_PNG = `data:image/png;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
).toString('base64')}`;
const RAW_SVG = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
).toString('base64')}`;
const VALID_JPEG = `data:image/jpeg;base64,${Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]).toString('base64')}`;
const VALID_WEBP = `data:image/webp;base64,${Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]).toString('base64')}`;
const JPEG_DISGUISED_AS_PNG = `data:image/png;base64,${Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
]).toString('base64')}`;

function makeOversizedPng(): string {
  const bytes = new Uint8Array(102_401);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  return `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
}

async function registerUser(
  app: ReturnType<typeof createWorkerApp>,
  env: { DB: D1Database },
  input: { name: string; email: string; password: string },
  ip = '198.51.100.1',
): Promise<{ res: Response; cookie: string; body: ApiResult<MeDto> }> {
  const res = await app.fetch(
    new Request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: JSON.stringify(input),
    }),
    env,
  );
  const cookie = res.headers.get('set-cookie') ?? '';
  const body = (await res.json()) as ApiResult<MeDto>;
  return { res, cookie, body };
}

async function createMasjid(
  app: ReturnType<typeof createWorkerApp>,
  env: { DB: D1Database },
  cookie: string,
  input: { name: string; slug: string; city?: string; timeZone?: string; startDate?: string },
): Promise<{ res: Response; body: ApiResult<MasjidDto> }> {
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
  const body = (await res.json()) as ApiResult<MasjidDto>;
  return { res, body };
}

interface CreatedInviteDto extends InviteDto {
  token: string;
  invitePath: string;
}

describe('Worker Auth, Multi-Masjid RBAC, Invites & Raster Upload', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  async function quotaFixture() {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };
    const user = { name: 'Uji', email: 'uji@example.test', password: 'uji-kuota-123' };
    return { app, env, user };
  }

  test('quota registration shares IPv6 /64 for one hour', async () => {
    const { app, env, user } = await quotaFixture();
    const register = (n: number) =>
      registerUser(app, env, { ...user, email: `uji${String(n)}@example.test` }, `2001:db8::${String(n)}`);
    for (let n = 0; n < 14; n++) expect((await register(n)).res.status).toBe(201);
    const pair = await Promise.all([register(14), register(15)]);
    expect(pair.map(({ res }) => res.status).sort()).toEqual([201, 429]);
    await env.DB.prepare('UPDATE auth_rate_limits SET window_start_ms = window_start_ms - 1800000').run();
    const hash = vi.spyOn(crypto, 'hashPassword');
    try {
      expect((await register(16)).res.status).toBe(429);
      expect(hash).not.toHaveBeenCalled();
    } finally {
      hash.mockRestore();
    }
    await env.DB.prepare('UPDATE auth_rate_limits SET window_start_ms = window_start_ms - 1800000').run();
    expect((await register(17)).res.status).toBe(201);
  }, 30000);

  test('quota masjid protects the last slot concurrently', async () => {
    const { app, env, user } = await quotaFixture();
    const { cookie } = await registerUser(app, env, user);
    const create = (n: number) => createMasjid(app, env, cookie, { name: 'Uji', slug: `uji-${String(n)}` });
    for (let n = 0; n < 4; n++) expect((await create(n)).res.status).toBe(201);
    const pair = await Promise.all([create(4), create(5)]);
    expect(pair.map(({ res }) => res.status).sort()).toEqual([201, 409]);
    const blocked = await create(6);
    expect(blocked.res.status).toBe(409);
    expect(blocked.body).toMatchObject({ error: { code: 'LIMIT_EXCEEDED' } });
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM masjids').first('n')).toBe(5);
  });

  test('quota login blocks before hashing across emails and allows another IP', async () => {
    const { app, env, user } = await quotaFixture();
    await registerUser(app, env, user);
    const login = (email: string, ip = '192.0.2.1') =>
      app.fetch(new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
        body: JSON.stringify({ ...user, email }),
      }), env);
    for (let n = 0; n < 30; n++) expect((await login(`bad${String(n)}@example.test`)).status).toBe(401);
    const hash = vi.spyOn(crypto, 'hashPassword');
    try {
      expect((await login('other@example.test')).status).toBe(429);
      expect(hash).not.toHaveBeenCalled();
    } finally {
      hash.mockRestore();
    }
    expect((await login(user.email, '192.0.2.2')).status).toBe(200);
  }, 30000);

  test('quota cleanup deletes at most 50 expired rows', async () => {
    const { env } = await quotaFixture();
    await env.DB.prepare("INSERT INTO auth_rate_limits VALUES ('accounts:test', 1, ?)")
      .bind(Date.now() - 1800000).run();
    await env.DB.batch(Array.from({ length: 51 }, (_, n) =>
      env.DB.prepare('INSERT INTO auth_rate_limits VALUES (?, 1, 0)').bind(`old:${String(n)}`)));
    await recordRateLimitFailure(env.DB, 'fresh');
    expect(await env.DB.prepare("SELECT failures FROM auth_rate_limits WHERE key = 'accounts:test'").first('failures')).toBe(1);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_rate_limits WHERE window_start_ms = 0').first('n')).toBe(1);
  });

  test('enforces password floor, login rate limit (429), default masjid seeding, slug rules, and raster validation', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    // Password < 10 chars rejected
    const badReg = await app.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Ketua', email: 'ketua@test.id', password: 'short' }),
      }),
      env,
    );
    expect(badReg.status).toBe(400);
    const badRegBody = (await badReg.json()) as ApiResult<never>;
    expect(badRegBody.ok).toBe(false);
    if (!badRegBody.ok) {
      expect(badRegBody.error.code).toBe('VALIDATION_ERROR');
    }

    // Valid registration returns HttpOnly Secure SameSite=Lax cookie
    const reg = await app.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Ketua',
          email: 'Ketua@Test.ID',
          password: 'sandi-panjang-123',
        }),
      }),
      env,
    );
    expect(reg.status).toBe(201);
    const cookie = reg.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('masjid_session=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Max-Age=2592000');

    // Duplicate email (case-insensitive) rejected with 409 EMAIL_EXISTS
    const dupReg = await registerUser(
      app,
      env,
      { name: 'Ketua 2', email: 'ketua@test.id', password: 'sandi-panjang-456' },
      '198.51.100.2',
    );
    expect(dupReg.res.status).toBe(409);
    expect(dupReg.body.ok).toBe(false);
    if (!dupReg.body.ok) {
      expect(dupReg.body.error.code).toBe('EMAIL_EXISTS');
    }

    // 10 failed logins from same IP+email -> 401, 11th -> 429 RATE_LIMITED
    for (let i = 0; i < 10; i += 1) {
      const failLogin = await app.fetch(
        new Request('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
          body: JSON.stringify({ email: 'ketua@test.id', password: 'salah-terus-123' }),
        }),
        env,
      );
      expect(failLogin.status).toBe(401);
    }
    const limited = await app.fetch(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({ email: 'ketua@test.id', password: 'salah-terus-123' }),
      }),
      env,
    );
    expect(limited.status).toBe(429);
    const limitedBody = (await limited.json()) as ApiResult<never>;
    expect(limitedBody.ok).toBe(false);
    if (!limitedBody.ok) {
      expect(limitedBody.error.code).toBe('RATE_LIMITED');
    }

    // Different IP can still log in and resets its own failure counter on success
    const failOtherIp = await app.fetch(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.20' },
        body: JSON.stringify({ email: 'ketua@test.id', password: 'salah-dulu-123' }),
      }),
      env,
    );
    expect(failOtherIp.status).toBe(401);

    const okLogin = await app.fetch(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.20' },
        body: JSON.stringify({ email: 'KETUA@test.id', password: 'sandi-panjang-123' }),
      }),
      env,
    );
    expect(okLogin.status).toBe(200);
    const loginCookie = (okLogin.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

    // Rate limit entry cleared on successful login
    const rlRow = await ctx.db
      .prepare('SELECT failures FROM auth_rate_limits WHERE key = ?')
      .bind('login:203.0.113.20:ketua@test.id')
      .first<{ failures: number }>();
    expect(rlRow).toBeNull();

    // Reserved & invalid slugs rejected
    for (const badSlug of ['api', 'auth', 'gabung', 'masjid', 'admin', 'tv', 'm', 'ab', 'Al-Ikhlas', 'bad--slug']) {
      const badSlugRes = await createMasjid(app, env, cookie, {
        name: 'Masjid Uji',
        slug: badSlug,
      });
      expect(badSlugRes.res.status).toBe(400);
    }

    // Create masjid seeds default funds, accounts, categories, and admin membership
    const created = await app.fetch(
      new Request('http://localhost/api/masjids', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          name: 'Masjid Al-Ikhlas',
          slug: 'al-ikhlas',
          city: 'Bekasi',
          timeZone: 'Asia/Jakarta',
          startDate: '2026-10-01',
        }),
      }),
      env,
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as ApiResult<MasjidDto>;
    expect(createdBody.ok).toBe(true);
    if (!createdBody.ok) throw new Error('expected ok');
    const masjidId = createdBody.data.id;

    // Duplicate slug -> 409 SLUG_TAKEN
    const dupSlug = await createMasjid(app, env, cookie, {
      name: 'Masjid Lain',
      slug: 'al-ikhlas',
    });
    expect(dupSlug.res.status).toBe(409);
    expect(dupSlug.body.ok).toBe(false);
    if (!dupSlug.body.ok) {
      expect(dupSlug.body.error.code).toBe('SLUG_TAKEN');
    }

    // Verify seeded default funds, accounts, and categories in D1
    const funds = await ctx.db
      .prepare('SELECT name, is_restricted FROM funds WHERE masjid_id = ? ORDER BY sort_order')
      .bind(masjidId)
      .all<{ name: string; is_restricted: number }>();
    expect(funds.results).toEqual([
      { name: 'Operasional', is_restricted: 0 },
      { name: 'Pembangunan', is_restricted: 1 },
    ]);

    const accounts = await ctx.db
      .prepare('SELECT name FROM accounts WHERE masjid_id = ? ORDER BY sort_order')
      .bind(masjidId)
      .all<{ name: string }>();
    expect(accounts.results.map((a) => a.name)).toEqual(['Kas', 'Bank']);

    const categories = await ctx.db
      .prepare('SELECT name, kind, icon, color FROM categories WHERE masjid_id = ? ORDER BY sort_order')
      .bind(masjidId)
      .all<{ name: string; kind: string; icon: string; color: string }>();
    expect(categories.results.map((c) => c.name)).toEqual([
      'Kotak Jumat',
      'Infak & Donasi',
      'Listrik & Air',
      'Operasional Masjid',
      'Honor Petugas',
      'Sosial & Kegiatan',
    ]);
    expect(categories.results.every((c) => c.icon.length > 0 && c.color.length > 0)).toBe(true);

    // Fake SVG disguised as PNG, raw SVG, MIME mismatch, and >100KB PNG rejected
    for (const badImage of [FAKE_SVG_AS_PNG, RAW_SVG, JPEG_DISGUISED_AS_PNG, makeOversizedPng()]) {
      const fakeUpload = await app.fetch(
        new Request(`http://localhost/api/masjids/${masjidId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ logoDataUrl: badImage }),
        }),
        env,
      );
      expect(fakeUpload.status).toBe(400);
      const fakeBody = (await fakeUpload.json()) as ApiResult<never>;
      expect(fakeBody.ok).toBe(false);
      if (!fakeBody.ok) {
        expect(fakeBody.error.code).toBe('VALIDATION_ERROR');
      }
    }

    // Valid PNG, JPEG, WebP accepted, and null clears logo/QRIS
    const okUpload = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ logoDataUrl: PNG_1X1, qrisDataUrl: VALID_WEBP, qrisLabel: 'QRIS Infaq' }),
      }),
      env,
    );
    expect(okUpload.status).toBe(200);
    const okBody = (await okUpload.json()) as ApiResult<MasjidDto>;
    expect(okBody.ok).toBe(true);
    if (okBody.ok) {
      expect(okBody.data.logoDataUrl).toBe(PNG_1X1);
      expect(okBody.data.qrisDataUrl).toBe(VALID_WEBP);
      expect(okBody.data.qrisLabel).toBe('QRIS Infaq');
    }

    const okJpeg = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ logoDataUrl: VALID_JPEG, qrisDataUrl: null }),
      }),
      env,
    );
    expect(okJpeg.status).toBe(200);

    // Logout clears cookie and revokes session in D1
    const logoutRes = await app.fetch(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { cookie: loginCookie },
      }),
      env,
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie') ?? '').toContain('Max-Age=0');

    const afterLogoutMe = await app.fetch(
      new Request('http://localhost/api/auth/me', {
        headers: { cookie: loginCookie },
      }),
      env,
    );
    expect(afterLogoutMe.status).toBe(401);
  });

  test('enforces single-use WA invites, 410 INVITE_USED, 410 INVITE_EXPIRED, 410 INVITE_REVOKED, and 404 NOT_FOUND', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Admin Masjid',
      email: 'admin@masjid.id',
      password: 'password-admin-123',
    });
    const bendahara = await registerUser(app, env, {
      name: 'Bendahara',
      email: 'bendahara@masjid.id',
      password: 'password-bendahara-123',
    });
    const penyusup = await registerUser(app, env, {
      name: 'User Lain',
      email: 'lain@masjid.id',
      password: 'password-lain-123',
    });

    const created = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid An-Nur',
      slug: 'an-nur',
      city: 'Bandung',
    });
    if (!created.body.ok) throw new Error('masjid creation failed');
    const masjidId = created.body.data.id;

    // 1. Unknown token -> 404 NOT_FOUND
    const unknownPreview = await app.fetch(new Request('http://localhost/api/invites/token-tidak-ada'), env);
    expect(unknownPreview.status).toBe(404);
    const unknownBody = (await unknownPreview.json()) as ApiResult<never>;
    expect(unknownBody.ok).toBe(false);
    if (!unknownBody.ok) expect(unknownBody.error.code).toBe('NOT_FOUND');

    // 2. Create single-use invite; D1 stores only hash, never raw token
    const createInviteRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'treasurer' }),
      }),
      env,
    );
    expect(createInviteRes.status).toBe(201);
    const inviteBody = (await createInviteRes.json()) as ApiResult<CreatedInviteDto>;
    expect(inviteBody.ok).toBe(true);
    if (!inviteBody.ok) throw new Error('invite failed');
    const rawToken = inviteBody.data.token;
    expect(rawToken.length).toBeGreaterThanOrEqual(32);
    expect(inviteBody.data.invitePath).toBe(`/gabung/${rawToken}`);

    const storedInvite = await ctx.db
      .prepare('SELECT token_hash FROM invites WHERE id = ?')
      .bind(inviteBody.data.id)
      .first<{ token_hash: string }>();
    expect(storedInvite).not.toBeNull();
    expect(storedInvite?.token_hash).not.toBe(rawToken);
    expect(storedInvite?.token_hash).toMatch(/^[0-9a-f]{64}$/);

    // Public preview without auth works and returns no sensitive data
    const previewRes = await app.fetch(new Request(`http://localhost/api/invites/${rawToken}`), env);
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as ApiResult<InvitePreviewDto>;
    expect(previewBody.ok).toBe(true);
    if (previewBody.ok) {
      expect(previewBody.data.masjidName).toBe('Masjid An-Nur');
      expect(previewBody.data.masjidCity).toBe('Bandung');
      expect(previewBody.data.role).toBe('treasurer');
    }

    // Bendahara accepts invite
    const acceptRes = await app.fetch(
      new Request(`http://localhost/api/invites/${rawToken}/accept`, {
        method: 'POST',
        headers: { cookie: bendahara.cookie },
      }),
      env,
    );
    expect(acceptRes.status).toBe(200);
    const acceptBody = (await acceptRes.json()) as ApiResult<MasjidMembershipSummaryDto>;
    expect(acceptBody.ok).toBe(true);
    if (acceptBody.ok) {
      expect(acceptBody.data.masjidId).toBe(masjidId);
      expect(acceptBody.data.role).toBe('treasurer');
      expect(acceptBody.data.status).toBe('active');
    }

    // Reuse by another user -> 410 INVITE_USED
    const reuseRes = await app.fetch(
      new Request(`http://localhost/api/invites/${rawToken}/accept`, {
        method: 'POST',
        headers: { cookie: penyusup.cookie },
      }),
      env,
    );
    expect(reuseRes.status).toBe(410);
    const reuseBody = (await reuseRes.json()) as ApiResult<never>;
    expect(reuseBody.ok).toBe(false);
    if (!reuseBody.ok) expect(reuseBody.error.code).toBe('INVITE_USED');

    // Preview of used invite also returns 410 INVITE_USED
    const usedPreview = await app.fetch(new Request(`http://localhost/api/invites/${rawToken}`), env);
    expect(usedPreview.status).toBe(410);

    // 3. Expired invite -> 410 INVITE_EXPIRED
    const expiredInviteRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'secretary' }),
      }),
      env,
    );
    const expiredInviteBody = (await expiredInviteRes.json()) as ApiResult<CreatedInviteDto>;
    if (!expiredInviteBody.ok) throw new Error('expired invite create failed');
    await ctx.db
      .prepare('UPDATE invites SET expires_at = ? WHERE id = ?')
      .bind('2020-01-01T00:00:00.000Z', expiredInviteBody.data.id)
      .run();

    const expiredAccept = await app.fetch(
      new Request(`http://localhost/api/invites/${expiredInviteBody.data.token}/accept`, {
        method: 'POST',
        headers: { cookie: penyusup.cookie },
      }),
      env,
    );
    expect(expiredAccept.status).toBe(410);
    const expiredAcceptBody = (await expiredAccept.json()) as ApiResult<never>;
    expect(expiredAcceptBody.ok).toBe(false);
    if (!expiredAcceptBody.ok) expect(expiredAcceptBody.error.code).toBe('INVITE_EXPIRED');

    // 4. Revoked invite -> 410 INVITE_REVOKED
    const revokeTargetRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'auditor' }),
      }),
      env,
    );
    const revokeTargetBody = (await revokeTargetRes.json()) as ApiResult<CreatedInviteDto>;
    if (!revokeTargetBody.ok) throw new Error('revoke target create failed');

    const doRevoke = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites/${revokeTargetBody.data.id}`, {
        method: 'DELETE',
        headers: { cookie: admin.cookie },
      }),
      env,
    );
    expect(doRevoke.status).toBe(200);

    const revokedAccept = await app.fetch(
      new Request(`http://localhost/api/invites/${revokeTargetBody.data.token}/accept`, {
        method: 'POST',
        headers: { cookie: penyusup.cookie },
      }),
      env,
    );
    expect(revokedAccept.status).toBe(410);
    const revokedAcceptBody = (await revokedAccept.json()) as ApiResult<never>;
    expect(revokedAcceptBody.ok).toBe(false);
    if (!revokedAcceptBody.ok) expect(revokedAcceptBody.error.code).toBe('INVITE_REVOKED');
  });

  test('protects the last active admin from demotion or removal with 409 LAST_ADMIN_REQUIRED', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin1 = await registerUser(app, env, {
      name: 'Ketua Satu',
      email: 'ketua1@masjid.id',
      password: 'password-ketua1-123',
    });
    const admin2 = await registerUser(app, env, {
      name: 'Ketua Dua',
      email: 'ketua2@masjid.id',
      password: 'password-ketua2-123',
    });

    const created = await createMasjid(app, env, admin1.cookie, {
      name: 'Masjid Al-Falah',
      slug: 'al-falah',
    });
    if (!created.body.ok) throw new Error('masjid creation failed');
    const masjidId = created.body.data.id;

    const membersRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/members`, {
        headers: { cookie: admin1.cookie },
      }),
      env,
    );
    expect(membersRes.status).toBe(200);
    const membersBody = (await membersRes.json()) as ApiResult<MemberDto[]>;
    if (!membersBody.ok) throw new Error('members list failed');
    const admin1Member = membersBody.data[0];
    if (!admin1Member) throw new Error('expected admin member');

    // Cannot demote the sole admin
    const demoteRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/members/${admin1Member.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: admin1.cookie },
        body: JSON.stringify({ role: 'treasurer' }),
      }),
      env,
    );
    expect(demoteRes.status).toBe(409);
    const demoteBody = (await demoteRes.json()) as ApiResult<never>;
    expect(demoteBody.ok).toBe(false);
    if (!demoteBody.ok) expect(demoteBody.error.code).toBe('LAST_ADMIN_REQUIRED');

    // Cannot revoke the sole admin via PATCH or DELETE
    const revokeRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/members/${admin1Member.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: admin1.cookie },
        body: JSON.stringify({ status: 'revoked' }),
      }),
      env,
    );
    expect(revokeRes.status).toBe(409);
    const revokeBody = (await revokeRes.json()) as ApiResult<never>;
    expect(revokeBody.ok).toBe(false);
    if (!revokeBody.ok) expect(revokeBody.error.code).toBe('LAST_ADMIN_REQUIRED');

    const deleteRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/members/${admin1Member.id}`, {
        method: 'DELETE',
        headers: { cookie: admin1.cookie },
      }),
      env,
    );
    expect(deleteRes.status).toBe(409);

    // Add second admin via invite -> now first admin can be demoted, and second admin becomes protected
    const inv = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin1.cookie },
        body: JSON.stringify({ role: 'admin' }),
      }),
      env,
    );
    const invBody = (await inv.json()) as ApiResult<CreatedInviteDto>;
    if (!invBody.ok) throw new Error('invite failed');

    const accept2 = await app.fetch(
      new Request(`http://localhost/api/invites/${invBody.data.token}/accept`, {
        method: 'POST',
        headers: { cookie: admin2.cookie },
      }),
      env,
    );
    expect(accept2.status).toBe(200);

    const demoteNowOk = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/members/${admin1Member.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: admin2.cookie },
        body: JSON.stringify({ role: 'auditor' }),
      }),
      env,
    );
    expect(demoteNowOk.status).toBe(200);

    // Now admin2 is the last admin and cannot be demoted
    const updatedMembers = (await (
      await app.fetch(
        new Request(`http://localhost/api/masjids/${masjidId}/members`, {
          headers: { cookie: admin2.cookie },
        }),
        env,
      )
    ).json()) as ApiResult<MemberDto[]>;
    if (!updatedMembers.ok) throw new Error('members failed');
    const admin2Member = updatedMembers.data.find((m) => m.email === 'ketua2@masjid.id');
    if (!admin2Member) throw new Error('admin2 missing');

    const blockAdmin2 = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/members/${admin2Member.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: admin2.cookie },
        body: JSON.stringify({ role: 'treasurer' }),
      }),
      env,
    );
    expect(blockAdmin2.status).toBe(409);
  });

  test('enforces cross-tenant RBAC isolation when a user is admin in Masjid A and auditor in Masjid B', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const userA = await registerUser(app, env, {
      name: 'Pengurus Lintas',
      email: 'lintas@masjid.id',
      password: 'password-lintas-123',
    });
    const adminB = await registerUser(app, env, {
      name: 'Ketua B',
      email: 'ketuab@masjid.id',
      password: 'password-ketuab-123',
    });
    const outsider = await registerUser(app, env, {
      name: 'Orang Luar',
      email: 'luar@masjid.id',
      password: 'password-luar-123',
    });

    const mA = await createMasjid(app, env, userA.cookie, { name: 'Masjid A', slug: 'masjid-a' });
    const mB = await createMasjid(app, env, adminB.cookie, { name: 'Masjid B', slug: 'masjid-b' });
    if (!mA.body.ok || !mB.body.ok) throw new Error('masjid setup failed');
    const masjidAId = mA.body.data.id;
    const masjidBId = mB.body.data.id;

    // Invite userA as auditor into Masjid B
    const invBRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidBId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminB.cookie },
        body: JSON.stringify({ role: 'auditor' }),
      }),
      env,
    );
    const invBBody = (await invBRes.json()) as ApiResult<CreatedInviteDto>;
    if (!invBBody.ok) throw new Error('invite B failed');

    const joinB = await app.fetch(
      new Request(`http://localhost/api/invites/${invBBody.data.token}/accept`, {
        method: 'POST',
        headers: { cookie: userA.cookie },
      }),
      env,
    );
    expect(joinB.status).toBe(200);

    // userA can read Masjid B (auditor has ledger:read)
    const readB = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidBId}`, {
        headers: { cookie: userA.cookie },
      }),
      env,
    );
    expect(readB.status).toBe(200);

    // userA gets 403 FORBIDDEN on PATCH Masjid B and POST invites on Masjid B
    const patchB = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidBId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ name: 'Masjid B Dibajak' }),
      }),
      env,
    );
    expect(patchB.status).toBe(403);
    const patchBBody = (await patchB.json()) as ApiResult<never>;
    expect(patchBBody.ok).toBe(false);
    if (!patchBBody.ok) expect(patchBBody.error.code).toBe('FORBIDDEN');

    const inviteBByAuditor = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidBId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ role: 'admin' }),
      }),
      env,
    );
    expect(inviteBByAuditor.status).toBe(403);
    const inviteBByAuditorBody = (await inviteBByAuditor.json()) as ApiResult<never>;
    expect(inviteBByAuditorBody.ok).toBe(false);
    if (!inviteBByAuditorBody.ok) expect(inviteBByAuditorBody.error.code).toBe('FORBIDDEN');

    // userA still has admin rights on Masjid A
    const patchA = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidAId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ city: 'Depok' }),
      }),
      env,
    );
    expect(patchA.status).toBe(200);

    // Cross-tenant ID tampering: admin of Masjid A cannot modify Masjid B's member via Masjid A's URL
    const membersB = (await (
      await app.fetch(
        new Request(`http://localhost/api/masjids/${masjidBId}/members`, {
          headers: { cookie: adminB.cookie },
        }),
        env,
      )
    ).json()) as ApiResult<MemberDto[]>;
    if (!membersB.ok) throw new Error('membersB failed');
    const adminBMember = membersB.data.find((m) => m.email === 'ketuab@masjid.id');
    if (!adminBMember) throw new Error('adminB member missing');

    const tamperMember = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidAId}/members/${adminBMember.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ role: 'auditor' }),
      }),
      env,
    );
    expect(tamperMember.status).toBe(404);

    // Outsider gets 403 FORBIDDEN on Masjid A and Masjid B
    const outsiderRead = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidAId}`, {
        headers: { cookie: outsider.cookie },
      }),
      env,
    );
    expect(outsiderRead.status).toBe(403);

    // Revoking userA from Masjid B immediately removes access to Masjid B
    const userAMemberInB = membersB.data.find((m) => m.email === 'lintas@masjid.id');
    if (!userAMemberInB) throw new Error('userA member in B missing');
    const revokeUserAInB = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidBId}/members/${userAMemberInB.id}`, {
        method: 'DELETE',
        headers: { cookie: adminB.cookie },
      }),
      env,
    );
    expect(revokeUserAInB.status).toBe(200);

    const readBAfterRevoke = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidBId}`, {
        headers: { cookie: userA.cookie },
      }),
      env,
    );
    expect(readBAfterRevoke.status).toBe(403);

    // Treasurer and secretary also get 403 on masjid:admin and members:admin endpoints
    for (const role of ['treasurer', 'secretary'] as const) {
      const roleUser = await registerUser(app, env, {
        name: `User ${role}`,
        email: `${role}@masjid.id`,
        password: `password-${role}-123`,
      });
      const roleInvRes = await app.fetch(
        new Request(`http://localhost/api/masjids/${masjidBId}/invites`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: adminB.cookie },
          body: JSON.stringify({ role }),
        }),
        env,
      );
      const roleInvBody = (await roleInvRes.json()) as ApiResult<CreatedInviteDto>;
      if (!roleInvBody.ok) throw new Error('role invite failed');
      const roleAccept = await app.fetch(
        new Request(`http://localhost/api/invites/${roleInvBody.data.token}/accept`, {
          method: 'POST',
          headers: { cookie: roleUser.cookie },
        }),
        env,
      );
      expect(roleAccept.status).toBe(200);

      const rolePatch = await app.fetch(
        new Request(`http://localhost/api/masjids/${masjidBId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: roleUser.cookie },
          body: JSON.stringify({ city: 'Coba Ubah' }),
        }),
        env,
      );
      expect(rolePatch.status).toBe(403);

      const roleInvite = await app.fetch(
        new Request(`http://localhost/api/masjids/${masjidBId}/invites`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: roleUser.cookie },
          body: JSON.stringify({ role: 'auditor' }),
        }),
        env,
      );
      expect(roleInvite.status).toBe(403);
    }

    // Revoked member can be re-invited and reactivated with new role; active member gets 409 without burning invite
    const reinviteRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidBId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminB.cookie },
        body: JSON.stringify({ role: 'treasurer' }),
      }),
      env,
    );
    const reinviteBody = (await reinviteRes.json()) as ApiResult<CreatedInviteDto>;
    if (!reinviteBody.ok) throw new Error('reinvite failed');

    // Listing invites never exposes raw token or token_hash
    const listInvitesRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidBId}/invites`, {
        headers: { cookie: adminB.cookie },
      }),
      env,
    );
    expect(listInvitesRes.status).toBe(200);
    const listInvitesRaw = await listInvitesRes.text();
    expect(listInvitesRaw).not.toContain(reinviteBody.data.token);
    expect(listInvitesRaw).not.toContain('token_hash');

    // AdminB (already active member) trying to accept gets 409 CONFLICT and does not burn the invite
    const selfAccept = await app.fetch(
      new Request(`http://localhost/api/invites/${reinviteBody.data.token}/accept`, {
        method: 'POST',
        headers: { cookie: adminB.cookie },
      }),
      env,
    );
    expect(selfAccept.status).toBe(409);

    // Revoked userA accepts the same unburned invite -> reactivated as treasurer
    const reactivated = await app.fetch(
      new Request(`http://localhost/api/invites/${reinviteBody.data.token}/accept`, {
        method: 'POST',
        headers: { cookie: userA.cookie },
      }),
      env,
    );
    expect(reactivated.status).toBe(200);
    const reactivatedBody = (await reactivated.json()) as ApiResult<MasjidMembershipSummaryDto>;
    expect(reactivatedBody.ok).toBe(true);
    if (reactivatedBody.ok) {
      expect(reactivatedBody.data.role).toBe('treasurer');
      expect(reactivatedBody.data.status).toBe('active');
    }
  });

  test('rate limits registration per IP, resets expired login window, returns 404 for unknown routes, and hashes passwords with PBKDF2', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    // Direct crypto verification
    const { hashHex, saltHex } = await hashPassword('rahasia-masjid-2026');
    expect(hashHex).toMatch(/^[0-9a-f]{64}$/);
    expect(saltHex).toMatch(/^[0-9a-f]{32}$/);
    expect(await verifyPassword('rahasia-masjid-2026', hashHex, saltHex)).toBe(true);
    expect(await verifyPassword('salah-sandi-2026', hashHex, saltHex)).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);

    // 10 failed register attempts from same IP -> 11th returns 429 RATE_LIMITED
    for (let i = 0; i < 10; i += 1) {
      const failReg = await app.fetch(
        new Request('http://localhost/api/auth/register', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.99' },
          body: JSON.stringify({ name: 'Test', email: 'test@masjid.id', password: 'short' }),
        }),
        env,
      );
      expect(failReg.status).toBe(400);
    }
    const limitedReg = await app.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.99' },
        body: JSON.stringify({
          name: 'Test',
          email: 'test@masjid.id',
          password: 'sandi-panjang-123',
        }),
      }),
      env,
    );
    expect(limitedReg.status).toBe(429);

    // Backdating window_start_ms > 15 minutes ago lifts the rate limit
    await ctx.db
      .prepare('UPDATE auth_rate_limits SET window_start_ms = ? WHERE key = ?')
      .bind(Date.now() - 16 * 60 * 1000, 'register:203.0.113.99')
      .run();
    const afterWindowReg = await app.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.99' },
        body: JSON.stringify({
          name: 'Test',
          email: 'test@masjid.id',
          password: 'sandi-panjang-123',
        }),
      }),
      env,
    );
    expect(afterWindowReg.status).toBe(201);

    // Stored password in D1 is hashed, never plaintext
    const storedUser = await ctx.db
      .prepare('SELECT password_hash, password_salt FROM users WHERE email = ?')
      .bind('test@masjid.id')
      .first<{ password_hash: string; password_salt: string }>();
    expect(storedUser?.password_hash).not.toBe('sandi-panjang-123');
    expect(storedUser?.password_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(storedUser?.password_salt).toMatch(/^[0-9a-f]{32}$/);

    // Unknown /api/* route returns structured JSON 404; non-API without ASSETS returns 404
    const unknownApi = await app.fetch(new Request('http://localhost/api/tidak-ada'), env);
    expect(unknownApi.status).toBe(404);
    const unknownApiBody = (await unknownApi.json()) as ApiResult<never>;
    expect(unknownApiBody.ok).toBe(false);
    if (!unknownApiBody.ok) expect(unknownApiBody.error.code).toBe('NOT_FOUND');

    const noAssets = await app.fetch(new Request('http://localhost/halaman-lain'), env);
    expect(noAssets.status).toBe(404);
  });

  test('validateRasterDataUrl checks magic bytes and byte size cap directly', () => {
    expect(validateRasterDataUrl(PNG_1X1).ok).toBe(true);
    expect(validateRasterDataUrl(VALID_JPEG).ok).toBe(true);
    expect(validateRasterDataUrl(VALID_WEBP).ok).toBe(true);
    expect(validateRasterDataUrl(FAKE_SVG_AS_PNG).ok).toBe(false);
    expect(validateRasterDataUrl(RAW_SVG).ok).toBe(false);
    expect(validateRasterDataUrl(JPEG_DISGUISED_AS_PNG).ok).toBe(false);
    expect(validateRasterDataUrl(makeOversizedPng()).ok).toBe(false);
    expect(validateRasterDataUrl('data:image/png;base64,').ok).toBe(false);
    expect(validateRasterDataUrl('not-a-data-url').ok).toBe(false);
  });

  test('does not reset IP registration rate limit on a successful throwaway registration', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    // Seed an existing account from another IP so probing it fails with 409 EMAIL_EXISTS
    const victim = await registerUser(
      app,
      env,
      { name: 'Korban', email: 'korban@masjid.id', password: 'password-korban-123' },
      '198.51.100.10',
    );
    expect(victim.res.status).toBe(201);

    const attackerIp = '203.0.113.150';
    for (let i = 0; i < 9; i += 1) {
      const probe = await registerUser(
        app,
        env,
        { name: 'Probe', email: 'korban@masjid.id', password: 'password-probe-123' },
        attackerIp,
      );
      expect(probe.res.status).toBe(409);
    }

    // Successful throwaway registration must NOT clear the IP failure counter
    const throwaway = await registerUser(
      app,
      env,
      { name: 'Buangan', email: 'buangan@masjid.id', password: 'password-buangan-123' },
      attackerIp,
    );
    expect(throwaway.res.status).toBe(201);

    // 10th total failure in the same 15-minute window
    const tenthFail = await registerUser(
      app,
      env,
      { name: 'Probe 10', email: 'korban@masjid.id', password: 'password-probe-123' },
      attackerIp,
    );
    expect(tenthFail.res.status).toBe(409);

    // Next attempt from the same IP is rate limited with 429 RATE_LIMITED
    const blocked = await registerUser(
      app,
      env,
      { name: 'Berikutnya', email: 'berikutnya@masjid.id', password: 'password-berikut-123' },
      attackerIp,
    );
    expect(blocked.res.status).toBe(429);
    expect(blocked.body.ok).toBe(false);
    if (!blocked.body.ok) {
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
    }
  });

  test('re-emits Set-Cookie and extends D1 expires_at on sliding session refresh', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const reg = await registerUser(app, env, {
      name: 'Bendahara Sesi',
      email: 'sesi@masjid.id',
      password: 'password-sesi-123',
    });
    expect(reg.res.status).toBe(201);
    if (!reg.body.ok) throw new Error('register failed');
    const cookiePair = reg.cookie.split(';')[0] ?? '';

    // Fresh session (> 15 days left) does not re-emit Set-Cookie
    const freshMe = await app.fetch(
      new Request('http://localhost/api/auth/me', { headers: { cookie: cookiePair } }),
      env,
    );
    expect(freshMe.status).toBe(200);
    expect(freshMe.headers.get('set-cookie')).toBeNull();

    // Backdate expires_at to 10 days from now (< 15 days sliding threshold)
    const tenDaysFromNowIso = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    await ctx.db
      .prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?')
      .bind(tenDaysFromNowIso, reg.body.data.user.id)
      .run();

    const refreshedMe = await app.fetch(
      new Request('http://localhost/api/auth/me', { headers: { cookie: cookiePair } }),
      env,
    );
    expect(refreshedMe.status).toBe(200);

    const refreshedCookie = refreshedMe.headers.get('set-cookie') ?? '';
    expect(refreshedCookie).toContain(cookiePair);
    expect(refreshedCookie).toContain('HttpOnly');
    expect(refreshedCookie).toContain('Secure');
    expect(refreshedCookie).toContain('SameSite=Lax');
    expect(refreshedCookie).toContain('Max-Age=2592000');

    const storedSession = await ctx.db
      .prepare('SELECT expires_at FROM sessions WHERE user_id = ?')
      .bind(reg.body.data.user.id)
      .first<{ expires_at: string }>();
    expect(storedSession).not.toBeNull();
    expect(Date.parse(storedSession?.expires_at ?? '')).toBeGreaterThan(
      Date.now() + 29 * 24 * 60 * 60 * 1000,
    );
  });

  test('prevents burning a second invite during concurrent invite acceptance by the same user', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Race',
      email: 'ketua-race@masjid.id',
      password: 'password-ketua-race-123',
    });
    const calon = await registerUser(app, env, {
      name: 'Calon Pengurus',
      email: 'calon@masjid.id',
      password: 'password-calon-123',
    });
    const cadangan = await registerUser(app, env, {
      name: 'Cadangan',
      email: 'cadangan@masjid.id',
      password: 'password-cadangan-123',
    });
    if (!calon.body.ok) throw new Error('calon register failed');
    const calonUserId = calon.body.data.user.id;

    const created = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Mizan',
      slug: 'al-mizan',
    });
    if (!created.body.ok) throw new Error('masjid creation failed');
    const masjidId = created.body.data.id;

    const inv1Res = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'treasurer' }),
      }),
      env,
    );
    const inv2Res = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'auditor' }),
      }),
      env,
    );
    const inv1Body = (await inv1Res.json()) as ApiResult<CreatedInviteDto>;
    const inv2Body = (await inv2Res.json()) as ApiResult<CreatedInviteDto>;
    if (!inv1Body.ok || !inv2Body.ok) throw new Error('invite setup failed');
    const inv1 = inv1Body.data;
    const inv2 = inv2Body.data;

    const [res1, res2] = await Promise.all([
      app.fetch(
        new Request(`http://localhost/api/invites/${inv1.token}/accept`, {
          method: 'POST',
          headers: { cookie: calon.cookie },
        }),
        env,
      ),
      app.fetch(
        new Request(`http://localhost/api/invites/${inv2.token}/accept`, {
          method: 'POST',
          headers: { cookie: calon.cookie },
        }),
        env,
      ),
    ]);

    const body1 = (await res1.json()) as ApiResult<MasjidMembershipSummaryDto>;
    const body2 = (await res2.json()) as ApiResult<MasjidMembershipSummaryDto>;
    const outcomes = [
      { invite: inv1, status: res1.status, body: body1 },
      { invite: inv2, status: res2.status, body: body2 },
    ];

    expect(outcomes.map((o) => o.status).sort((a, b) => a - b)).toEqual([200, 409]);

    const winner = outcomes.find((o) => o.status === 200);
    const loser = outcomes.find((o) => o.status === 409);
    if (winner === undefined || loser === undefined) throw new Error('expected one 200 and one 409');

    expect(winner.body.ok).toBe(true);
    if (winner.body.ok) {
      expect(winner.body.data.role).toBe(winner.invite.role);
    }
    expect(loser.body.ok).toBe(false);
    if (!loser.body.ok) {
      expect(loser.body.error.code).toBe('CONFLICT');
    }

    // Winning invite is used; losing invite remains unburned (used_at IS NULL)
    const winnerRow = await ctx.db
      .prepare('SELECT used_by_user_id, used_at FROM invites WHERE id = ?')
      .bind(winner.invite.id)
      .first<{ used_by_user_id: string | null; used_at: string | null }>();
    const loserRow = await ctx.db
      .prepare('SELECT used_by_user_id, used_at FROM invites WHERE id = ?')
      .bind(loser.invite.id)
      .first<{ used_by_user_id: string | null; used_at: string | null }>();
    expect(winnerRow?.used_by_user_id).toBe(calonUserId);
    expect(winnerRow?.used_at).not.toBeNull();
    expect(loserRow?.used_by_user_id).toBeNull();
    expect(loserRow?.used_at).toBeNull();

    // Membership role matches the winning invite; only 1 accept_invite audit event exists
    const memberRow = await ctx.db
      .prepare('SELECT role, status FROM memberships WHERE masjid_id = ? AND user_id = ?')
      .bind(masjidId, calonUserId)
      .first<{ role: string; status: string }>();
    expect(memberRow).toEqual({ role: winner.invite.role, status: 'active' });

    const auditRows = await ctx.db
      .prepare("SELECT entity_ids_json FROM audit_events WHERE masjid_id = ? AND action = 'accept_invite'")
      .bind(masjidId)
      .all<{ entity_ids_json: string }>();
    expect(auditRows.results).toEqual([{ entity_ids_json: JSON.stringify([winner.invite.id]) }]);

    // Unburned invite can still be accepted by another user
    const otherAccept = await app.fetch(
      new Request(`http://localhost/api/invites/${loser.invite.token}/accept`, {
        method: 'POST',
        headers: { cookie: cadangan.cookie },
      }),
      env,
    );
    expect(otherAccept.status).toBe(200);
  });

  test('preserves concurrent status=revoked on role-only member patch and writes atomic audit events', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const admin = await registerUser(app, env, {
      name: 'Ketua Patch',
      email: 'ketua-patch@masjid.id',
      password: 'password-ketua-patch-123',
    });
    const staff = await registerUser(app, env, {
      name: 'Staf Patch',
      email: 'staf-patch@masjid.id',
      password: 'password-staf-patch-123',
    });
    const other = await registerUser(app, env, {
      name: 'Pengguna Lain',
      email: 'lain-patch@masjid.id',
      password: 'password-lain-patch-123',
    });

    const created = await createMasjid(app, env, admin.cookie, {
      name: 'Masjid Al-Huda',
      slug: 'al-huda',
    });
    if (!created.body.ok) throw new Error('masjid creation failed');
    const masjidId = created.body.data.id;

    // Add staff as treasurer
    const staffInvRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'treasurer' }),
      }),
      env,
    );
    const staffInvBody = (await staffInvRes.json()) as ApiResult<CreatedInviteDto>;
    if (!staffInvBody.ok) throw new Error('staff invite failed');

    const staffJoin = await app.fetch(
      new Request(`http://localhost/api/invites/${staffInvBody.data.token}/accept`, {
        method: 'POST',
        headers: { cookie: staff.cookie },
      }),
      env,
    );
    expect(staffJoin.status).toBe(200);

    const membersRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/members`, {
        headers: { cookie: admin.cookie },
      }),
      env,
    );
    const membersBody = (await membersRes.json()) as ApiResult<MemberDto[]>;
    if (!membersBody.ok) throw new Error('members list failed');
    const adminMember = membersBody.data.find((m) => m.email === 'ketua-patch@masjid.id');
    const staffMember = membersBody.data.find((m) => m.email === 'staf-patch@masjid.id');
    if (adminMember === undefined || staffMember === undefined) throw new Error('members missing');

    // Concurrent status='revoked' and role='auditor' patches must not reactivate the revoked member
    const [revokeRes, roleRes] = await Promise.all([
      app.fetch(
        new Request(`http://localhost/api/masjids/${masjidId}/members/${staffMember.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: admin.cookie },
          body: JSON.stringify({ status: 'revoked' }),
        }),
        env,
      ),
      app.fetch(
        new Request(`http://localhost/api/masjids/${masjidId}/members/${staffMember.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: admin.cookie },
          body: JSON.stringify({ role: 'auditor' }),
        }),
        env,
      ),
    ]);
    expect(revokeRes.status).toBe(200);
    expect(roleRes.status).toBe(200);

    const staffRow = await ctx.db
      .prepare('SELECT role, status FROM memberships WHERE id = ?')
      .bind(staffMember.id)
      .first<{ role: string; status: string }>();
    expect(staffRow).toEqual({ role: 'auditor', status: 'revoked' });

    const staffAudits = await ctx.db
      .prepare(
        "SELECT id FROM audit_events WHERE masjid_id = ? AND action = 'update_member' AND entity_ids_json = ?",
      )
      .bind(masjidId, JSON.stringify([staffMember.id]))
      .all<{ id: string }>();
    expect(staffAudits.results).toHaveLength(2);

    // Blocked last-admin demotion writes ZERO audit_events
    const blockedAdmin = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/members/${adminMember.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'treasurer' }),
      }),
      env,
    );
    expect(blockedAdmin.status).toBe(409);

    const adminAudits = await ctx.db
      .prepare(
        "SELECT id FROM audit_events WHERE masjid_id = ? AND action = 'update_member' AND entity_ids_json = ?",
      )
      .bind(masjidId, JSON.stringify([adminMember.id]))
      .all<{ id: string }>();
    expect(adminAudits.results).toHaveLength(0);

    // Atomic revokeMasjidInvite: concurrent revokes emit exactly 1 revoke_invite audit row
    const invToRevokeRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'secretary' }),
      }),
      env,
    );
    const invToRevokeBody = (await invToRevokeRes.json()) as ApiResult<CreatedInviteDto>;
    if (!invToRevokeBody.ok) throw new Error('invite to revoke failed');
    const invToRevokeId = invToRevokeBody.data.id;

    const [del1, del2] = await Promise.all([
      app.fetch(
        new Request(`http://localhost/api/masjids/${masjidId}/invites/${invToRevokeId}`, {
          method: 'DELETE',
          headers: { cookie: admin.cookie },
        }),
        env,
      ),
      app.fetch(
        new Request(`http://localhost/api/masjids/${masjidId}/invites/${invToRevokeId}`, {
          method: 'DELETE',
          headers: { cookie: admin.cookie },
        }),
        env,
      ),
    ]);
    expect(del1.status).toBe(200);
    expect(del2.status).toBe(200);

    const revokeAudits = await ctx.db
      .prepare(
        "SELECT id FROM audit_events WHERE masjid_id = ? AND action = 'revoke_invite' AND entity_ids_json = ?",
      )
      .bind(masjidId, JSON.stringify([invToRevokeId]))
      .all<{ id: string }>();
    expect(revokeAudits.results).toHaveLength(1);

    // Revoking an already-used invite returns 410 and writes 0 revoke_invite audit rows
    const invUsedRes = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({ role: 'auditor' }),
      }),
      env,
    );
    const invUsedBody = (await invUsedRes.json()) as ApiResult<CreatedInviteDto>;
    if (!invUsedBody.ok) throw new Error('used invite create failed');

    const usedAccept = await app.fetch(
      new Request(`http://localhost/api/invites/${invUsedBody.data.token}/accept`, {
        method: 'POST',
        headers: { cookie: other.cookie },
      }),
      env,
    );
    expect(usedAccept.status).toBe(200);

    const revokeUsed = await app.fetch(
      new Request(`http://localhost/api/masjids/${masjidId}/invites/${invUsedBody.data.id}`, {
        method: 'DELETE',
        headers: { cookie: admin.cookie },
      }),
      env,
    );
    expect(revokeUsed.status).toBe(410);

    const usedRevokeAudits = await ctx.db
      .prepare(
        "SELECT id FROM audit_events WHERE masjid_id = ? AND action = 'revoke_invite' AND entity_ids_json = ?",
      )
      .bind(masjidId, JSON.stringify([invUsedBody.data.id]))
      .all<{ id: string }>();
    expect(usedRevokeAudits.results).toHaveLength(0);
  });
});
