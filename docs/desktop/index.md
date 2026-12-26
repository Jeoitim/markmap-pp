---
title: Electron 桌面开发
outline: deep
---

# Electron 桌面开发

本页面向需要本地开发、打包或排查桌面能力的用户。普通用户的版本选择、下载和首次使用请查看 [Web 与桌面 App](/app/)；这里集中说明 Electron 特有的本地能力、桌面端 OAuth 回跳与构建流程。

## 桌面版增加的能力

| 能力 | Web 版 | 桌面版 |
| --- | --- | --- |
| Markdown / Mermaid 编辑、导图、Agent、多平台 Git 同步 | 支持 | 支持 |
| 系统文件对话框 | 浏览器受限 | 原生打开与保存 |
| 本地 Git 工作区 | 不可直接访问 | 支持用户选择的目录（含 AtomGit 完整读写） |
| OAuth 零端口冲突回跳 | 站点回调 | 系统浏览器授权后经 `markmap-pp://` 自动弹回 |
| GitHub Device Flow | 需可选 Worker | 主进程直连，免后端免 Secret |
| 应用窗口与系统集成 | 浏览器标签页 | 独立 Electron 窗口与系统材质标题栏 |

桌面版渲染界面与 Web 版共用，Electron 主进程负责窗口、文件、自定义协议、安全存储和本地 Git 等系统能力。

## 桌面端 OAuth 回跳机制（零端口冲突）

为避免绑定固定本地回环端口（如 `5173`，仅保留给 Web 本地 Vite 开发）导致端口占用冲突，桌面端采用 **HTTPS 中转 → 自定义协议 `markmap-pp://`** 方案：

1. 点击网页授权后，主进程生成随机 `state` 并记录 pending 会话，在系统浏览器打开官方授权页。
2. 授权完成后，平台跳回 Auth Worker 的固定路由 `https://<your-auth-worker>/oauth/desktop/callback`。
3. Worker 严格校验 `code` / `state` / `error` 参数并输出防 XSS 的轻量页面，自动拉起 `markmap-pp://oauth/callback?...`（同时提供手动“打开 markmap++”按钮）。
4. Electron 主进程通过单实例锁（Windows / Linux `second-instance`、macOS `open-url`）接收 URL，校验协议、路径、长度与 `state`（防 CSRF 与重放）后安全转发给渲染进程。

如果未部署 Auth Worker，桌面端依然可以直接使用 **GitHub Device Flow**、**手动 PAT** 与 **本地 Git**。

## 开发环境

- Node.js 22 或更高版本
- pnpm 10
- 本地 Git（使用本地 Git 工作区时需要）

从仓库根目录安装依赖并启动桌面开发环境：

```bash
corepack enable
pnpm install
pnpm dev:desktop
```

## 构建与打包

```bash
# 编译桌面主进程和渲染资源
pnpm build:desktop

# 按当前平台生成安装包或可运行产物
pnpm --filter markmap-plus-plus-desktop make:win
pnpm --filter markmap-plus-plus-desktop make:linux
pnpm --filter markmap-plus-plus-desktop make:mac
```

Windows 和 Linux 的正式包由 GitHub Actions 在推送不带 `v` 前缀的版本 tag（如 `1.3.0`）时自动构建并发布到 Releases；`prepare` 任务会自动将 `apps/desktop/package.json` 推进至下一个开发基础版本。macOS 命令用于本机手动构建，产物位于 `apps/desktop/release/`。

## 本地文件、Git 与安全边界

- “打开”和“保存”使用系统原生文件对话框，不会扫描用户未选择的目录。
- 本地 Git 功能要求 `git` 位于系统 `PATH`；Windows 使用 Git for Windows，macOS 可使用 Xcode Command Line Tools 提供的 Git。
- Electron 渲染区与主进程隔离，文件、OAuth 回调和 Git 操作均通过受控的 IPC 接口执行。
- Linux 敏感配置优先使用系统密钥环；没有可用密钥服务时，应用拒绝将敏感缓存以明文保存。
