export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const RATE_LIMIT_MAX_FAILURES = 10;

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp !== undefined && cfIp.length > 0) return cfIp;

  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded !== null) {
    const first = forwarded.split(',')[0]?.trim();
    if (first !== undefined && first.length > 0) return first;
  }

  return 'unknown';
}

export function loginRateLimitKey(ip: string, normalizedEmail: string): string {
  return `login:${ip}:${normalizedEmail}`;
}

export function registerRateLimitKey(ip: string): string {
  return `register:${ip}`;
}

export function clientNetwork(ip: string): string {
  if (!ip.includes(':')) return ip;
  try {
    const address = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    const [left = '', right = ''] = address.split('::');
    const head = left ? left.split(':') : [];
    const tail = right ? right.split(':') : [];
    const zeros = Array<string>(8 - head.length - tail.length).fill('0');
    return [...head, ...zeros, ...tail].slice(0, 4).join(':') + '::/64';
  } catch {
    return 'unknown';
  }
}

const HOUR_MS = 60 * 60 * 1000;
export const ACCOUNT_LIMIT = 15;

function cleanup(db: D1Database, nowMs: number) {
  return db.prepare(
    `DELETE FROM auth_rate_limits WHERE key IN (
       SELECT key FROM auth_rate_limits
       WHERE window_start_ms <= CASE WHEN key GLOB 'accounts:*' THEN ? ELSE ? END
       LIMIT 50
     )`,
  ).bind(nowMs - HOUR_MS, nowMs - RATE_LIMIT_WINDOW_MS);
}

export function isAccountLimitReached(db: D1Database, network: string): Promise<boolean> {
  return isRateLimited(db, `accounts:${network}`, Date.now(), ACCOUNT_LIMIT, HOUR_MS);
}

export async function insertAccountWithinLimit(
  db: D1Database,
  network: string,
  insert: D1PreparedStatement,
): Promise<boolean> {
  const now = Date.now();
  const cutoff = now - HOUR_MS;
  const results = await db.batch([
    cleanup(db, now),
    db.prepare(
      `INSERT INTO auth_rate_limits (key, failures, window_start_ms) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         failures = CASE WHEN window_start_ms <= ? THEN 1 ELSE failures + 1 END,
         window_start_ms = CASE WHEN window_start_ms <= ? THEN excluded.window_start_ms ELSE window_start_ms END
       WHERE window_start_ms <= ? OR failures < ?`,
    ).bind(`accounts:${network}`, now, cutoff, cutoff, cutoff, ACCOUNT_LIMIT),
    insert,
  ]);
  return results[2]?.meta.changes === 1;
}

interface RateLimitRow {
  failures: number;
  window_start_ms: number;
}

export async function isRateLimited(
  db: D1Database,
  key: string,
  nowMs = Date.now(),
  limit = RATE_LIMIT_MAX_FAILURES,
  windowMs = RATE_LIMIT_WINDOW_MS,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT failures, window_start_ms FROM auth_rate_limits WHERE key = ?')
    .bind(key)
    .first<RateLimitRow>();

  if (row === null) return false;
  if (nowMs - row.window_start_ms >= windowMs) return false;
  return row.failures >= limit;
}

export async function recordRateLimitFailure(
  db: D1Database,
  key: string | string[],
  nowMs = Date.now(),
): Promise<void> {
  const keys = Array.isArray(key) ? key : [key];
  const statements = keys.map((item) => db.prepare(
      `INSERT INTO auth_rate_limits (key, failures, window_start_ms)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         failures = CASE WHEN ? - window_start_ms >= ? THEN 1 ELSE failures + 1 END,
         window_start_ms = CASE WHEN ? - window_start_ms >= ? THEN ? ELSE window_start_ms END`,
    )
    .bind(item, nowMs, nowMs, RATE_LIMIT_WINDOW_MS, nowMs, RATE_LIMIT_WINDOW_MS, nowMs),
  );
  await db.batch([cleanup(db, nowMs), ...statements]);
}

export async function clearRateLimit(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(key).run();
}
