// Messages between the page (src/offline/register.ts) and the worker (src/offline/sw.ts).

/** Page → waiting worker, only after the user chose to update (TECH_SPEC §3.3). */
export const SKIP_WAITING_MESSAGE = { type: 'masjid-lokal:skip-waiting' } as const;
/** Page → controlling worker over a MessageChannel: re-check every cached byte. */
export const VERIFY_MESSAGE = { type: 'masjid-lokal:verify' } as const;

export interface VerifyReply { type: 'masjid-lokal:verify-result'; ok: boolean; version: string; problems: string[] }

export function isVerifyReply(value: unknown): value is VerifyReply {
  if (typeof value !== 'object' || value === null) return false;
  const reply = value as Partial<VerifyReply>;
  return reply.type === 'masjid-lokal:verify-result' && typeof reply.ok === 'boolean' && typeof reply.version === 'string';
}

export function messageType(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const { type } = value as { type?: unknown };
  return typeof type === 'string' ? type : null;
}
