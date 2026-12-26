# 多 Git 托管平台接入与授权维护指南

本文档面向 **markmap++** 维护者与自部署用户，说明各 Git 托管平台的实测能力边界、第三方应用注册步骤、可选授权 Worker 部署方法，以及无后端独立使用方案。

## 一、平台能力与协议实测对照表

> 以下结论基于 **2026-12-26** 直接核查官方文档与真实 HTTP 预检（CORS `OPTIONS`）结果：
> - Gitee：实时读取 `https://gitee.com/api/v5/swagger_doc.json`（Open API v5.4.93）
> - AtomGit：实时读取 `https://atomgit-api-doc.atomgit.com/` 官方站点
> - GitHub：官方 GitHub App / Device Flow / Git Data API 文档 + 预检实测

| 能力项 | GitHub (App / PAT) | Gitee (API v5.4.93) | AtomGit (API v5) | 本地 Git（桌面端） |
| :--- | :--- | :--- | :--- | :--- |
| **定位与状态** | 稳定（默认推荐） | 稳定 | 实验性 · 网页端只读 | 稳定（全平台通用） |
| **网页授权（OAuth）** | App User Token + PKCE | OAuth 2.0 授权码 | OAuth 2.0 授权码 | 不适用 |
| **设备授权（Device Flow）** | 支持（免 `client_secret`） | 不支持 | 不支持 | 不适用 |
| **手动 PAT（一等公民）** | 支持（Fine-grained / Classic） | 支持（长期/无固定期限） | 支持（`Bearer` 请求头） | 系统凭据管理器 / SSH |
| **令牌刷新（Lazy Refresh）** | `ghu_` 8h / `ghr_` 6m（轮换） | 动态 `expires_in` + `refresh_token` | 动态 `expires_in` + `refresh_token` | 由系统 Git 管理 |
| **API 域名 CORS** | `api.github.com` 返回 `*` | `gitee.com/api/v5` 返回 `*` | `api.atomgit.com` 回显 Origin | 无浏览器限制 |
| **OAuth 端点 CORS** | **无 CORS**（404） | 返回 `*`（仍需 Secret） | 回显 Origin | 无浏览器限制 |
| **原子批量提交** | 完整 Git Data API (`tree`+`commit`+`ref`) | `POST /v5/repos/{o}/{r}/commits` (`actions`) | **不支持**（仅单文件 `/contents`） | 标准 `git commit` + `push` |
| **HEAD 并发锁 / CAS** | 分支级 `force: false` | 无 `expected_head`，用预检 + `last_commit_id` | 无 | 标准非强制 `git push` |
| **授权范围隔离** | 单仓库级（Metadata:R, Contents:R/W） | 账号级（`user_info projects`） | 账号级（非单仓库隔离） | 本地目录级 |
| **一键创建私有仓库** | 否（最小权限不含 Admin，引导网页新建） | 是（`POST /v5/user/repos`） | 否（网页端只读） | 本地管理 |
| **无后端静态部署** | PAT 可用；Web OAuth/Device 需可选 Worker | PAT 可用；Web OAuth 需可选 Worker | PAT 只读浏览可用；OAuth 需可选 Worker | 桌面端免 Worker |

> **关键说明：**
> 1. Electron 桌面端的 **GitHub App Device Flow 与令牌刷新无需任何后端 Worker 或 `client_secret`**，直接由主进程发起请求。
> 2. AtomGit 官方 REST API 目前仅提供单文件写入接口，不支持批量原子提交。为保证数据一致性，网页端不会用循环单文件请求伪装原子提交，而是明确标记为**实验性只读模式**。需要写入/提交 AtomGit 仓库时，请在桌面端使用“本地 Git”。

---

## 二、注册官方 GitHub App（最小权限）

1. 打开 GitHub → **Settings → Developer settings → GitHub Apps → New GitHub App**。
2. 基本信息：
   - **GitHub App name**：`markmap-plus-plus`（或自部署名称）
   - **Homepage URL**：你的部署地址（如 `https://jeoitim.github.io/markmap-pp/`）
   - **Callback URL**：与静态站点首页一致（如 `https://jeoitim.github.io/markmap-pp/`）
