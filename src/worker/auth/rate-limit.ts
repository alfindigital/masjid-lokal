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

interface RateLimitRow {
  failures: number;
  window_start_ms: number;
}

export async function isRateLimited(
  db: D1Database,
  key: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const row = await db
    .prepare('SELECT failures, window_start_ms FROM auth_rate_limits WHERE key = ?')
    .bind(key)
    .first<RateLimitRow>();

  if (row === null) return false;
  if (nowMs - row.window_start_ms >= RATE_LIMIT_WINDOW_MS) return false;
  return row.failures >= RATE_LIMIT_MAX_FAILURES;
}

export async function recordRateLimitFailure(
  db: D1Database,
  key: string,
  nowMs = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO auth_rate_limits (key, failures, window_start_ms)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         failures = CASE WHEN ? - window_start_ms >= ? THEN 1 ELSE failures + 1 END,
         window_start_ms = CASE WHEN ? - window_start_ms >= ? THEN ? ELSE window_start_ms END`,
    )
    .bind(key, nowMs, nowMs, RATE_LIMIT_WINDOW_MS, nowMs, RATE_LIMIT_WINDOW_MS, nowMs)
    .run();
}

export async function clearRateLimit(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(key).run();
}
