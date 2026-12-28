# Markmap++ 1.4.0 开发路线图

Status: Planned (`1.4.0`)  
Baseline: `main` at `bd54023` (2026-12-28) / desktop dev base `1.3.5` / latest release `1.3.4`  
Theme: Mind Map Workflow, Portability & Architecture Update（架构减负、大图导航、画布拖拽重排与跨工具互通）

## 1. 目标与边界

`1.3.3` 与 `1.3.4` 已经补齐了渲染性能与导出安全、折叠视口锚定与流畅动画、Markmap 1.x Frontmatter 对齐与偏好设置直接回写、正交三态节点样式（`cards` / `classic` / `minimal`），以及三种布局（`tree` / `two-sided` / `org-chart`）。

`1.4.0` 的目标不是堆砌边缘功能，而是围绕**真正高频的思维导图工作流**与**长期可维护性**做一次克制、高回报的升级：

1. **先把底座拆清爽、把首屏包变轻**（消除单文件 500 KB 与 3.6 MB 主包的技术债）；
2. **让大图浏览与开会讲解变得顺手**（画布搜索、方向键导航、子树聚焦/演讲模式、可选缩略图）；
3. **补齐画布直接编辑的最后一块拼图**（拖拽节点改挂父级与调整顺序，实时回写 Markdown）；
4. **打通与主流脑图工具的迁移入口**（OPML 双向导入导出、XMind 导入）。

### 保留的技术架构
- 以 Markdown 为唯一源文件、零自建后端的本地优先工作流；
- `packages/markmap-view-plus` + D3 SVG/`foreignObject` + 可编辑节点 + 双向 Markdown 同步；
- 3 种布局（`tree` / `two-sided` / `org-chart`）× 3 种节点样式（`cards` / `classic` / `minimal`）× 12 套社区配色主题；
- 源码 / 视觉双模式编辑器、KaTeX、Mermaid、多平台 Git 同步、Pi AI Agent、Web / Electron 桌面端与双语文档站。

### 明确不在本轮范围
- 不引入 Canvas 渲染后端，不迁移上游 `@markmap/*` 包或替换 `markmap-plus`；
- 不新增自建云端/数据库或多人实时协作；
- 不重写 Git Provider 或 Agent 核心协议，不做无关全仓库包重命名；
- 不提前启用未配置签名的桌面端自动更新。

## 2. 执行规则

- 开始前先 `git fetch origin` 并核对 `main` HEAD、远端 tags 与工作区；使用独立开发分支（例如 `feat/1.4-roadmap`），不直接向 `main` 提交未验证代码。
- 每个 Phase 保持独立、可审阅、可回退的 commit；单测与对应功能同阶段提交。不要 `squash` 或混入无关修改，不要强推。
- 所有性能、包体积与交互结论均以真实构建产物和 Chromium CDP E2E 实测数据为准，不得用 mock 指标代替。
- 每完成一个 Phase 先跑通该阶段 Gate 检查并记录 commit SHA 与结果，再进入下一阶段。
- 本轮涉及较大范围重构与 `1.4.0` minor 版本提升：合并 `main` 与推送发布 tag 前须获得维护者明确确认。

---

## Phase 0 — 架构减负、主包瘦身与基线清理

**目标 commit：** `refactor: modularize markmap-hooks and reduce initial web bundle size`

**背景基线：**
- `apps/web/src/components/markmap-hooks.tsx` 单文件约 **506 KB（~7,000 行）**，状态、导出、设置、仓库、弹窗与渲染逻辑高度耦合；
- Web 生产主包 `apps/web/dist/assets/index-*.js` 约 **3.62 MB（gzip ~1.18 MB）**；
- 根 `pnpm lint` 存在 4 处既有报错（`.claude/tmp/spacing-check.mjs`、`scripts/perf/run-perf.mjs`、`scripts/perf/verify-two-sided.mjs`）。

**任务清单：**
- [ ] 记录当前基线数据：`apps/web/dist` 各 chunk 大小、gzip 体积、Vitest 全量结果及既有 lint 报错清单。
- [ ] 按高内聚边界逐步拆分 `markmap-hooks.tsx`（保持对外行为 100% 不变）：
  - `apps/web/src/components/markmap-export.ts`：`createExportSvg`、`prepareExportSvg`、`createInteractiveHtml`、独立 Mermaid SVG 导出等纯导出管线；
  - `apps/web/src/components/settings-store.ts`：`AppSettings` 类型、默认值、`loadSettings` 迁移逻辑、主题与字体预设表；
  - `apps/web/src/components/preferences-panel.tsx`：偏好设置弹窗 UI；
  - `apps/web/src/components/export-panel.tsx`：导出弹窗 UI（文档 / 图片 / 保存到仓库三页签）。