3. 勾选：
   - **Request user authorization (OAuth) during installation**
   - **Enable Device Flow**（桌面端免后端关键开关！）
   - **Expire user authorization tokens**（短期访问令牌 + 轮换 Refresh Token）
4. **Repository permissions**（严格最小权限）：
   - **Metadata**：`Read-only`
   - **Contents**：`Read and write`
   - 其余权限（Issues / Pull requests / Actions / Administration 等）一律保持 **No access**。
5. 创建后记录公开信息：
   - `Client ID`（可公开配置到前端环境变量 `VITE_GITHUB_APP_CLIENT_ID`）
   - App slug（`VITE_GITHUB_APP_SLUG`）
   - 如需支持 **Web 端 Authorization Code + PKCE**，生成 `Client secret` 并**仅写入** Cloudflare Worker Secrets（`GITHUB_CLIENT_SECRET`），严禁写入前端构建或 Git 仓库。

---

## 三、注册 Gitee / AtomGit 第三方应用

### Gitee
1. 打开 Gitee → **设置 → 第三方应用 → 创建应用**。
2. 回调地址填写你的静态站点地址（如 `https://jeoitim.github.io/markmap-pp/`）。
3. 勾选权限：`user_info`、`projects`（并在 UI 中已明确告知用户此权限为账号级，不等同于单仓库隔离）。
4. `Client ID` 写入前端 `VITE_GITEE_OAUTH_CLIENT_ID`；`Client Secret` 仅写入 Worker Secret `GITEE_CLIENT_SECRET`。

### AtomGit
1. 在 AtomGit 开放平台创建 OAuth 应用，回调地址填写静态站点地址。
2. 注意官方令牌端点为 `POST https://atomgit.com/oauth/token`（**不是** `api.atomgit.com`，且无 `/api/v5` 前缀）。
3. `Client ID` 写入前端 `VITE_ATOMGIT_OAUTH_CLIENT_ID`；如平台要求密钥，仅写入 Worker Secret `ATOMGIT_CLIENT_SECRET`。

---

## 四、部署可选无状态 Cloudflare Auth Worker

