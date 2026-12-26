---
title: Web deployment and development
description: Deploy markmap++ to GitHub Pages, Cloudflare Pages or EdgeOne, configure multi-provider OAuth with the optional stateless Auth Worker, and develop from source.
outline: deep
---

# Web deployment and development

This page covers developing, building and deploying the web app, documentation site and optional OAuth Auth Worker. See [Export](/en/export/) for export formats and [Electron desktop development](/en/desktop/) for desktop features.

## Local development

```bash
pnpm install
pnpm dev            # Web app (http://localhost:5173)
pnpm docs:dev       # VitePress documentation site
pnpm --filter markmap-plus-plus-web lint
```

Recommended verification before committing:

```bash
pnpm build:app
pnpm build:site
pnpm --filter markmap-plus-plus-desktop build:main
pnpm test
```

`pnpm build:site` builds the app and `/doc/` documentation site and combines them into `dist/`.

## Static site deployment

### GitHub Pages

```text
https://jeoitim.github.io/markmap-pp/      # markmap++ app
https://jeoitim.github.io/markmap-pp/doc/  # VitePress docs
```

`.github/workflows/deploy-pages.yml` installs Node.js 22 and pnpm 10, runs lint, builds both targets and deploys one Pages artifact. Set **Settings → Pages → Source** to **GitHub Actions**.

### Cloudflare Pages

| Setting | Value |
| --- | --- |
| Root directory | `/` |
| Build command | `pnpm build:site` |
| Output directory | `dist` |
| `NODE_VERSION` | `22` |
| `PNPM_VERSION` | `10` |

### EdgeOne Pages

| Setting | Value |
| --- | --- |
| Root directory | `./` |
| Installation command | `pnpm install --frozen-lockfile` |
| Build command | `pnpm build:site` |
| Output directory | `dist` |
| Node.js | `22` |
| pnpm | `9` |

Keep the project root at the repository root so `packages/*` workspace dependencies resolve properly.

## Multi-provider OAuth & stateless Auth Worker

markmap++ uses a **static frontend + optional stateless Auth Worker + zero-backend fallback** architecture:

- **Zero backend**: without a Worker, every provider still works with a manual **PAT**; desktop also supports backend-free **GitHub Device Flow** and **local Git**.
- **Optional Worker**: `workers/auth-worker/` only relays fixed OAuth / Device Flow endpoints and desktop callbacks (SSRF/XSS/open-redirect hardened). It never stores notes, proxies AI requests or connects to a database.

### 1. Register provider apps

| Provider | Key settings |
| --- | --- |
| **GitHub App** | Enable *Request user authorization (OAuth) during installation*, *Enable Device Flow* and *Expire user authorization tokens*. Permissions: `Metadata: Read-only` and `Contents: Read and write` only |
| **Gitee OAuth app** | Enable `user_info` and `projects` scopes (account-level access) |
| **AtomGit OAuth app** | Read-only browsing on web; use `http://127.0.0.1:5173/` for local dev callbacks (`localhost` is rejected by AtomGit) |

### 2. Register callback URLs

Add both **web callback URLs** (with trailing `/`) and the **desktop relay callback URL** (no trailing `/`):

```text
# Web callback URLs (replace with your own deployment domain)
https://<your-pages-domain>/
http://localhost:5173/        # Use http://127.0.0.1:5173/ on AtomGit

# Zero-port-conflict desktop OAuth relay callback
https://<your-auth-worker-domain>/oauth/desktop/callback
```

::: tip Single-callback platforms
If a provider limits you to one callback URL, create a separate desktop OAuth app pointing only to `/oauth/desktop/callback`. Desktop also keeps backend-free GitHub Device Flow and manual PAT available.
:::

### 3. Deploy the Cloudflare Auth Worker

```bash
cd workers/auth-worker
cp wrangler.toml.example wrangler.toml
# Configure ALLOWED_ORIGINS and ALLOWED_REDIRECT_URIS (keep trailing / on web URIs)

wrangler secret put GITHUB_CLIENT_ID
wrangler secret put GITHUB_CLIENT_SECRET
wrangler secret put GITEE_CLIENT_ID
wrangler secret put GITEE_CLIENT_SECRET
wrangler secret put ATOMGIT_CLIENT_ID
wrangler secret put ATOMGIT_CLIENT_SECRET

wrangler deploy
```

Verify `https://<your-auth-worker-domain>/health` reports `true` for every configured provider flag.

::: warning Security rule
Store all `*_CLIENT_SECRET` values **only** as encrypted Cloudflare Worker Secrets—never in code, docs, frontend `VITE_*` variables or GitHub Actions Variables.
:::

### 4. Configure public frontend build variables

Set only public identifiers in GitHub Actions Variables or your Pages provider, then trigger a rebuild:

```env
VITE_GIT_AUTH_WORKER_URL=https://<your-auth-worker-domain>
VITE_GITHUB_APP_CLIENT_ID=<github-app-client-id>
VITE_GITHUB_APP_SLUG=<github-app-slug>
VITE_GITEE_OAUTH_CLIENT_ID=<gitee-client-id>
VITE_ATOMGIT_OAUTH_CLIENT_ID=<atomgit-client-id>
```

For the maintainer checklist and live CORS/API measurements, see `docs/git-providers-maintainer.md` in the repository.

## Code structure

```text
markmap-pp/
├─ apps/web/                         # React web app
│  └─ src/components/
│     ├─ git/                        # Provider abstractions, OAuth/Device Flow, icons, storage
│     ├─ repository-wizard.tsx       # Unified 5-step repository connection wizard
│     ├─ glass-select.tsx            # Shared frosted-glass GlassSelect & GlassCombobox
│     ├─ agent-panel.tsx             # Pi AI Agent panel, settings & centered Diff modal
│     ├─ markdown-editor.tsx         # CodeMirror 6 source editor
│     ├─ visual-markdown-editor.tsx  # Visual Markdown editor
│     ├─ mermaid-renderer.ts         # Mermaid renderer & enhanced themes
│     ├─ markmap-enhanced-theme.ts   # Enhanced card-style Markmap theme
│     ├─ pdf-export.ts               # Static vector PDF export
│     └─ markmap-hooks.tsx           # Workspace & mind-map controller
├─ apps/desktop/                     # Electron desktop app
│  └─ src/main/
│     ├─ oauth-callback.ts           # markmap-pp:// protocol parser & anti-replay store
│     └─ oauth-device.ts             # Backend-free GitHub Device Flow
├─ workers/auth-worker/              # Optional stateless Cloudflare Auth Worker
├─ packages/                         # Shared markmap-lib & markmap-view-plus packages
├─ docs/                             # VitePress documentation site
└─ .github/workflows/                # Pages deployment & desktop release automation
```

## Upstream relationship

markmap++ is based on [Tem-man/markmap-plus](https://github.com/Tem-man/markmap-plus), which adds node editing and Markdown write-back to [markmap](https://github.com/markmap/markmap). This project extends the workspace, multi-provider Git sync, file management, Agent, export and cross-device experience.
