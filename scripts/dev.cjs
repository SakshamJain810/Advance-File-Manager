// Development launcher: builds the main process, starts the Vite renderer dev
// server, waits for it to be reachable, then launches Electron pointed at it.
//
// Usage: npm run dev
//
// The production flow (npm run build + npm start) is untouched; this script
// only wires the development workflow together.

const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const port = process.env.VITE_PORT || '5173';
const host = '127.0.0.1';
// Use the IPv4 loopback explicitly: on Windows, Node's fetch resolves
// `localhost` to ::1 while Vite with `--host 127.0.0.1` listens on IPv4 only,
// so polling `localhost` would never become ready.
const devUrl = `http://${host}:${port}`;

const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const startElectron = path.join(root, 'scripts', 'start-electron.cjs');

function step(name) {
  console.log(`[dev] ${name}`);
}

// 1. Compile main + preload + shared (also typechecks the renderer project).
step('building main process (tsc -b)');
const tsc = spawnSync(process.execPath, [tscBin, '-b'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env
});
if (tsc.status !== 0) {
  console.error('[dev] tsc -b failed; aborting.');
  process.exit(tsc.status ?? 1);
}

// 2. Bundle the preload (required for sandboxed renderers).
step('bundling preload');
require('./build-preload.cjs');

// 3. Start the renderer dev server.  step(`starting Vite dev server on ${devUrl}`);
  const vite = spawn(
    process.execPath,
    [viteBin, '--port', port, '--strictPort', '--host', host],
    { cwd: root, stdio: 'inherit', env: process.env }
  );

let shuttingDown = false;
let electronChild = null;
function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (electronChild && !electronChild.killed) electronChild.kill();
  if (!vite.killed) vite.kill();
  process.exit(code ?? 0);
}

vite.on('exit', (code) => {
  if (shuttingDown) return;
  console.error(`[dev] Vite exited unexpectedly (${code}); stopping.`);
  shutdown(code ?? 1);
});

// 4. Wait until the dev server responds.
async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Dev server did not become ready at ${url}`);
}

(async () => {
  try {
    await waitForServer(devUrl);
  } catch (err) {
    console.error(`[dev] ${err.message}`);
    shutdown(1);
    return;
  }

  // 5. Launch Electron with the dev server URL.
  step('launching Electron');
  electronChild = spawn(process.execPath, [startElectron], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: devUrl }
  });

  electronChild.on('exit', (code) => {
    console.log(`[dev] Electron exited (${code}); stopping dev server.`);
    shutdown(code ?? 0);
  });

  electronChild.on('error', (err) => {
    console.error(`[dev] Failed to launch Electron: ${err.message}`);
    shutdown(1);
  });

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
})();
