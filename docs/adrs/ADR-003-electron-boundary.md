# ADR-003 — Electron Boundary

The renderer has no Node.js or OS access. All filesystem work happens in Electron Main, exposed through a typed IPC surface to a context-isolated preload (`contextBridge`). `contextIsolation: true`, `nodeIntegration: false`, `sandbox: false` (required for preload fs access in main-relay ops).
