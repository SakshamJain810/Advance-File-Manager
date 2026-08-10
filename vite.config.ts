import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Production CSP is baked into src/renderer/index.html (deliberately strict:
// scripts and connects are same-origin only; images may be data: URLs because
// the image preview pane renders files as base64 data URLs).

// Dev-only CSP. Vite's dev server needs:
//  - an inline react-refresh preamble injected by @vitejs/plugin-react (script-src 'unsafe-inline')
//  - a WebSocket to the dev server for HMR (connect-src ws://localhost:*)
// This is applied ONLY while serving; production builds keep the strict CSP above.
const DEV_CSP =
  "default-src 'self'; " +
  "script-src 'self' 'unsafe-inline'; " +
  "style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; " +
  "connect-src 'self' ws://localhost:* ws://127.0.0.1:*";

function devCspPlugin(): Plugin {
  return {
    name: 'afm-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      const meta = `<meta\n      http-equiv="Content-Security-Policy"\n      content="${DEV_CSP}"\n    />`;
      const replaced = html.replace(
        /<meta[^>]*http-equiv="Content-Security-Policy"[^>]*\/>/,
        meta
      );
      if (replaced === html) {
        // Fail loudly: without the dev CSP, react-refresh / HMR break in ways
        // that are hard to diagnose from the console.
        console.warn(
          '[afm-dev-csp] Could not locate the CSP meta tag in index.html; the dev server may fail under a strict CSP.'
        );
      }
      return replaced;
    }
  };
}

export default defineConfig({
  plugins: [react(), devCspPlugin()],
  root: 'src/renderer',
  base: './',
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true
  }
});
