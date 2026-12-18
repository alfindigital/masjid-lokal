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

describe('0001_wave1.sql + 0002_wave2.sql D1 migrations', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test('creates all 18 Wave 1 + Wave 2 tables and excludes Wave 3 tables', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const rows = await ctx.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all<{ name: string }>();
    const tableNames = rows.results.map((r) => r.name);
    expect(tableNames).toEqual([
      'accounts',
      'announcements',
      'audit_events',
      'auth_rate_limits',
      'categories',
      'entries',
      'friday_schedules',
      'fund_targets',
      'funds',
      'inventory_items',
      'inventory_logs',
      'invites',
      'masjids',
      'memberships',
      'postings',
      'regular_studies',
      'sessions',
      'users',
    ]);

    const wave3Tables = [
      'zakat_periods',
      'zakat_receipts',
      'zakat_mustahiks',
      'zakat_distributions',
      'qurban_periods',
      'qurban_animals',
      'qurban_participants',
      'qurban_distributions',
      'tv_settings',
    ];
    for (const wave3 of wave3Tables) {
      expect(tableNames).not.toContain(wave3);
    }
  });

  test('creates all expected Wave 1 + Wave 2 indexes', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const rows = await ctx.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all<{ name: string }>();
    expect(rows.results.map((r) => r.name)).toEqual([
      'idx_accounts_masjid',
      'idx_announcements_masjid_dates',
      'idx_audit_masjid_time',
      'idx_categories_masjid',
      'idx_entries_masjid_date',
      'idx_friday_schedules_masjid_date',
      'idx_funds_masjid',
      'idx_inventory_items_masjid_cond',
      'idx_inventory_logs_item_time',
      'idx_invites_masjid',
      'idx_memberships_masjid',
      'idx_memberships_user',
      'idx_postings_entry',
      'idx_postings_masjid_cell',
      'idx_regular_studies_masjid_day',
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

  test('enforces Wave 2 UNIQUE, CHECK, and ON DELETE CASCADE constraints', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    await seedBase(ctx.db);

    // friday_schedules UNIQUE (masjid_id, friday_date) scoped per masjid
    await ctx.db
      .prepare(
        `INSERT INTO friday_schedules (id, masjid_id, friday_date, khatib, updated_by_user_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind('fs-1', 'm-1', '2026-12-18', 'Ust. Ahmad', 'u-1', NOW)
      .run();
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO friday_schedules (id, masjid_id, friday_date, khatib, updated_by_user_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind('fs-dup', 'm-1', '2026-12-18', 'Ust. Lain', 'u-1', NOW)
        .run(),
    ).rejects.toThrow(/UNIQUE/i);
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO friday_schedules (id, masjid_id, friday_date, khatib, updated_by_user_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind('fs-m2', 'm-2', '2026-12-18', 'Ust. Ahmad', 'u-1', NOW)
        .run(),
    ).resolves.toBeDefined();

    // regular_studies CHECK day_of_week BETWEEN 0 AND 6
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO regular_studies (id, masjid_id, title, day_of_week, start_time, speaker, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind('rs-bad', 'm-1', 'Kajian', 7, '05:30', 'Ust. Ali', NOW)
        .run(),
    ).rejects.toThrow(/CHECK/i);

    // announcements CHECK (ends_at IS NULL OR ends_at >= starts_at)
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO announcements (id, masjid_id, title, body, starts_at, ends_at, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind('ann-bad-dates', 'm-1', 'Pengumuman', 'Isi', '2026-12-20', '2026-12-19', 'u-1', NOW)
        .run(),
    ).rejects.toThrow(/CHECK/i);
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO announcements (id, masjid_id, title, body, starts_at, ends_at, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind('ann-valid-equal', 'm-1', 'Pengumuman', 'Isi', '2026-12-20', '2026-12-20', 'u-1', NOW)
        .run(),
    ).resolves.toBeDefined();
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO announcements (id, masjid_id, title, body, starts_at, ends_at, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind('ann-valid-open', 'm-1', 'Pengumuman', 'Isi', '2026-12-20', null, 'u-1', NOW)
        .run(),
    ).resolves.toBeDefined();

    // inventory_items UNIQUE (masjid_id, code), CHECK quantity >= 0, CHECK condition
    await ctx.db
      .prepare(
        `INSERT INTO inventory_items (id, masjid_id, code, name, quantity, condition, source, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('inv-1', 'm-1', 'INV-001', 'Sound System', 2, 'good', 'wakaf', NOW)
      .run();
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO inventory_items (id, masjid_id, code, name, quantity, condition, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind('inv-dup', 'm-1', 'INV-001', 'Karpet', 1, 'good', 'beli', NOW)
        .run(),
    ).rejects.toThrow(/UNIQUE/i);
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO inventory_items (id, masjid_id, code, name, quantity, condition, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind('inv-m2', 'm-2', 'INV-001', 'Sound System', 1, 'good', 'beli', NOW)
        .run(),
    ).resolves.toBeDefined();
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO inventory_items (id, masjid_id, code, name, quantity, condition, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind('inv-neg', 'm-1', 'INV-002', 'Mic', -1, 'good', 'beli', NOW)
        .run(),
    ).rejects.toThrow(/CHECK/i);
    await expect(
      ctx.db
        .prepare(
          `INSERT INTO inventory_items (id, masjid_id, code, name, quantity, condition, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind('inv-cond', 'm-1', 'INV-003', 'Mic', 1, 'broken', 'beli', NOW)
        .run(),
    ).rejects.toThrow(/CHECK/i);

    // inventory_logs ON DELETE CASCADE from inventory_items
    await ctx.db
      .prepare(
        `INSERT INTO inventory_logs (id, masjid_id, item_id, actor_user_id, action, delta_qty, condition_after, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('log-1', 'm-1', 'inv-1', 'u-1', 'create', 2, 'good', 'Awal', NOW)
      .run();
    await ctx.db.prepare('DELETE FROM inventory_items WHERE id = ?').bind('inv-1').run();
    const logsLeft = await ctx.db
      .prepare('SELECT COUNT(*) AS count FROM inventory_logs WHERE item_id = ?')
      .bind('inv-1')
      .first<{ count: number }>();
    expect(logsLeft?.count).toBe(0);
  });
});
