import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { createTestDb, splitSqlStatements } from './support/test-db';

test('upgrade preserves old postings, totals and locked currency', async () => {
  const migrationSql = ['1', '2', '3'].map((n) =>
    readFileSync('migrations/000' + n + '_wave' + n + '.sql', 'utf8')).join('\n');
  const { db, dispose } = await createTestDb({ migrationSql });
  try {
    const seed = `
      INSERT INTO users(id,email,name,password_hash,password_salt,created_at) VALUES('u','u@test.invalid','U','h','s','t');
      INSERT INTO masjids(id,slug,name,time_zone,start_date,created_at) VALUES('m','old','Old','Asia/Jakarta','2026-01-01','t');
      INSERT INTO accounts(id,masjid_id,name) VALUES('a','m','Cash');
      INSERT INTO funds(id,masjid_id,name) VALUES('f','m','Fund');
      INSERT INTO entries(id,masjid_id,command_id,kind,date,created_by_user_id,created_at) VALUES
        ('e','m','c','opening','2026-01-01','u','t'),('e2','m','c2','expense','2026-01-02','u','t');
      INSERT INTO postings VALUES('p','m','e','f','a',12501),('p2','m','e2','f','a',-501);
    `;
    await db.batch(splitSqlStatements(seed).map((sql) => db.prepare(sql)));
    const rows = async () => (await db.prepare('SELECT * FROM postings ORDER BY id').all()).results;
    const before = await rows();
    const sql = readFileSync('migrations/0004_currency.sql', 'utf8');
    await db.batch(splitSqlStatements(sql).map((q) => db.prepare(q)));
    expect(await rows()).toEqual(before);
    expect(await db.prepare('SELECT SUM(amount) AS total FROM postings').first('total')).toBe(12000);
    expect(await db.prepare('SELECT currency FROM masjids').first('currency')).toBe('IDR');
    await expect(db.prepare("UPDATE masjids SET currency='USD'").run()).rejects.toThrow(/immutable/);
    const add = db.prepare("INSERT INTO masjids(id,slug,name,time_zone,start_date,created_at,currency) VALUES(?,?,'New','Asia/Jakarta','2026-01-01','t',?)");
    for (const code of ['USD', 'MYR', 'SAR']) await add.bind(code, code, code).run();
    await expect(add.bind('bad', 'bad', 'EUR').run()).rejects.toThrow(/CHECK/);
  } finally {
    await dispose();
  }
});