- [ ] 审查并优化代码分割（`manualChunks` / `React.lazy`）：将非首屏必需的重依赖（如 `mermaid`、大型编辑器扩展、导出专用模块、偏好/仓库/导出弹窗等）按需异步加载，显著降低首屏主包体积；避免引入循环依赖或白屏闪烁。
- [ ] 清理 4 处既有根 `pnpm lint` 报错（移除或忽略临时 `.claude/tmp/` 脚手架文件，清理 `run-perf.mjs` / `verify-two-sided.mjs` 未使用导入），使根 `pnpm lint` 恢复 `0 errors`。
- [ ] 为拆出的 `markmap-export.ts` 与 `settings-store.ts` 补齐核心单元测试（重点覆盖 `org-chart` 表格导出、三态节点样式迁移、离线 HTML 生成）。

**Gate：**
- 根 `pnpm lint` 与 `pnpm --filter markmap-plus-plus-web lint` 均 `0 errors`；
- `pnpm test`、`pnpm test:web`、`pnpm build:app`、`pnpm build:desktop`、`pnpm build:site` 全通过；
- 既有 4 套 Chromium E2E 脚本（`verify-export.mjs`、`verify-fold-anchor.mjs`、`verify-two-sided.mjs`、`verify-markmap-1x.mjs`）零回归；
- 记录重构前后 `markmap-hooks.tsx` 行数与主包 `index-*.js` raw/gzip 体积对比。

---

## Phase 1 — 大图画布导航、节点搜索与演示聚焦

**目标 commit：** `feat: add canvas node search, keyboard navigation, focus mode and minimap`

**定位：** `packages/markmap-view-plus/src/view.ts`、`action.ts`、`style.css`、`apps/web/src/components/`。

**任务清单：**
- [ ] **导图节点内搜索（`Ctrl/Cmd+F`）**：
  - 复用 `markmap-view-plus` 已有 `setHighlight`、`centerNode`、`ensureVisible` 能力；
  - 焦点在导图画布时拦截 `Ctrl/Cmd+F`，打开轻量毛玻璃浮动搜索条（不遮挡主体内容，不抢占编辑器搜索）；
  - 支持大小写不敏感的纯文本匹配（包含 CJK 与 HTML 节点的 `textContent`）、匹配计数（`n / total`）、`Enter` / `Shift+Enter` 前后跳转、`Escape` 关闭并清除高亮；
  - 命中节点位于已折叠分支时自动展开其祖先链再居中定位。
- [ ] **纯键盘节点导航**：
  - 选中节点后支持方向键在可见节点间游走（根据当前 `effectiveLayout` 感知方向：`tree`、`two-sided` 左侧镜像、`org-chart` 纵向层级）；
  - 支持 `Space` 切换当前选中节点折叠/展开、`Home` / 快捷键回到根节点、`Enter` 新增同级、`Tab` 新增子节点、`Delete` 删除节点、`F2` 进入文字编辑（不冲突输入框与编辑器焦点）。
- [ ] **子树聚焦与演示模式（Focus / Present）**：
  - 选中任意分支节点后可一键“聚焦此分支”（临时只渲染该子树并自动适应画布），顶部显示轻量面包屑栏支持逐级返回上级或退出聚焦；
  - 仅作用于视图层，**绝不修改**用户 Markdown 源文件、Frontmatter 或撤销栈；
  - 兼容演示场景：支持从当前聚焦分支逐步展开子节点（Next / Prev step），适配浅/深色主题与 `prefers-reduced-motion`。
- [ ] **可选缩略图（Minimap）**：
  - 预览设置或浮动工具条提供开关（默认可按需开启，避免干扰小图）；
  - 以极轻量 SVG 几何框（节点 rect + 当前视口框）渲染，支持点击/拖拽缩略图快速平移主画布；
  - 仅在布局更新或视口变化时更新视口框（零重排、零 `foreignObject` 复制），大图中保持流畅。
- [ ] 补齐全部中英文 i18n 文案与快捷键文档说明。

