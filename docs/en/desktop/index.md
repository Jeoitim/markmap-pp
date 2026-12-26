---
title: Electron desktop development
outline: deep
---

# Electron desktop development

This page is for local development, packaging, desktop OAuth callbacks and desktop-specific capabilities. For downloads and first use, see [Web and desktop apps](/en/app/).

## What the desktop app adds

| Capability | Web app | Desktop app |
| --- | --- | --- |
| Markdown / Mermaid editing, mind maps, Agent and multi-provider Git sync | Yes | Yes |
| Native file dialogs | Browser-limited | Native open and save |
| Local Git workspace | Not directly available | Any selected directory (including full read/write AtomGit) |
| Zero-port-conflict OAuth return | Site redirect | System browser returns via `markmap-pp://` |
| GitHub Device Flow | Optional Worker | Direct from main process (no backend or secret) |
| Window and system integration | Browser tab | Standalone Electron window with native title-bar material |

The desktop renderer shares the Web UI; the Electron main process handles windows, files, custom protocol callbacks, secure storage and local Git.

## Zero-port-conflict desktop OAuth relay

Instead of binding a fixed localhost port (keeping `5173` exclusively for Vite web dev), the desktop app uses an **HTTPS relay → `markmap-pp://` custom protocol** flow:

1. The main process generates a cryptographic `state` and opens the official authorization page in the system browser.
2. The provider redirects to the Auth Worker's fixed endpoint: `https://<your-auth-worker>/oauth/desktop/callback`.
3. The Worker strictly validates `code`, `state` and `error` parameters and serves a lightweight XSS-safe page that triggers `markmap-pp://oauth/callback?...` (with a manual “Open markmap++” button fallback).
4. Electron captures the URL through the single-instance lock (`second-instance` on Windows/Linux, `open-url` on macOS), validates protocol, path, length and `state` against CSRF/replay, and forwards the payload safely to the renderer.

Without an Auth Worker, desktop still supports backend-free **GitHub Device Flow**, manual **PAT** and **local Git**.

## Development environment

- Node.js 22 or newer
- pnpm 10
- Local Git when using a local Git workspace

Install dependencies and start desktop development from the repository root:

```bash
corepack enable
pnpm install
pnpm dev:desktop
```

## Build and package

```bash
# Compile the desktop main process and renderer assets
pnpm build:desktop

# Build a package for the selected platform
pnpm --filter markmap-plus-plus-desktop make:win
pnpm --filter markmap-plus-plus-desktop make:linux
pnpm --filter markmap-plus-plus-desktop make:mac
```

Windows and Linux release artifacts are built automatically by GitHub Actions when a version tag without a `v` prefix (such as `1.3.0`) is pushed. The `prepare` job advances `apps/desktop/package.json` to the next base version automatically. The macOS command builds locally into `apps/desktop/release/`.

## Local files, Git and security boundaries

- **Open** and **Save** use native file dialogs and do not scan folders the user has not selected.
- Local Git requires `git` on `PATH` (Git for Windows on Windows, Xcode Command Line Tools on macOS).
- The renderer is isolated from the main process; file, OAuth callback and Git operations pass through controlled IPC contracts.
- Linux sensitive settings prefer the system keyring; if unavailable, plaintext persistence is refused.
