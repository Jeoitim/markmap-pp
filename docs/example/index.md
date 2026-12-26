---
title: 多平台 Git 同步
description: 通过统一 5 步连接向导接入 GitHub、Gitee、AtomGit 与桌面端本地 Git，支持 OAuth、设备授权、PAT 与多仓库切换。
outline: deep
---

# 多平台 Git 同步

markmap++ 支持通过 **GitHub**、**Gitee**、**AtomGit** 与桌面端 **本地 Git** 存储和同步 Markdown / Mermaid 笔记。应用只在你点击“同步”后创建提交，不会随每次输入自动推送。

## 平台能力对照

| 平台 | 网页端授权 | 桌面端授权 | 批量原子提交 | 适用说明 |
| --- | --- | --- | --- | --- |
| **GitHub** | GitHub App OAuth / PAT | `markmap-pp://` OAuth / Device Flow / PAT | 支持 | 默认推荐；支持单仓库级最小权限与分支 CAS 并发保护 |
| **Gitee** | OAuth / PAT | `markmap-pp://` OAuth / PAT | 支持 | 国内访问友好；官方批量提交接口；权限为账号级 |
| **AtomGit** | OAuth / PAT（只读） | `markmap-pp://` OAuth / PAT（只读） | 不支持 | **实验性 · 只读模式**：网页端可浏览历史，写入请改用桌面端本地 Git |
| **本地 Git** | 不适用 | 系统凭据管理器 / SSH | 支持 | 仅桌面端；直接调用系统 `git` 命令管理任意托管平台仓库 |

::: tip 零后端同样完整可用
即使未配置 OAuth 应用或授权 Worker，你仍然可以通过手动个人访问令牌（PAT）连接远程仓库；桌面端还可以免后端使用 GitHub Device Flow 或本地 Git。
:::

## 统一 5 步连接向导

打开左侧 **仓库** 页签（或点击底栏 Git 图标打开 **仓库设置**），向导会引导你完成连接：

1. **选择平台**：在 **GitHub**、**Gitee**、**AtomGit** 或桌面端 **本地 Git** 之间选择。
2. **授权登录**：
   - **推荐网页授权**：点击主按钮在系统浏览器或当前页完成官方 OAuth 授权。
   - **桌面端自动回跳（零端口冲突）**：Electron 桌面版通过系统浏览器授权后，经 Auth Worker 的固定 HTTPS 回调中转并由自定义协议 `markmap-pp://oauth/callback` 自动弹回应用，不占用固定本地端口。
   - **GitHub 设备授权（Device Flow）**：桌面端可在无后端情况下直接显示验证码与二维码完成授权。
   - **高级选项：个人访问令牌（PAT）**：展开网页授权下方的保底入口填入令牌；若未部署 OAuth 服务，PAT 表单会自动展开。
3. **选择或创建仓库**：从列表检索目标仓库、手动输入 `owner/repo` 或完整 URL，也可直接使用“最近使用”标签快速切换（Gitee 还支持一键创建私有仓库）。
4. **选择目标分支**：从下拉框选择要同步的分支（如 `main`），系统会自动标记默认分支与受保护分支。
5. **完成连接**：确认平台、账号、仓库、分支与授权方式摘要后返回工作区，点击文件树中的文档即可拉取至本地缓存。

::: warning 关于 AtomGit 只读模式
AtomGit 官方 REST API 目前仅提供单文件写入接口，不支持多文件原子批量提交。为防止部分成功导致笔记库状态不一致，网页端明确限制为只读浏览。需要提交和推送 AtomGit 仓库时，请在桌面端使用 **本地 Git**。
:::

## 手动创建个人访问令牌（PAT）

### GitHub Fine-grained PAT（推荐）

1. 登录 GitHub，点击右上角头像 → **Settings → Developer settings**（或直接打开 [Developer Settings](https://github.com/settings/apps)）。
2. 进入 **Personal access tokens → Fine-grained tokens**，点击 **Generate new token**。
3. 填写名称、说明与过期时间；若选择 **No expiration**，请务必仅授权单个笔记仓库并妥善保管。
4. 在 **Repository access** 中选择 **Only select repositories**，勾选目标笔记仓库。
5. 在 **Repository permissions** 中将 **Contents** 设为 **Read and write**，其他保持默认。
6. 生成后立即复制令牌（GitHub 仅显示一次），回到 markmap++ 的 PAT 输入框完成连接。

### Gitee / AtomGit PAT

- **Gitee**：在账号 **设置 → 安全设置 → 私人令牌** 生成令牌，仅勾选 `user_info` 与 `projects` 权限。
- **AtomGit**：在个人设置中生成访问令牌（当前网页端仅用于只读浏览仓库与历史）。

::: danger 令牌安全红线
不要把 PAT 写入 Markdown 文档、代码仓库、截图、聊天记录或前端环境变量。怀疑泄露时请立即在对应平台撤销并重新生成。
:::

## 多仓库切换与切换授权方式

- **添加多个仓库**：已绑定仓库后，在 **仓库设置 → 远程仓库** 点击添加新仓库即可再次进入 5 步向导；随时点击标题栏右侧「返回」可回到当前仓库管理卡片。
- **无缝切换**：已绑定列表支持按平台图标快速识别并一键切换当前工作仓库。
- **切换授权方式**：在已绑定仓库卡片点击“切换授权方式”，可以在 OAuth、Device Flow 与 PAT 之间自由切换；同一仓库下的本地缓存文件与未提交草稿会完整保留。

## 缓存与状态标识

| 标记 | 状态 |
| --- | --- |
| 灰点 | 文件存在于远程，尚未拉取到当前设备 |
| 绿点 | 本地缓存与远程一致 |
| `A` | 新增文件 |
| `M` | 修改文件 |
| `R` | 重命名或移动文件 |
| `D` | 删除文件 |

标题栏状态点对应当前打开的文档：绿色表示已同步，橙色表示已暂存但未推送，黄色表示正在同步。

## 文件管理与原子同步

- 文件夹支持折叠，灰色缩进辅助线用于识别层级。
- 文件和文件夹支持拖拽移动（移动端支持长按拖动）。
- 右键可重命名、复制、剪切、新建、粘贴或删除；内联重命名按 `Enter` 确认、`Esc` 取消。
- 空文件夹仅保存在本地，放入文件后才会写入 Git 提交。

点击紫色同步按钮后，全部待处理改动会合并为**一次提交**：

```text
update: add notes/new.md
update: edit notes/topic.md
update: rename old.md to archive/old.md
update: delete draft.md
update: change multiple markdown files
```

同步前应用会校验远程分支 HEAD 是否仍是本地拉取时的版本。如果其他设备已经推送了新提交，同步会中止以避免静默覆盖。

## 刷新与放弃

- **刷新**：重新读取远程目录和最新提交，不会自动推送本地草稿。
- **放弃**：清除所有本地暂存操作，并将已缓存文件恢复至远程最新提交。

::: danger 放弃修改不可撤回
执行前请确认本地草稿不再需要。已经推送至远程仓库的提交不受影响，仍可通过 Git 历史找回。
:::

## 存储与安全边界

- **Web 版**：仓库绑定信息与文档缓存保存在当前浏览器的 IndexedDB，不会写入构建产物。
- **桌面版**：敏感凭据优先使用操作系统提供的安全存储（Windows DPAPI / macOS Keychain / Linux 密钥环）；在 Linux 无可用密钥服务时拒绝明文落盘。
- 公共或共享设备上不建议长期保留仓库绑定。