**Gate：**
- 单测覆盖节点搜索匹配/折叠祖先展开、三种布局下的方向键移动、聚焦子树恢复原图；
- 新增真实 Chromium E2E 脚本 `scripts/perf/verify-navigation.mjs` 验证搜索跳转、键盘游走、`org-chart` & `two-sided` 方向键、子树聚焦/退出零源文件改动、缩略图拖拽平移与导出不受搜索/聚焦 UI 污染。

---

## Phase 2 — 画布直接拖拽重排与改挂节点

**目标 commit：** `feat: support drag-and-drop node reparenting and reordering in mind map`

**定位：** `packages/markmap-view-plus/src/action.ts`、`view.ts`、`to-markdown.ts`（新增纯树变换辅助 module 如 `tree-mutate.ts`），以及 `apps/web/src/components/`。

**任务清单：**
- [ ] 编写纯函数 `packages/markmap-view-plus/src/tree-mutate.ts`（零 DOM 依赖）：
  - `moveNode(root, sourceNode, targetNode, position: 'before' | 'after' | 'inside')`；
  - 严格防护：禁止将节点拖入自身或自身后代（防成环）、禁止移动根节点、禁止同位无效写入；
  - 保留被移动节点及其完整子树的 `content`、`payload`、`fold` 状态与内部顺序。
- [ ] 在 `view.ts` / `action.ts` 实现阈值触发的节点拖拽交互：
  - 按下移动超过阈值（如 `6px`）才进入拖拽态，确保单击选中、双击编辑、折叠圆点点击、文本选择互不干扰；
  - 兼容全部三种布局（`tree`、`two-sided` 左右镜像、`org-chart` 纵向上下左右判定）与任意 `zoom` 缩放倍率；
  - 拖拽时绘制清晰的实时反馈：半透明跟随预览标签、目标节点高亮框（`inside` 改挂为子节点）或插入参考线（`before` / `after` 调整兄弟顺序）；
  - 按 `Escape` 随时取消拖拽，不触发任何树修改。
- [ ] 拖拽落位后回调 `onNodeMove`：复用既有 `syncFromMap`（`toMarkdown`）回写编辑器 Markdown，并作为单次撤销步骤纳入历史记录；`Ctrl/Cmd+Z` 可一键恢复。
- [ ] 兼容 `editable: false` / `display` 只读模式（自动禁用拖拽）及触摸/移动端滚动不误触。

**Gate：**
- 单测覆盖 `tree-mutate.ts` 的 `before` / `after` / `inside`、跨分支改挂、成环拒绝、根节点保护、子树顺序与 `toMarkdown` 往返一致性；
- Chromium E2E 验证三种布局下真实指针拖拽重排/改挂、取消拖拽、撤回恢复、零报错与双击编辑/折叠无冲突。

---

## Phase 3 — 跨工具格式互通（OPML 双向 & XMind 导入）

**目标 commit：** `feat: add bidirectional OPML support and XMind import`

**定位：** 新增 `apps/web/src/components/opml-codec.ts`、`apps/web/src/components/xmind-import.ts` 及对应单测；接入导出弹窗（`export-panel.tsx`）与打开/拖入文件流程。

**任务清单：**
- [ ] **OPML 2.0 双向互通（纯 XML，零重依赖）**：
  - `exportMarkdownToOpml(markdown, title)`：将 Markmap 树导出为合法 OPML 2.0（转义 XML 实体、剥离 HTML 标签或保留纯文本语义、写入 `<head><title>` 与层级 `<outline text="...">`）；
  - `importOpmlToMarkdown(xml)`：使用安全 XML 解析（防 XXE / 无脚本执行），将嵌套 `<outline>` 还原为规范的标题/列表 Markdown，保留缩进与 `_note` 注释内容（如有）；
  - 对畸形 XML 或空文件提供明确中英文错误提示。
- [ ] **XMind 导入（`.xmind`）**：
  - 优先评估最轻量的 ZIP 读取方案（如最小 `fflate` 或原生解压流），支持：
    - 现代 XMind ZEN / 2020+ 的 `content.json`（含多画布 sheet 合并或选择、主题标题、备注、链接、折叠状态及 `<!-- markmap: fold -->` 可选保留）；
    - 旧版 XMind 8 的 `content.xml`；
  - 仅导入结构与安全文本内容，忽略二进制附件或以明确提示跳过，避免大体积内嵌资源拖垮编辑器。
- [ ] **统一交互入口**：
  - 文件打开弹窗与窗口拖拽支持 `.opml`、`.xmind` 后缀（导入为新标签页 Markdown 文档，不覆盖当前未保存内容）；
  - 导出面板“导出文档”页签新增 **OPML** 格式选项；
  - 若需要新增桌面端文件对话框过滤后缀，同步更新 `apps/desktop/src/main/main.ts` 与 `contracts.ts`。

