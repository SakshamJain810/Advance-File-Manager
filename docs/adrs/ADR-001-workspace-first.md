# ADR-001 — Workspace First

The workspace root (D:\AFM-X\AFM) is the only authorized location for AFM-X code. All modules live under `src/`; Electron main, preload, shared contracts, and renderer are separated physically so layering cannot be violated.
