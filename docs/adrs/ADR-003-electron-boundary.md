# ADR-003 — Electron Boundary

The renderer has no Node.js or OS access. All filesystem work happens in Electron Main, exposed through a typed IPC surface to a context-isolated preload (`contextBridge`). `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (the preload is bundled into a single self-contained script via `scripts/build-preload.cjs`, so it only requires `electron` and runs safely sandboxed).
