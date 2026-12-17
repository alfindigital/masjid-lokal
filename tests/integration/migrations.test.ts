import { Miniflare } from 'miniflare';
import { afterEach, describe, expect, test, vi } from 'vitest';
import worker from '../../src/worker/index';
import { createTestDb } from './support/test-db';

const NOW = '2026-12-17T08:00:00.000Z';

async function seedBase(db: D1Database): Promise<void> {
  await db
    .prepare(
      'INSERT INTO users (id, email, name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind('u-1', 'admin@masjid.test', 'Admin', 'hash-1', 'salt-1', NOW)
    .run();
  await db
    .prepare(
      'INSERT INTO masjids (id, slug, name, time_zone, start_date, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind('m-1', 'masjid-al-ikhlas', 'Masjid Al-Ikhlas', 'Asia/Jakarta', '2026-12-01', NOW)
    .run();
  await db
    .prepare(
      'INSERT INTO masjids (id, slug, name, time_zone, start_date, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind('m-2', 'masjid-an-nur', 'Masjid An-Nur', 'Asia/Makassar', '2026-12-01', NOW)
    .run();
}

describe('0001_wave1.sql D1 migration', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test('creates all 13 Wave 1 tables and excludes Wave 2/3 tables', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const rows = await ctx.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all<{ name: string }>();
    expect(rows.results.map((r) => r.name)).toEqual([
      'accounts',
      'audit_events',
      'auth_rate_limits',
      'categories',
      'entries',
      'fund_targets',
      'funds',
      'invites',
      'masjids',
      'memberships',
      'postings',
      'sessions',
      'users',
    ]);
  });

  test('creates all expected Wave 1 indexes', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const rows = await ctx.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all<{ name: string }>();
    expect(rows.results.map((r) => r.name)).toEqual([
      'idx_accounts_masjid',
      'idx_audit_masjid_time',
      'idx_categories_masjid',
      'idx_entries_masjid_date',
      'idx_funds_masjid',
      'idx_invites_masjid',
      'idx_memberships_masjid',
      'idx_memberships_user',
      'idx_postings_entry',
      'idx_postings_masjid_cell',
      'idx_sessions_user',
      'idx_targets_masjid',
    ]);
  });

  test('enforces unique constraints including per-masjid command_id idempotency', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    await seedBase(ctx.db);

    await expect(
      ctx.db
        .prepare(
          'INSERT INTO users (id, email, name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind('u-dup', 'admin@masjid.test', 'Dup', 'h', 's', NOW)
        .run(),
    ).rejects.toThrow(/UNIQUE/i);

    await expect(
      ctx.db
        .prepare(
          'INSERT INTO masjids (id, slug, name, time_zone, start_date, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind('m-dup', 'masjid-al-ikhlas', 'Dup', 'Asia/Jakarta', '2026-12-01', NOW)
        .run(),
    ).rejects.toThrow(/UNIQUE/i);

    await ctx.db
      .prepare(
        'INSERT INTO memberships (id, masjid_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind('mem-1', 'm-1', 'u-1', 'admin', NOW)
      .run();
    await expect(
      ctx.db
        .prepare(
          'INSERT INTO memberships (id, masjid_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('mem-2', 'm-1', 'u-1', 'treasurer', NOW)
        .run(),
    ).rejects.toThrow(/UNIQUE/i);

    await ctx.db
      .prepare(
        'INSERT INTO entries (id, masjid_id, command_id, kind, date, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind('e-1', 'm-1', 'cmd-shared', 'income', '2026-12-17', 'u-1', NOW)
      .run();
    // Same command_id in the same masjid must fail
    await expect(
      ctx.db
        .prepare(
          'INSERT INTO entries (id, masjid_id, command_id, kind, date, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .bind('e-2', 'm-1', 'cmd-shared', 'income', '2026-12-17', 'u-1', NOW)
        .run(),
    ).rejects.toThrow(/UNIQUE/i);
    // Same command_id in a different masjid is isolated and allowed
    await expect(
      ctx.db
        .prepare(
          'INSERT INTO entries (id, masjid_id, command_id, kind, date, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .bind('e-3', 'm-2', 'cmd-shared', 'income', '2026-12-17', 'u-1', NOW)
        .run(),
    ).resolves.toBeDefined();
  });

  test('enforces CHECK and FOREIGN KEY constraints', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    await seedBase(ctx.db);

    await expect(
      ctx.db
        .prepare(
          'INSERT INTO masjids (id, slug, name, time_zone, start_date, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind('m-bad-tz', 'bad-tz', 'Bad TZ', 'UTC', '2026-12-01', NOW)
        .run(),
    ).rejects.toThrow(/CHECK/i);

    await expect(
      ctx.db
        .prepare(
          'INSERT INTO fund_targets (id, masjid_id, title, target_amount, start_date, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind('t-zero', 'm-1', 'Target 0', 0, '2026-12-01', NOW)
        .run(),
    ).rejects.toThrow(/CHECK/i);

    await expect(
      ctx.db
        .prepare(
          'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('s-orphan', 'non-existent-user', 'tok-1', NOW, NOW)
        .run(),
    ).rejects.toThrow(/FOREIGN KEY/i);
  });

  test('disposes Miniflare instance when migration SQL fails', async () => {
    const disposeSpy = vi.spyOn(Miniflare.prototype, 'dispose');
    try {
      await expect(
        createTestDb({ migrationSql: 'CREATE TABLE broken (;' }),
      ).rejects.toThrow(/SQLITE_ERROR|syntax error/i);
      expect(disposeSpy).toHaveBeenCalledTimes(1);
    } finally {
      disposeSpy.mockRestore();
    }
  });

  test('worker entrypoint compiles and serves /api/health and ASSETS fallback with WorkerEnv', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;

    const healthRes = await worker.fetch(new Request('http://localhost/api/health'), { DB: ctx.db });
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, data: { status: 'ready' } });

    const assetRes = await worker.fetch(new Request('http://localhost/'), {
      DB: ctx.db,
      ASSETS: {
        fetch: () => Promise.resolve(new Response('spa-index', { status: 200 })),
      },
    });
    expect(assetRes.status).toBe(200);
    expect(await assetRes.text()).toBe('spa-index');
  });
});
