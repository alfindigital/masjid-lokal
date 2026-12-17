import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), cloudflare({ types: { generate: false } })],
  define: {
    __DISTRIBUTION__: JSON.stringify('pwa'),
  },
  build: {
    sourcemap: false,
  },
});
