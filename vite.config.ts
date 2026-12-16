import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { clearStamp, writeStamp } from './scripts/lib/build-stamp.mjs';
import { PWA_CSP } from './scripts/lib/csp.mjs';
import { writeServiceWorker } from './scripts/lib/service-worker-build.mjs';

const CHARSET_META = /<meta charset="[^"]*"\s*\/?>/i;

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// SECURITY §5: PWA CSP is shared with verify:artifacts (scripts/lib/csp.mjs).
// Injected at build time only, because the dev server relies on inline scripts.
// M7: placed right after <meta charset>, which stays the first element of <head>.
function pwaContentSecurityPolicy(): Plugin {
  return {
    name: 'masjid-lokal-pwa-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) => {
        if (!CHARSET_META.test(html)) throw new Error('PWA_HTML_NO_CHARSET: index.html needs <meta charset> first in <head>');
        const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(PWA_CSP)}">`;
        return html.replace(CHARSET_META, (charset) => `${charset}\n    ${meta}`);
      },
    },
  };
}

// T08: after Vite wrote dist/, generate dist/sw.js with the precache manifest of the
// emitted files, then stamp the build (M1). A failed build leaves no stamp.
function serviceWorkerAndStamp(): Plugin {
  let root = '';
  let outDir = '';
  let written = false;
  return {
    name: 'masjid-lokal-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
    },
    async buildStart() {
      written = false;
      await clearStamp(root, 'pwa');
    },
    writeBundle() {
      written = true;
    },
    async closeBundle() {
      if (!written) return;
      await writeServiceWorker(root, outDir);
      await writeStamp(root, 'pwa');
    },
  };
}

export default defineConfig({
  plugins: [react(), pwaContentSecurityPolicy(), serviceWorkerAndStamp()],
  // TECH_SPEC §1.2 v0.3: distribution mode is fixed at build time, never from location.protocol.
  define: { __DISTRIBUTION__: JSON.stringify('pwa') },
  // public/: manifest.webmanifest and icon.svg, copied as-is and precached by dist/sw.js.
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
