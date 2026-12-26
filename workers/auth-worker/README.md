# markmap++ Optional Stateless Auth Worker

This optional Cloudflare Worker handles **only** OAuth 2.0 token exchange, refresh token rotation, GitHub Device Flow CORS proxying, and the fixed HTTPS desktop OAuth callback relay (`GET /oauth/desktop/callback` -> `markmap-pp://oauth/callback`).

- Does **not** store or proxy user notes.
- Does **not** proxy AI requests.
- Does **not** require a database, accounts, or billing.
- Static deployments (`GitHub Pages`, `Cloudflare Pages`, `EdgeOne Pages`) continue to work normally without this Worker via manual PAT and desktop Local Git.

## Deploy

```bash
cp wrangler.toml.example wrangler.toml
# Edit ALLOWED_ORIGINS and ALLOWED_REDIRECT_URIS in wrangler.toml
wrangler secret put GITHUB_CLIENT_ID
wrangler secret put GITHUB_CLIENT_SECRET
wrangler secret put GITEE_CLIENT_ID
wrangler secret put GITEE_CLIENT_SECRET
wrangler secret put ATOMGIT_CLIENT_ID
wrangler secret put ATOMGIT_CLIENT_SECRET
wrangler deploy
```

Then set these public build variables for the web app (no secrets!):

```env
VITE_GIT_AUTH_WORKER_URL=https://your-worker.workers.dev
VITE_GITHUB_APP_CLIENT_ID=Iv1.xxxxxxxx
VITE_GITHUB_APP_SLUG=markmap-plus-plus
VITE_GITEE_OAUTH_CLIENT_ID=xxxxxxxx
VITE_ATOMGIT_OAUTH_CLIENT_ID=xxxxxxxx
```

For the official markmap++ deployment's current variable values, callback list, and rotation checklist, see [the maintainer guide](../../docs/git-providers-maintainer.md).
