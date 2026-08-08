// Launch Electron with a clean environment.
// ELECTRON_RUN_AS_NODE, if present, forces the Electron binary to act as
// plain Node.js (no app/BrowserWindow APIs). Strip it before spawning.
const { spawn } = require('node:child_process');
const electronPath = require('electron'); // resolves to the electron binary path

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, ['.', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env
});

child.on('close', (code) => process.exit(code ?? 0));
