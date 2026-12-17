import type { CloudflareConfig } from '@cloudflare/vite-plugin';

const config: CloudflareConfig = {
  worker: {
    name: 'masjid-lokal',
    entrypoint: './src/worker/index.ts',
    compatibilityDate: '2026-12-01',
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: [
        '/*',
        '!/assets/*',
        '!/icon.svg',
        '!/icon-192.png',
        '!/icon-512.png',
        '!/manifest.webmanifest',
      ],
    },
    env: {
      ASSETS: { type: 'assets' },
      DB: {
        type: 'd1',
        name: 'masjid-lokal-db',
        id: '00000000-0000-0000-0000-000000000000',
      },
    },
  },
};

export default config;
