---
title: Web 部署与开发
description: 在 GitHub Pages、Cloudflare Pages 或 EdgeOne 部署 markmap++，配置多平台 OAuth 与可选无状态 Cloudflare Auth Worker，并从源码启动 Web 应用与文档站。
outline: deep
---

# Web 部署与开发

本页说明 Web 应用、文档站与多平台 OAuth 授权 Worker 的开发、构建与部署流程；导出格式请查看[导出](/export/)，Electron 桌面能力请查看[桌面开发](/desktop/)。

## 本地开发

```bash
pnpm install
pnpm dev            # 启动 Web 应用（http://localhost:5173）
pnpm docs:dev       # 启动 VitePress 文档站
pnpm --filter markmap-plus-plus-web lint
```

提交前推荐运行完整校验：

```bash
pnpm build:app
pnpm build:site
pnpm --filter markmap-plus-plus-desktop build:main
pnpm test
```

`pnpm build:site` 会分别构建应用与 `/doc/` 文档站并合并至 `dist/`。

## 静态站点部署

### GitHub Pages

```text
https://jeoitim.github.io/markmap-pp/      # markmap++ 应用
https://jeoitim.github.io/markmap-pp/doc/  # VitePress 文档
```

仓库内置 `.github/workflows/deploy-pages.yml`，使用 Node.js 22 与 pnpm 10 执行 lint、构建并发布 Pages artifact。首次启用请在仓库 **Settings → Pages** 将 Source 设为 **GitHub Actions**。

### Cloudflare Pages

| 配置 | 值 |
| --- | --- |
| Root directory | `/` |
| Build command | `pnpm build:site` |
| Output directory | `dist` |
| `NODE_VERSION` | `22` |
| `PNPM_VERSION` | `10` |

### EdgeOne Pages

| 配置 | 值 |
| --- | --- |
| Root directory | `./` |
| Installation command | `pnpm install --frozen-lockfile` |
| Build command | `pnpm build:site` |
| Output directory | `dist` |
| Node.js | `22` |
| pnpm | `9` |

请勿将项目根目录设为 `apps/web`，否则无法解析 `packages/*` workspace 依赖。

## 多平台 OAuth 与无状态 Auth Worker 部署

markmap++ 采用 **“静态前端 + 可选无状态 Auth Worker + 零后端兜底”** 架构：

- **无需后端**：未部署 Worker 时，所有平台均可使用手动 **PAT**；桌面端额外支持免后端 **GitHub Device Flow** 与 **本地 Git**。
- **可选 Worker**：`workers/auth-worker/` 仅转发固定的 OAuth / Device Flow 端点与桌面端回调中转（防 SSRF、防 XSS、防开放重定向），不托管笔记、不代理 AI 请求、不连接数据库。

### 1. 注册各平台应用

| 平台 | 关键配置 |
| --- | --- |
| **GitHub App** | 勾选 *Request user authorization (OAuth) during installation*、*Enable Device Flow*、*Expire user authorization tokens*；权限仅开启 `Metadata: Read-only` 与 `Contents: Read and write` |
| **Gitee 第三方应用** | 勾选 `user_info` 与 `projects` 权限（账号级权限） |
| **AtomGit OAuth 应用** | 网页端仅用于只读浏览；本地调试回调需使用 `http://127.0.0.1:5173/`（平台不接受 `localhost`） |

### 2. 登记回调地址

每个平台需要同时登记 **Web 端回调地址**（保留末尾 `/`）与 **桌面端中转回调地址**（无末尾 `/`）：

```text
# Web 端回调地址（示例，按需替换为你自己的域名）
https://<your-pages-domain>/
http://localhost:5173/        # AtomGit 请改为 http://127.0.0.1:5173/

# 桌面端零端口冲突 OAuth 中转回调地址
https://<your-auth-worker-domain>/oauth/desktop/callback
```

