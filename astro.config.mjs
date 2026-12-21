import react from '@astrojs/react';
import { defineConfig } from 'astro/config';

// Static build. The Worker (src/worker) is bundled separately by wrangler; see package.json "build".
export default defineConfig({
  site: 'https://masjid-lokal.alfin-pbg.workers.dev',
  output: 'static',
  outDir: './dist/client',
  integrations: [react()],
  build: {
    // Keep the CSP strict: no inline <style>.
    inlineStylesheets: 'never',
    assets: 'assets',
  },
  vite: {
    build: { sourcemap: false },
  },
  devToolbar: { enabled: false },
});
