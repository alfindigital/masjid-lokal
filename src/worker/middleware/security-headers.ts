import type { MiddlewareHandler } from 'hono';
import type { WorkerAppEnv } from '../auth/middleware';

export const SECURITY_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

const SECURITY_HEADERS: readonly (readonly [string, string])[] = [
  ['Content-Security-Policy', SECURITY_CSP],
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['X-Frame-Options', 'DENY'],
];

function isPrivateApiPath(path: string): boolean {
  return (
    path === '/api/auth' ||
    path.startsWith('/api/auth/') ||
    path === '/api/masjids' ||
    path.startsWith('/api/masjids/') ||
    path === '/api/invites' ||
    path.startsWith('/api/invites/')
  );
}

/**
 * Clones headers into a new Response so Cloudflare Workers / Miniflare immutable
 * responses (such as ASSETS.fetch) never throw TypeError when applying headers.
 */
export function applySecurityHeaders(
  response: Response,
  options?: { noStore?: boolean },
): Response {
  if (response.status === 101) {
    return response;
  }
  const headers = new Headers(response.headers);
  for (const [name, value] of SECURITY_HEADERS) {
    headers.set(name, value);
  }
  if (options?.noStore === true && !headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'no-store');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function securityHeadersMiddleware(): MiddlewareHandler<WorkerAppEnv> {
  return async (c, next) => {
    const privatePath = isPrivateApiPath(c.req.path);
    for (const [name, value] of SECURITY_HEADERS) {
      c.header(name, value);
    }
    if (privatePath) {
      c.header('Cache-Control', 'no-store');
    }

    await next();

    if (c.res.status === 101) {
      return;
    }

    for (const [name, value] of SECURITY_HEADERS) {
      if (c.res.headers.get(name) !== value) {
        c.header(name, value);
      }
    }
    if (privatePath && !c.res.headers.has('Cache-Control')) {
      c.header('Cache-Control', 'no-store');
    }
  };
}
