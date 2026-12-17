import type { UserDto } from '../../shared/contracts';
import { newId, randomToken, sha256Hex } from './crypto';

export const SESSION_COOKIE_NAME = 'masjid_session';
export const SESSION_TTL_SECONDS = 2_592_000;
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;
const SESSION_SLIDING_THRESHOLD_MS = 15 * 24 * 60 * 60 * 1000;

export function buildSessionCookie(token: string): string {
  return `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${String(SESSION_TTL_SECONDS)}`;
}

export function buildClearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (cookieHeader === undefined || cookieHeader.length === 0) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = trimmed.slice(0, eqIndex).trim();
    if (name === SESSION_COOKIE_NAME) {
      const value = trimmed.slice(eqIndex + 1).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

export interface CreatedSession {
  id: string;
  rawToken: string;
  expiresAt: string;
}

export async function createSession(
  db: D1Database,
  userId: string,
  nowMs = Date.now(),
): Promise<CreatedSession> {
  const id = newId();
  const rawToken = randomToken();
  const tokenHash = await sha256Hex(rawToken);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + SESSION_TTL_MS).toISOString();

  await db
    .prepare(
      'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .bind(id, userId, tokenHash, expiresAt, createdAt)
    .run();

  return { id, rawToken, expiresAt };
}

interface SessionUserRow {
  session_id: string;
  expires_at: string;
  user_id: string;
  email: string;
  name: string;
  user_created_at: string;
}

export interface ResolvedSession {
  sessionId: string;
  user: UserDto;
  expiresAt: string;
  refreshed: boolean;
}

export async function findSessionUser(
  db: D1Database,
  rawToken: string,
  nowMs = Date.now(),
): Promise<ResolvedSession | null> {
  const tokenHash = await sha256Hex(rawToken);
  const row = await db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at, u.id AS user_id, u.email, u.name, u.created_at AS user_created_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<SessionUserRow>();

  if (row === null) return null;

  const expiresMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    await db.prepare('DELETE FROM sessions WHERE id = ?').bind(row.session_id).run();
    return null;
  }

  let activeExpiresAt = row.expires_at;
  let refreshed = false;
  if (expiresMs - nowMs < SESSION_SLIDING_THRESHOLD_MS) {
    activeExpiresAt = new Date(nowMs + SESSION_TTL_MS).toISOString();
    await db
      .prepare('UPDATE sessions SET expires_at = ? WHERE id = ?')
      .bind(activeExpiresAt, row.session_id)
      .run();
    refreshed = true;
  }

  return {
    sessionId: row.session_id,
    expiresAt: activeExpiresAt,
    refreshed,
    user: {
      id: row.user_id,
      email: row.email,
      name: row.name,
      createdAt: row.user_created_at,
    },
  };
}

export async function deleteSessionByToken(db: D1Database, rawToken: string): Promise<void> {
  const tokenHash = await sha256Hex(rawToken);
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}
