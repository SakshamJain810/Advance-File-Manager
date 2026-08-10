// Bundle the preload script into a single self-contained file.
//
// Why: the renderer runs with `sandbox: true` (see main.ts), and sandboxed
// preload scripts may only require a small allow-list of modules (electron and
// a few node builtins) — they cannot `require("../shared/ipc.js")`. Bundling
// the preload (plus its imports from src/shared) with esbuild inlines
// everything except `electron`, which is exactly what a sandboxed preload
// supports. esbuild is already present as a dependency of vite.
//
// Run this AFTER `tsc -b` so the emitted preload.js is replaced by the bundle.

const esbuild = require('esbuild');
const path = require('node:path');

const root = path.join(__dirname, '..');

esbuild.buildSync({
  entryPoints: [path.join(root, 'src', 'preload', 'preload.ts')],
  outfile: path.join(root, 'dist', 'main', 'preload', 'preload.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'warning'
});
