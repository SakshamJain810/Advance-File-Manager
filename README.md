# AFM-X — Advanced File Manager

A desktop file manager built with **Electron**, **React**, and **TypeScript**. AFM-X combines a fast, tabbed file explorer with an on-device AI agent that understands natural-language requests about your files — no cloud, no API keys.

> **Status:** early development (v0.1.0). Core explorer, search, analytics, and the AI agent foundation are in place.

## ✨ Features

- **Tabbed Explorer** — multi-tab browsing with breadcrumbs, list & grid views, drag-and-drop moves, rename in place, and a clipboard-aware selection model.
- **AI Agent Panel** — describe what you want in plain language (e.g. *"find videos larger than 500 MB"*, *"clean up my downloads"*) and the agent plans safe, read-only steps with confirmation before anything destructive.
  - Intent parsing + step-by-step orchestration with a local heuristic provider (no network calls).
  - Contextual awareness of the current folder, selection, and active drive.
  - Results surfaced in a dedicated results workspace you can act on.
- **AI Search** — semantic-style search with smart suggestions over your file system.
- **Analytics & Cleanup** — storage visualizations, folder size breakdowns, duplicate-candidate detection, and a cleanup view.
- **This PC & Drives** — quick access to all drives with free-space indicators.
- **Favorites** — pin frequently used folders for one-click access.
- **File Previews** — inline previews rendered safely as data URLs under a strict Content-Security-Policy.
- **Safety first** — a hardened IPC boundary with input validation, sandboxed renderer (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), and an agent safety layer that gates destructive operations behind confirmation.

## 🧰 Tech Stack

| Layer | Technology |
| --- | --- |
| Desktop shell | Electron 33 |
| UI | React 18 + TypeScript 5.6 |
| State | Zustand 5 (stores, no business logic) |
| Build | Vite 5 + esbuild (preload bundle) |
| Tests | Vitest 2 |
| Lint | ESLint 9 (typescript-eslint) |

## 🚀 Getting Started

```bash
# 1. Install dependencies
npm install

# 2. Run the app in development (Electron + Vite HMR)
npm run dev

# 3. Run tests, typecheck, lint
npm test
npm run typecheck
npm run eslint

# 4. Production build
npm run build
npm start
```

### Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Launch the Electron app with the Vite dev server |
| `npm run dev:renderer` | Run only the Vite renderer dev server |
| `npm run build` | Typecheck, bundle the preload, and build the renderer |
| `npm start` | Launch the built Electron app |
| `npm test` / `npm run test:watch` | Run the Vitest suite |
| `npm run typecheck` | Run `tsc -b` |
| `npm run eslint` | Lint the whole project |

## 🏗 Architecture

AFM-X follows a strict **layered architecture** (see [docs/adrs](docs/adrs)):

```
┌────────────────────────────────────────────────┐
│  Renderer  (React UI — no Node.js access)      │
│  Store → Controller → Service → Bridge         │
└────────────────────┬───────────────────────────┘
                     │ typed IPC (validated)
┌────────────────────┴───────────────────────────┐
│  Preload  (contextIsolation, sandboxed)        │
└────────────────────┬───────────────────────────┘
                     │
┌────────────────────┴───────────────────────────┐
│  Main  (Electron — filesystem, agent, search)  │
└────────────────────────────────────────────────┘
```

- **Main process** owns all filesystem work, the AI agent (intent → plan → tools → safety), search, analytics, previews, and duplicate detection. Every IPC request is validated at the boundary.
- **Renderer** is presentation-only. Zustand stores hold UI/domain state; controllers orchestrate; services wrap the preload bridge.
- **Agent** runs entirely on-device with a heuristic provider — no external LLM, no keys, nothing leaves your machine.

## 📁 Project Layout

```
src/
  main/        Electron main process (filesystem, agent, search, analytics)
  preload/     Context-isolated IPC bridge (sandboxed)
  renderer/    React app (ui, controllers, stores, services, agent results)
  shared/      Types + IPC contracts shared across the boundary
tests/         Vitest unit tests (intent, safety, tool registry, file ops, …)
scripts/       Dev / build / preload-bundling scripts
docs/adrs/     Architecture Decision Records
```

## 🧪 Tests

The suite covers the risky logic directly: intent parsing, agent safety rules, tool registry validation, file operations, traversal, IPC input validation, drive detection, and result building.

```bash
npm test
```

## 📄 License

This project is provided for reference and personal use. No license is applied yet — reach out before reusing the code commercially.
