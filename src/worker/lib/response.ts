import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiError, ApiResult, ErrorCode } from '../../shared/contracts';

export function okJson(
  c: Context,
  data: unknown,
  status: ContentfulStatusCode = 200,
): Response {
  const payload: ApiResult<unknown> = { ok: true, data };
  return c.json(payload, status);
}

export interface ErrorJsonOptions {
  fieldErrors?: Record<string, string>;
  currentRevision?: number;
}

export function errorJson(
  c: Context,
  status: ContentfulStatusCode,
  code: ErrorCode,
  message: string,
  options?: ErrorJsonOptions,
): Response {
  const error: ApiError = { code, message };
  if (options?.fieldErrors !== undefined) {
    error.fieldErrors = options.fieldErrors;
  }
  if (options?.currentRevision !== undefined) {
    error.currentRevision = options.currentRevision;
  }
  const payload: ApiResult<never> = { ok: false, error };
  return c.json(payload, status);
}

export async function readJsonObject(
  c: Context,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false }> {
  try {
    const parsed: unknown = await c.req.json();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /UNIQUE constraint failed/i.test(err.message);
}
