import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Miniflare } from 'miniflare';

const MIGRATIONS_DIR = resolve(process.cwd(), 'migrations');

export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i] ?? '';
    const next = sql[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        current += ch;
      }
      continue;
    }

    if (!inSingleQuote && ch === '-' && next === '-') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === ';') {
      const trimmed = current.trim();
      if (/^CREATE TRIGGER\b/i.test(trimmed) && !/\bEND$/i.test(trimmed)) {
        current += ch;
        continue;
      }
      if (trimmed.length > 0) statements.push(trimmed);
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail.length > 0) statements.push(tail);
  return statements;
}

function loadMigrationStatements(dir: string): string[] {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  return files.flatMap((file) =>
    splitSqlStatements(readFileSync(resolve(dir, file), 'utf8')),
  );
}

const MIGRATION_STATEMENTS = loadMigrationStatements(MIGRATIONS_DIR);

export interface CreateTestDbOptions {
  migrationSql?: string;
}

export async function createTestDb(
  options?: CreateTestDbOptions,
): Promise<{ db: D1Database; dispose: () => Promise<void> }> {
  const statements =
    options?.migrationSql !== undefined
      ? splitSqlStatements(options.migrationSql)
      : MIGRATION_STATEMENTS;

  const mf = new Miniflare({
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name: 'test-worker',
          compatibilityDate: '2026-12-01',
          manifest: {
            mainModule: 'index.js',
            modules: {
              'index.js': {
                type: 'esm',
                contents: 'export default { fetch() { return new Response("ok"); } };',
              },
            },
          },
          env: {
            DB: { type: 'd1', id: 'test-masjid-db' },
          },
        },
      },
    ],
  });
  try {
    const db = await mf.getD1Database('DB');
    if (statements.length > 0) {
      await db.batch(statements.map((stmt) => db.prepare(stmt)));
    }
    return {
      db,
      dispose: async () => {
        await mf.dispose();
      },
    };
  } catch (err) {
    await mf.dispose();
    throw err;
  }
}
