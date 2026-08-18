# AFM-X — Advanced File Manager

A desktop file manager built with **Electron**, **React**, and **TypeScript**. AFM-X combines a fast, tabbed file explorer with an on-device AI agent that understands natural-language requests about your files — no cloud, no API keys required (optional remote AI providers are supported).

> **Status:** active development (v0.1.0). Explorer, search, analytics, the AI agent, and the full workspace feature set described below are in place.

## ✨ Features

### Explorer
- **Tabbed Explorer** — multi-tab browsing with breadcrumbs, list & grid views, drag-and-drop moves, rename in place, and a clipboard-aware selection model.
- **Context menus** — Open / Open With / Rename / Copy / Cut / Paste / Duplicate / Compress to ZIP / Extract / Create Shortcut / Copy Path / Copy Relative Path / Hash (SHA-256) / Properties / Delete / Delete Permanently, plus New Folder / New File / Refresh.
- **This PC & Drives** — all drives with real free-space indicators; Storage Health cards with used/free breakdowns.
- **OneDrive** — real OneDrive root discovery (registry + environment variable) with no hardcoded paths; only shows roots that actually exist on the current PC.
- **Recycle Bin view** — real Windows Recycle Bin items (list, multi-select restore, empty).
- **Favorites** — pin frequently used folders for one-click access.
- **File Previews & thumbnails** — inline previews rendered safely as data URLs under a strict Content-Security-Policy; honest thumbnails that fall back to type icons when the OS cannot produce one.
- **Properties & hashing** — real file metadata and streamed SHA-256 hashes.
- **Paste conflict resolution** — detect name collisions and resolve with keep-both / replace / cancel.

### AI Agent (on-device by default)
- **AI Agent Panel** — describe what you want in plain language (e.g. *"find videos larger than 500 MB"*, *"clean up my downloads"*, *"send this to WhatsApp"*, *"every Sunday analyze Downloads"*) and the agent plans safe steps with confirmation before anything destructive.
  - Intent parsing + step-by-step orchestration with a local heuristic provider (no network calls by default).
  - Compound **find-then-act** requests ("find ZIP files larger than 500 MB and move them to D:\Archive") — the search is read-only; the mutation is proposed only after real results appear, behind the confirmation gate.
  - **Share / Send To** — unified share surface resolved against *real* discovered destinations (Windows share targets, native share sheet, Bluetooth, email, folders); unavailable destinations are reported honestly, never guessed.
  - **Recycle Bin operations** — list, restore-all, and empty via natural language.
  - **AI Vision** — analyze images when a configured provider supports it; reports "not configured" honestly otherwise.
  - **Personal File Memory** — remember labels/paths ("my projects folder") and resolve them in later requests; explicit paths always beat memory.
  - **Automation scheduling** — "every Sunday analyze Downloads" drafts a confirmation-gated weekly automation (report-only by default, never auto-deletes).
  - **Disk usage / folder stats** — "why is C drive full", "what is taking space in Downloads" route to real storage analysis.
  - Contextual awareness of the current folder, selection, active drive, and previous result sets ("move those", "the largest one").
  - Results surfaced in a dedicated results workspace you can act on.
- **Copilot** — contextual intelligence surface. Insights (storage pressure, large files, duplicates, cleanup potential) are computed from **real** drive data in the main process; approved actions route through the existing Agent risk engine and confirmation gate. Insufficient data is reported honestly, never guessed.

### Search & Analysis
- **AI Search** — semantic-style search with smart suggestions over your file system.
- **Content Search** — full-text phrase search over an on-device content index (index a folder, then search inside files).
- **Analytics & Cleanup** — storage visualizations, folder size breakdowns, duplicate-candidate detection, and a cleanup view.
- **Storage Health dashboard** — real drive totals, per-drive usage, a storage trend with growth-per-day and "time to 5% free" predictions (only once real history exists), and one-click sample recording.

### System Status
- **Live HUD** — real CPU / RAM / GPU / network metrics from the main process, with sparklines; unavailable metrics render N/A honestly. Recent Activities logs real file/agent/search/automation events.

### Security & Privacy
- **Secure Vault** — lock files and folders into an AES-256-GCM encrypted vault (scrypt-derived key, verify-before-commit, original removed only after verification). Locked content is invisible to search, duplicates, and cleanup. Session timeout auto-lock and OS-backed (DPAPI) key persistence when "require auth after restart" is off.
- **AI Providers** — configure optional remote providers (Ollama, OpenAI, OpenAI-compatible, Gemini, Anthropic, OpenRouter) for agent text/vision; API keys are stored in the OS credential store and never sent to the renderer.
- **Safety first** — a hardened IPC boundary with input validation, sandboxed renderer (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), and an agent safety layer that gates destructive operations behind confirmation.

## 🧰 Tech Stack

| Layer | Technology |
| --- | --- |
| Desktop shell | Electron 33 |
| UI | React 18 + TypeScript 5.6 |
| State | Zustand 5 (stores, no business logic) |
| Build | Vite 5 + esbuild (preload bundle) |
| Tests | Vitest 2 |
| Lint | ESLint 9 (typescript-eslint + react-hooks) |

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
| `npm run dist:win` | Build + package the Windows installer and portable EXE (electron-builder → `release/`) |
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

- **Main process** owns all filesystem work, the AI agent (intent → plan → tools → safety), search, content indexing, analytics, previews, duplicates, the Secure Vault, automation scheduling, the Copilot engine, real system metrics, and Windows integration (Recycle Bin, Share/Send To, shortcuts, hidden attributes). Every IPC request is validated at the boundary.
- **Renderer** is presentation-only. Zustand stores hold UI/domain state; controllers orchestrate; services wrap the preload bridge.
- **Agent** runs entirely on-device with a heuristic provider by default — no external LLM, no keys, nothing leaves your machine. Optional remote providers are opt-in.

## 📁 Project Layout

```
src/
  main/        Electron main process (filesystem, agent, search, vault, automation,
               copilot, providers, recycle bin, share/send-to, onedrive, system metrics, zip)
  preload/     Context-isolated IPC bridge (sandboxed)
  renderer/    React app (ui, controllers, stores, services, agent results)
  shared/      Types + IPC contracts shared across the boundary
tests/         Vitest unit tests (intent, safety, tool registry, file ops, vault,
               copilot, automation, content search, share/send-to, …)
scripts/       Dev / build / preload-bundling scripts
docs/adrs/     Architecture Decision Records
```

## 🧪 Tests

The suite covers the risky logic directly: intent parsing (including compound find-then-act, share/send-to, recycle bin, memory, automation draft, and scope-resolution phases), agent safety rules, tool registry validation, file operations, traversal, IPC input validation, drive detection, result building, the vault crypto + lock/unlock lifecycle, copilot data calculations, content indexing, ZIP round-trips, and system metrics math.

```bash
npm test
```

## 📄 License

This project is provided for reference and personal use. No license is applied yet — reach out before reusing the code commercially.
