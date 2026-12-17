import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    react(),
    cloudflare({
      persistState: { path: '.wrangler/state' },
      types: { generate: false },
    }),
  ],
  define: {
    __DISTRIBUTION__: JSON.stringify('pwa'),
  },
  server: {
    watch: {
      ignored: ['**/.wrangler/**'],
    },
  },
  build: {
    sourcemap: false,
  },
});