源码位于 [`workers/auth-worker/`](https://github.com/Jeoitim/markmap-pp/tree/main/workers/auth-worker)。该服务：
- 仅转发固定的 OAuth / Device Flow 授权端点（防 SSRF / 禁止作为任意 HTTP 代理）。
- 严格校验 `ALLOWED_ORIGINS` 与 `ALLOWED_REDIRECT_URIS`。
- 不托管用户笔记、不代理 AI 请求、不连接数据库、不记录敏感令牌。

```bash
cd workers/auth-worker
cp wrangler.toml.example wrangler.toml
# 修改 wrangler.toml 中的 ALLOWED_ORIGINS 与 ALLOWED_REDIRECT_URIS
wrangler secret put GITHUB_CLIENT_ID
wrangler secret put GITHUB_CLIENT_SECRET
wrangler secret put GITEE_CLIENT_ID
wrangler secret put GITEE_CLIENT_SECRET
wrangler secret put ATOMGIT_CLIENT_ID
wrangler secret put ATOMGIT_CLIENT_SECRET
wrangler deploy
```

在静态站点构建时仅传入**公开变量**（无任何 Secret）：

```env
VITE_GIT_AUTH_WORKER_URL=https://markmap-pp-auth-worker.<your-subdomain>.workers.dev
VITE_GITHUB_APP_CLIENT_ID=Iv1.xxxxxxxx
VITE_GITHUB_APP_SLUG=markmap-plus-plus
VITE_GITEE_OAUTH_CLIENT_ID=xxxxxxxx
VITE_ATOMGIT_OAUTH_CLIENT_ID=xxxxxxxx
```

---

## 五、零后端独立可用性

即使未配置任何 OAuth Client ID 或授权 Worker：
- GitHub Pages / Cloudflare Pages / EdgeOne Pages 静态部署完全正常运行。
- 用户可通过手动 **PAT**（一等公民，不设人为过期时间）连接 GitHub、Gitee、AtomGit。
- 桌面端用户可通过 **本地 Git** 使用系统凭据管理器 / SSH 连接任意标准 Git 仓库。
- 所有本地草稿、暂存修改、AI Agent 对话记录、双向链接与主题设置均完整保留。

---

## 六、当前部署的变量清单与维护

> 以下是 **2026-12-27** 记录的官方部署（`Jeoitim/markmap-pp`）维护清单。自部署者应替换成自己的应用名、Client ID、slug 与 Worker 域名；**任何 Client Secret 都只能放在 Cloudflare Worker 的加密 Secret 中，不能写入本文档、前端变量、GitHub Actions Variables 或代码仓库。**

### 6.1 固定回调地址

**Web 端回调地址**（保留末尾 `/`）：

GitHub App 与 Gitee 应用已登记以下 4 个 Web 回调地址：

```text
https://jeoitim.github.io/markmap-pp/
https://mark.jeoitim.cc.cd/
https://markmap-pp.pages.dev/
http://localhost:5173/
```

AtomGit 当前登记前 3 个线上地址，第 4 个本地地址为 `http://127.0.0.1:5173/`：AtomGit 校验不接受 `http://localhost:5173/`（提示“请输入正确的URL地址”）。

**桌面端 OAuth 中转回调地址（零端口冲突）**：

为支持 Electron 桌面端通过系统浏览器登录授权后自动经 `markmap-pp://oauth/callback` 弹回应用（避免绑定固定本地端口如 `5173`，`5173` 仅保留给 Web 本地 Vite 开发），Auth Worker 提供了固定 HTTPS 中转路由：

```text
https://auth.jeoitim.cc.cd/oauth/desktop/callback
```

需要在三个平台后台**追加登记**该回调地址（注意无末尾 `/`）：

- **GitHub App**：支持最多 10 个 Callback URL，在 App 设置的 **Callback URL** 列表点击 **Add Callback URL** 追加 `https://auth.jeoitim.cc.cd/oauth/desktop/callback`。
- **Gitee**：在第三方应用编辑页点击回调地址输入框旁的加号新增插槽，填入 `https://auth.jeoitim.cc.cd/oauth/desktop/callback`。
- **AtomGit**：在 OAuth 应用设置点击「新增回调地址」，填入 `https://auth.jeoitim.cc.cd/oauth/desktop/callback`。
- **若自部署或某平台限制仅允许单个回调地址**：可为桌面端单独创建一个 OAuth 应用（仅填 `https://<your-auth-worker>/oauth/desktop/callback`）；同时桌面端始终保留 **GitHub Device Flow（免后端直连）** 与 **手动 PAT / 本地 Git** 作为保底方案。

> Worker 的 `ALLOWED_ORIGINS` 与 `ALLOWED_REDIRECT_URIS` 保持现有 Web 站点白名单不变（已包含 `http://127.0.0.1:5173` 与 `http://127.0.0.1:5173/`）；Worker 自身已内置对打包桌面端 Origin（`markmap://app`）及其固定中转路径 `/oauth/desktop/callback` 的严格校验。

### 6.2 OAuth 应用公开标识

| 平台 | 应用名 | 公开 Client ID / slug | 备注 |
| :--- | :--- | :--- | :--- |
| GitHub App | `markmap-plus-plus` | Client ID：`Iv23liYHWFKIqaSjopoC`<br>slug：`markmap-plus-plus` | 4 个回调、OAuth during installation、Device Flow、用户令牌过期已启用；Webhook 关闭；Contents Read and write + Metadata Read-only |
| Gitee | `markmap++` | `8bc38dc2c9c4f08cd1dbde058a1aa7d357fd2dfd2ffef28bb8901db6977c8e38` | 4 个回调；权限 `user_info` + `projects`；已上传项目 Logo |
| AtomGit | `markmap` | `32807db20c0448609e78ac5cd6bd7c53` | 平台不接受应用名里的 `+` 等特殊字符；当前权限为项目只读、用户信息权限由平台锁定为读写，其余权限禁用 |

### 6.3 Cloudflare Worker：`markmap-pp-auth-worker`

- 域名：`https://auth.jeoitim.cc.cd`
- 配置入口：Workers & Pages → `markmap-pp-auth-worker` → Settings → Variables and Secrets

| 变量 / Secret | 类型 | 当前值 / 说明 |
| :--- | :--- | :--- |
| `ALLOWED_ORIGINS` | 变量（文本） | 浏览器 Origin 白名单，逗号分隔；覆盖 4 个回调地址对应的 Origin |
| `ALLOWED_REDIRECT_URIS` | 变量（文本） | OAuth Redirect URI 白名单，逗号分隔；必须保留末尾 `/` |
| `GITHUB_CLIENT_ID` | 变量（文本） | `Iv23liYHWFKIqaSjopoC`（公开） |
| `GITHUB_CLIENT_SECRET` | Secret（密钥） | 仅存于 Worker，不写入仓库或其他平台 |
| `GITEE_CLIENT_ID` | 变量（文本） | `8bc38dc2c9c4f08cd1dbde058a1aa7d357fd2dfd2ffef28bb8901db6977c8e38`（公开） |
| `GITEE_CLIENT_SECRET` | Secret（密钥） | 仅存于 Worker，不写入仓库或其他平台 |
| `ATOMGIT_CLIENT_ID` | 变量（文本） | `32807db20c0448609e78ac5cd6bd7c53`（公开） |
| `ATOMGIT_CLIENT_SECRET` | Secret（密钥） | 仅存于 Worker，不写入仓库或其他平台 |

> 当前官方实例把三个公开 Client ID 保存为普通变量（文本），三个 Client Secret 保存为加密“密钥”。若更偏好统一隐藏，也可以把六个都改为 Secret；公开 Client ID 的可见性本身不影响安全性。

### 6.4 前端构建变量（公开值）

**Cloudflare Pages（项目 `markmap-pp`）** 的 **Production** 与 **Preview** 环境都要维护以下文本变量；修改后需要触发一次新的部署才会进入前端构建产物：

| 变量 | 值 |
| :--- | :--- |
| `VITE_GIT_AUTH_WORKER_URL` | `https://auth.jeoitim.cc.cd` |
| `VITE_GITHUB_APP_CLIENT_ID` | `Iv23liYHWFKIqaSjopoC` |
| `VITE_GITHUB_APP_SLUG` | `markmap-plus-plus` |
| `VITE_GITEE_OAUTH_CLIENT_ID` | `8bc38dc2c9c4f08cd1dbde058a1aa7d357fd2dfd2ffef28bb8901db6977c8e38` |
| `VITE_ATOMGIT_OAUTH_CLIENT_ID` | `32807db20c0448609e78ac5cd6bd7c53` |

**GitHub Actions Repository Variables**（`Settings → Secrets and variables → Actions → Variables` 标签页，不是 Secrets）需要维护同样的 5 项；`.github/workflows/deploy-pages.yml` 的构建步骤通过 `vars.*` 读取它们，并在下一次工作流运行时生效。

### 6.5 修改与轮换步骤

1. **替换公开 Client ID / slug**：同步更新 Worker 中的 `*_CLIENT_ID`、Cloudflare Pages 的 Production + Preview 的 `VITE_*`，以及 GitHub Actions Repository Variables；确认三处一致后再重新部署 Pages。
2. **轮换 Client Secret**：只在各平台重新生成，并只更新 Cloudflare Worker 对应的 `*_CLIENT_SECRET` Secret；重新部署 Worker，必要时在平台侧撤销旧密钥。不要把 Secret 写到 Pages、Actions Variables、`.env.example`、日志或文档里。
3. **新增或修改回调域名**：同时修改三个 OAuth 平台的应用配置与 Worker 的 `ALLOWED_ORIGINS`、`ALLOWED_REDIRECT_URIS`；所有回调地址保留末尾 `/`。Gitee 创建页通过回调地址输入框旁的加号增加插槽（每个插槽一条 URL，回车会提交表单），且必须上传 Logo；AtomGit 使用「新增回调地址」按钮，支持多个回调，但拒绝 `http://localhost`。
4. **验证 Worker**：请求 `https://auth.jeoitim.cc.cd/health`，当前预期返回：

   ```json
   {"ok":true,"service":"markmap-pp-auth-worker","providers":{"github":true,"githubOAuthSecret":true,"gitee":true,"atomgit":true}}
   ```

   其中 `githubOAuthSecret` 反映 `GITHUB_CLIENT_SECRET` 是否存在；新增或轮换 Secret 后应看到对应布尔值保持为 `true`。
5. **不要改动**已有部署的 `ALLOWED_ORIGINS`、`ALLOWED_REDIRECT_URIS`（除非同步调整回调清单）；也不要把任何 Secret 写入前端构建变量或 Git 仓库。
