---
title: Multi-provider Git sync
description: Connect GitHub, Gitee, AtomGit and desktop local Git through the unified 5-step wizard with OAuth, Device Flow, PAT fallback and multi-repo switching.
outline: deep
---

# Multi-provider Git sync

markmap++ stores and syncs Markdown and Mermaid notes across **GitHub**, **Gitee**, **AtomGit** and desktop **local Git**. Changes stay staged locally until you click **Sync**; typing never pushes automatically.

## Provider capabilities

| Provider | Web auth | Desktop auth | Atomic batch commit | Notes |
| --- | --- | --- | --- | --- |
| **GitHub** | GitHub App OAuth / PAT | `markmap-pp://` OAuth / Device Flow / PAT | Yes | Recommended default; single-repo least-privilege scope and branch CAS check |
| **Gitee** | OAuth / PAT | `markmap-pp://` OAuth / PAT | Yes | Official batch commit API; account-level OAuth scope |
| **AtomGit** | OAuth / PAT (read-only) | `markmap-pp://` OAuth / PAT (read-only) | No | **Experimental · Read-only** on web; use desktop local Git for writes |
| **Local Git** | N/A | System credential helper / SSH | Yes | Desktop only; invokes system `git` directly for any remote host |

::: tip Works without a backend
Even with no OAuth app or Auth Worker configured, you can connect remote repositories with a manual Personal Access Token (PAT). Desktop users can also use backend-free GitHub Device Flow or local Git.
:::

## Unified 5-step connection wizard

Open the **Repository** tab (or click the bottom Git icon to open **Repository settings**) and follow the wizard:

1. **Choose a platform**: pick **GitHub**, **Gitee**, **AtomGit** or desktop **Local Git**.
2. **Authorize**:
   - **Recommended web sign-in**: complete official OAuth in your browser.
   - **Desktop automatic return (zero port conflict)**: Electron opens the system browser and returns via the Auth Worker's fixed HTTPS relay and the `markmap-pp://oauth/callback` custom protocol—no fixed local port required.
   - **GitHub Device Flow**: desktop can display a one-time code and QR code with zero backend.
   - **Advanced: Personal Access Token (PAT)**: expand the subtle fallback link below web sign-in to paste a token. When OAuth is not configured, the PAT form expands automatically.
3. **Select or create a repository**: filter the list, enter `owner/repo` or a full URL, or pick from recent chips (Gitee also supports creating a private repository directly).
4. **Select a branch**: choose the target branch (such as `main`); default and protected branches are labeled clearly.
5. **Confirm**: review the platform, account, repository, branch and auth method summary, then click files in the tree to pull them into the local cache.

::: warning Why AtomGit is read-only on the web
AtomGit's REST API currently exposes only single-file writes without atomic batch commits. To avoid partial writes leaving your vault inconsistent, the web app keeps AtomGit explicitly read-only. Use **Local Git** on desktop to commit and push AtomGit repositories.
:::

## Creating a Personal Access Token (PAT)

### GitHub fine-grained PAT (recommended)

1. Sign in to GitHub and open **Settings → Developer settings** (or [Developer Settings](https://github.com/settings/apps)).
2. Go to **Personal access tokens → Fine-grained tokens** and click **Generate new token**.
3. Set a name, description and expiration. If you choose **No expiration**, restrict access to a single note repository and rotate it if exposed.
4. Under **Repository access**, select **Only select repositories** and choose your notes repository.
5. Under **Repository permissions**, set **Contents** to **Read and write** and leave everything else at defaults.
6. Copy the token immediately (GitHub displays it once) and paste it into markmap++.

### Gitee / AtomGit PAT

- **Gitee**: generate a private token under **Settings → Security → Private tokens** with `user_info` and `projects` scopes only.
- **AtomGit**: generate a personal access token in your account settings (read-only browsing on the web).

::: danger Keep tokens secret
Never place a PAT in Markdown notes, repository files, screenshots, chats or frontend environment variables. Revoke and regenerate immediately if you suspect exposure.
:::

## Multiple repositories & switching auth methods

- **Add more repositories**: open **Repository settings → Remote repositories** and launch the wizard again. Click **Back** in the step header at any time to return to your bound repository card.
- **Quick switching**: bound repositories show their provider icon so you can switch active vaults in one click.
- **Switch auth method**: use **Switch auth method** on a bound card to move between OAuth, Device Flow and PAT while keeping local caches and unsaved drafts for that repository.

## Cache and status markers

| Marker | State |
| --- | --- |
| Gray dot | Exists remotely, not yet pulled to this device |
| Green dot | Local cache matches remote |
| `A` | Added file |
| `M` | Modified file |
| `R` | Renamed or moved file |
| `D` | Deleted file |

The title bar dot reflects the active document: green means synced, orange means staged locally and yellow means syncing.

## File management and atomic sync

- Collapse folders and use gray indent guides to follow nesting depth.
- Drag and drop files or folders (long-press drag on touch devices).
- Right-click to rename, copy, cut, create, paste or delete; press `Enter` to confirm inline rename and `Esc` to cancel.
- Empty folders remain local until they contain a file.

Clicking the purple **Sync** button combines all pending changes into **one commit**:

```text
update: add notes/new.md
update: edit notes/topic.md
update: rename old.md to archive/old.md
update: delete draft.md
update: change multiple markdown files
```

Before syncing, the app checks that the remote branch HEAD matches the version pulled locally and stops if another device has pushed first.

## Refresh and discard

- **Refresh** fetches the remote tree and latest commit without pushing local drafts.
- **Discard** clears all local staged actions and resets cached files to the latest remote commit.

::: danger Discard cannot be undone
Verify that local drafts are no longer needed before discarding. Pushed commits remain safe in Git history.
:::

## Security boundaries

- **Web**: bindings and file caches stay in IndexedDB inside the current browser and are never bundled into static builds.
- **Desktop**: sensitive credentials use OS secure storage (Windows DPAPI, macOS Keychain or Linux keyring). On Linux without a keyring service, plaintext persistence is refused.
- Avoid long-term bindings on shared or public devices.