**Gate：**
- 单测覆盖 OPML 双向往返（中文、特殊 XML 字符、深层嵌套、空节点、畸形 XML 报错）与 XMind `content.json` / `content.xml` 样本转换（多 sheet、备注、链接、损坏压缩包报错）；
- Chromium E2E 验证从导出面板生成合法 OPML 文件、重新导入为新标签页并正确渲染思维导图，以及 XMind 样例文件导入渲染。

---

## Phase 4 — 全面回归、文档/截图刷新与 `1.4.0` 发布门槛

**目标 commit：** `chore: validate and prepare 1.4.0 release`

**任务清单：**
- [ ] 完整复核 Phase 0–3 所有 Gate 证据，在最终代码树上运行全部检查：
  - `pnpm --filter markmap-view-plus build`
  - `pnpm lint`（必须 `0 errors`）
  - `pnpm --filter markmap-plus-plus-web lint`（必须 `0 errors`）
  - `pnpm test`、`pnpm test:web`
  - `pnpm build:app`、`pnpm build:desktop`、`pnpm build:site`
  - `node scripts/perf/verify-export.mjs`
  - `node scripts/perf/verify-fold-anchor.mjs`
  - `node scripts/perf/verify-two-sided.mjs`
  - `node scripts/perf/verify-markmap-1x.mjs`
  - 新增的 `verify-navigation.mjs` 及拖拽 / OPML / XMind E2E 脚本
- [ ] 更新 `README.md`、`README.en.md` 特性介绍（补充 `cards`/`classic`/`minimal` 节点样式、`tree`/`two-sided`/`org-chart` 布局、Markmap 1.x Frontmatter 与设置双向同步、画布搜索/键盘导航/聚焦/缩略图、拖拽重排、OPML/XMind 互通）与新版 16:9 演示截图。
- [ ] 补全中英文 `1.4.0` 使用文档（`docs/mind-map-usage/`、`docs/export/` 等）与版本日志（`docs/version-log/index.md`、`docs/en/version-log/index.md`）。
- [ ] 复查 `scripts/perf/` 性能基准与 `apps/web/dist` 产物体积对比，确保无明显性能回退。
- [ ] **获得维护者明确确认后**：保留各 Phase 独立 commit 合并至 `main`，推送无 `v` 前缀 tag `1.4.0`（触发 Pages 部署与 Windows/Linux 桌面包 Release 构建），验证 Release 资产齐全并清理已合并临时分支。

---

## 3. 进度与基线追踪表

| Phase | Commit | 核心交付 | Gate 状态 |
| --- | --- | --- | --- |
| 基线 | `bd54023` | `markmap-hooks.tsx` ~506 KB / 主包 `index-*.js` ~3.62 MB / 4 处既有 root lint 错误 | Recorded |
| 0 Architecture | pending | 拆分 `markmap-hooks.tsx`、按需分包瘦身、根 `pnpm lint` 清零 | Planned |
| 1 Navigation | pending | 画布 `Ctrl/Cmd+F` 搜索、布局感知方向键导航、子树聚焦/演讲模式、可选缩略图 | Planned |
| 2 Drag & Drop | pending | 画布直接拖拽重排/改挂节点 + 成环防护 + `toMarkdown` 回写与撤销 | Planned |
| 3 Portability | pending | OPML 2.0 双向互通 + XMind（`.xmind`）导入 | Planned |
| 4 Release | pending | 全量回归、README/截图/文档更新、确认后发布 `1.4.0` | Planned |

## 4. 下一轮对话启动提示词（复制整段使用）

> 请在 Jeoitim/markmap-pp 仓库工作，先读取根目录 `ROADMAP.md`，同步远程 `main` 并核对当前 HEAD 与 tags。按路线图使用独立开发分支分阶段（Phase 0 → 4）推进，每阶段保持独立 commit、先测后验收，并记录真实的包体积/性能前后对照和 Chromium E2E 证据。保持现有 Markdown 优先 + D3 SVG/foreignObject + 可编辑节点 + 3 布局 × 3 样式 × 12 主题 + Web/Electron 架构。全部 Phase 完成并验证通过后先向我汇报完整结果、对比数据与截图，在我明确确认后再合并 `main` 并打 `1.4.0` tag 发布。
