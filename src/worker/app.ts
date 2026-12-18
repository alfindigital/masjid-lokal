import { Hono } from 'hono';
import type { WorkerVars } from './auth/middleware';
import type { WorkerEnv } from './env';
import { errorJson, okJson } from './lib/response';
import { applySecurityHeaders, securityHeadersMiddleware } from './middleware/security-headers';
import { createAuthRoutes } from './routes/auth';
import { createImportExportRoutes } from './routes/import-export';
import { createInventoryRoutes } from './routes/inventory';
import { createLedgerRoutes } from './routes/ledger';
import { createInviteRoutes, createMasjidRoutes } from './routes/masjids';
import { createPublicRoutes } from './routes/public';
import { createReportRoutes } from './routes/reports';
import { createScheduleRoutes } from './routes/schedules';
import { createSeasonalRoutes } from './routes/seasonal';
import { createTargetRoutes } from './routes/targets';
import { createTvRoutes } from './routes/tv';

export function createWorkerApp(): Hono<{ Bindings: WorkerEnv; Variables: WorkerVars }> {
  const app = new Hono<{ Bindings: WorkerEnv; Variables: WorkerVars }>();

  app.use('*', securityHeadersMiddleware());

  app.onError((_err, c) => {
    if (c.req.path.startsWith('/api/')) {
      return applySecurityHeaders(
        errorJson(
          c,
          500,
          'INTERNAL_ERROR',
          'Terjadi kesalahan internal pada server. Silakan coba lagi.',
        ),
        { noStore: true },
      );
    }
    return applySecurityHeaders(c.text('Internal Server Error', 500));
  });

  app.get('/api/health', (c) => okJson(c, { status: 'ready' }, 200));

  app.route('/api/auth', createAuthRoutes());
  app.route('/api/masjids', createMasjidRoutes());
  app.route('/api/masjids', createLedgerRoutes());
  app.route('/api/masjids', createReportRoutes());
  app.route('/api/masjids', createTargetRoutes());
  app.route('/api/masjids', createScheduleRoutes());
  app.route('/api/masjids', createInventoryRoutes());
  app.route('/api/masjids', createSeasonalRoutes());
  app.route('/api/masjids', createTvRoutes());
  app.route('/api/masjids', createImportExportRoutes());
  app.route('/api/invites', createInviteRoutes());
  app.route('/api/public', createPublicRoutes());

  app.all('/api/*', (c) => errorJson(c, 404, 'NOT_FOUND', 'Endpoint API tidak ditemukan.'));

  app.all('*', async (c) => {
    if (c.env.ASSETS !== undefined) {
      const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
      return applySecurityHeaders(assetResponse);
    }
    return c.text('Not Found', 404);
  });

  return app;
}