::: tip 若平台仅允许单个回调地址
可为桌面端单独创建一个 OAuth 应用并仅填写 `/oauth/desktop/callback`。同时桌面端始终保留免后端 GitHub Device Flow 与手动 PAT。
:::

### 3. 部署 Cloudflare Auth Worker

```bash
cd workers/auth-worker
cp wrangler.toml.example wrangler.toml
# 在 wrangler.toml 中设置 ALLOWED_ORIGINS 与 ALLOWED_REDIRECT_URIS（保留末尾 /）

wrangler secret put GITHUB_CLIENT_ID
wrangler secret put GITHUB_CLIENT_SECRET
wrangler secret put GITEE_CLIENT_ID
wrangler secret put GITEE_CLIENT_SECRET
wrangler secret put ATOMGIT_CLIENT_ID
wrangler secret put ATOMGIT_CLIENT_SECRET

wrangler deploy
```

部署完成后访问 `https://<your-auth-worker-domain>/health`，确认已配置的平台标记均为 `true`。

::: warning 安全红线
所有 `*_CLIENT_SECRET` **只能**保存在 Cloudflare Worker 的加密 Secrets 中，严禁写入代码仓库、文档、前端 `VITE_*` 变量或 GitHub Actions Variables。
:::

### 4. 配置前端公开构建变量

在 GitHub Actions Variables 或 Cloudflare Pages / EdgeOne 环境变量中仅配置公开值（修改后需重新触发构建部署）：

```env
VITE_GIT_AUTH_WORKER_URL=https://<your-auth-worker-domain>
VITE_GITHUB_APP_CLIENT_ID=<github-app-client-id>
VITE_GITHUB_APP_SLUG=<github-app-slug>
VITE_GITEE_OAUTH_CLIENT_ID=<gitee-client-id>
VITE_ATOMGIT_OAUTH_CLIENT_ID=<atomgit-client-id>
```

完整的官方维护清单与协议实测对照见仓库内的 `docs/git-providers-maintainer.md`。

## 代码结构

```text
markmap-pp/
├─ apps/web/                         # React Web 应用
│  └─ src/components/
│     ├─ git/                        # 多平台 Git 抽象、OAuth/Device Flow、图标与存储
│     ├─ repository-wizard.tsx       # 统一 5 步仓库连接向导
│     ├─ glass-select.tsx            # 毛玻璃下拉框 GlassSelect 与 GlassCombobox
│     ├─ agent-panel.tsx             # Pi AI Agent 面板、配置与居中 Diff 弹窗
│     ├─ markdown-editor.tsx         # CodeMirror 6 源码编辑器
│     ├─ visual-markdown-editor.tsx  # 视觉 Markdown 编辑器
│     ├─ mermaid-renderer.ts         # Mermaid 渲染与增强主题
│     ├─ markmap-enhanced-theme.ts   # Markmap 卡片式增强样式
│     ├─ pdf-export.ts               # 静态矢量 PDF 导出
│     └─ markmap-hooks.tsx           # 工作区与导图交互主控
├─ apps/desktop/                     # Electron 桌面应用
│  └─ src/main/
│     ├─ oauth-callback.ts           # markmap-pp:// 自定义协议回调解析与防重放
│     └─ oauth-device.ts             # GitHub Device Flow 免后端直连
├─ workers/auth-worker/              # 可选无状态 Cloudflare Auth Worker
├─ packages/                         # markmap-lib、markmap-view-plus 等共享包
├─ docs/                             # VitePress 文档站
└─ .github/workflows/                # 自动构建部署与桌面安装包发布
```

## 上游关系

markmap++ 基于 [Tem-man/markmap-plus](https://github.com/Tem-man/markmap-plus)，后者在原始 [markmap](https://github.com/markmap/markmap) 上增加节点编辑、增删和 Markdown 回写。本项目进一步扩展工作区、多平台 Git 同步、文件管理、Agent、导出和跨设备体验。
