import { createWorkerApp } from '../../../src/worker/app';

export function moneyClient(currency: 'IDR' | 'USD') {
  const app = createWorkerApp();
  if (currency === 'IDR') return app;
  const fetch = app.fetch.bind(app);
  app.fetch = async (request, env, execution) => {
    request.headers.set('X-Money-Version', '2');
    request.headers.set('X-Currency', currency);
    if (request.method === 'POST' && new URL(request.url).pathname === '/api/masjids') {
      const body = await request.json() as Record<string, unknown>;
      request = new Request(request.url, {
        method: 'POST', headers: request.headers, body: JSON.stringify({ ...body, currency }),
      });
    }
    return fetch(request, { ...env, ENABLE_FOREIGN_CURRENCY: 'true' }, execution);
  };
  return app;
}
