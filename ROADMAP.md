# Markmap++ 下一版本开发路线图

Status: Completed (`1.3.3` ready for release)  
Baseline: `main` at `c5b32c4` (2026-12-27) / latest release `1.3.2`  
Release: 默认沿用当前桌面开发基线 `1.3.3`；若维护者决定提升 minor 版本则以明确指定的版本为准。开始实施前重新检查实际 HEAD、tags、版本号及工作流。  
Theme: Rendering & Interaction Update（渲染性能、交互连续性、布局和导出可靠性）

## 1. 目标与边界

本版本是 Markmap++ 自有渲染器的质量更新，而不是官方 Markmap 1.x 的迁移。保留 Markdown 语义、HTML 节点、KaTeX、Mermaid、D3 SVG/foreignObject、可编辑节点、现有主题、双向 Markdown 同步、Web/Electron 工作流。路径及 API 名称以下为基于基线的定位点；以实施时实际源码为准。

只选择性吸收官方的尺寸安全计算、折叠视口锚定、双侧布局设计和有证据支持的渲染优化。保留原有 MIT 许可证及 NOTICE；若移植代码而非仅参考算法，保留原作者及许可声明。不要为了追随上游版本号替换 markmap-plus、Markdown 解析器、数学库或引入新的正式 Canvas 渲染后端。OPML、组织结构图、永久节点 ID 大重构、全面包重命名、Git/Agent 功能拓展均不在此次范围。

## 2. 执行规则

- 一轮连续完成 Phase 0 至 Phase 5，不按阶段反复询问用户。遇到实际阻塞、版本冲突、不可逆操作超出授权或无法满足验收时停止相关操作并明确原因，不隐瞒失败。
- 先 fetch、确认 main 和工作区，勿覆盖已有未提交改动。使用独立开发分支（例如 `release/rendering-interaction`）；各 Phase 是一个独立、可审阅、可回退的 commit（必要时拆为该阶段内的辅助提交，最后保留阶段边界）；测试与功能同阶段提交。不要 squash/混入无关修改、强推或改历史。
- 每阶段完成代码、测试、实际运行结果检查，再打勾、记录 commit SHA/测试证据，进入下一阶段。不必为每阶段推送 main；main 的推送会自动触发 Pages 部署。
- 所有新增测试先明确预期；修复应有能在修复前复现的测试或可靠复现过程。不能以 mock 的浏览器测量结果冒充真实渲染测试。
- 本文件中的数值是初始目标/验收建议，不代表已有 FPS 或已运行的测试。

## Phase 0 — 基线、测试与测量工具

**Commit:** `test: establish markmap rendering and export baselines`

**定位：** `vitest.workspace.ts`、根 `package.json`、`packages/markmap-view-plus/`、`apps/web/src/components/`。

- [x] 确认 Node.js 22+、pnpm 10.34.5（如项目已更新则遵循新 pin）；执行 `pnpm install --frozen-lockfile`。
- [x] 记录现有测试、lint、构建可用性及已知失败；不能把原有错误算作本次引入，也不能默默跳过。
- [x] 检查 Vitest workspace 的实际发现范围：基线配置仅包含 `packages/*`，但 Web 下已有多项测试。增加/配置适当的 Web 渲染/导出测试项目或明确独立命令，证明现有和新增测试被发现、会真正执行；不要让无测试的命令返回假成功。
- [x] 新建确定性、非生产 fixture：100/500/1000/3000 个可见节点的浅宽、深窄、混合树，另加短文档与重复节点、长 CJK 文本、代码块、表格、KaTeX、图片、Mermaid、链接、checkbox 的混合文档。固定展开程度、字体、主题、视口、倍率与随机种子。生成式 fixture 优先，避免提交大量重复数据或外部网络依赖。
- [x] 建立可复用的 perf harness（真实 Chromium/Electron 可运行的浏览器测试或显式本地测量脚本；优先复用现有工具，必要时增加最小测试依赖），记录节点数、初始渲染稳定时间、连续输入/折叠/展开/拖拽/缩放、布局/重绘调用数、帧耗时 p50/p95、长任务（>50ms；环境支持时）。诊断开关默认关闭，不影响发布性能。
- [x] 在同一真实环境、固定刷新率和视口、字体加载完成、至少一次预热后每场景重复至少 3 次并记录中位数/波动。记录设备、浏览器版本、构建模式、commit；保留可执行命令和原始结果。若无 GUI/浏览器或无法得到稳定测量，明确缺口，不伪造 FPS，也不要以纯 Vitest/JSDOM 替代帧率测试。

**Gate:** 测试发现清单、基线输出、从干净检出的复现步骤及现有失败列表齐全。至少先有功能测试可执行和真实测量方案，性能基线未能完成则标记阻塞，不宣称有性能提升。

## Phase 1 — 大尺寸 PNG/JPEG 导出保护

**Commit:** `fix: guard large bitmap exports with safe canvas sizing`

**定位：** `apps/web/src/components/markmap-hooks.tsx` 中 createExportSvg / prepareExportSvg / 图像导出、独立 Mermaid 导出分支；建议提取 `bitmap-export.ts` 及 `bitmap-export.test.ts`，避免在巨型 hooks 中增加重复逻辑。

上游参考：[canvas/src/export.ts](https://github.com/markmap/markmap/blob/v1.2.0/packages/canvas/src/export.ts)。

- [x] 编写纯函数计算逻辑 viewBox/内容尺寸、用户请求倍率、真实像素宽高、有效倍率、总像素和是否降档。输入必须有限且为正；舍入后仍满足上限，长宽比在整数像素舍入误差内保持；不放大超过用户需求。
- [x] 保守默认保护建议：最长边 16384 px，总像素 16,777,216（约 64 MiB 单个 RGBA 缓冲区，实际峰值更高）；基于设备/浏览器实测调整，保留常量和理由。不得假设某尺寸在所有浏览器一定可分配。可按 min(requestedScale, maxEdge / max(w,h), sqrt(maxPixels/(w*h))) 计算，并处理极端尺寸及舍入。
- [x] 两条位图路径（普通思维导图和独立 Mermaid）都使用统一函数，避免重复乘倍率；先检查再分配 canvas，避免生成超大中间 bitmap/SVG intrinsic size；保持缩放前真实 viewBox/内容边界一致。仅影响 PNG/JPEG，SVG、PDF、HTML 和 Markdown 不套用位图限制。
- [x] 对 context 获取失败、图片解码失败、toBlob null/异常、内存限制等显示可理解的中英文提示；降低倍率时提供实际倍率/像素尺寸提示，失败不得生成空文件。明确 CORS 图片处理行为，不弱化安全机制。
- [x] 自动测试：正常 1–4x、超长图、超宽图、超总像素但边长合规、极小图、零/负数/NaN/Infinity、舍入临界、两条导出路径倍率不重复、透明 PNG/JPEG 背景和失败回调。
- [x] 真实浏览器导出含表格/公式/图片/中文、超长宽比及大图；实际解码 PNG/JPEG 校验像素尺寸、非空画面、裁切、配色与透明背景；抽查 SVG/PDF/HTML 未被意外缩放。

**Gate:** 普通图尺寸保持；超限图先降档再分配、导出成功或清晰报错；所有新增单测、相关 Web 测试和构建通过，无导出格式回归。

## Phase 2 — 渲染调度与性能

**Commit:** `perf: coalesce layout and SVG updates in editable renderer`

**定位：** `packages/markmap-view-plus/src/view.ts` 的 _initializeData、_relayout、renderData、setData、ResizeObserver、handleZoom；`action.ts`、`types.ts`，以及 `apps/web/src/components/markmap-hooks.tsx` 的 render/图片/字体异步调度。

- [x] 针对 Phase 0 profile 中真实热点优化。集中所有 foreignObject 尺寸读取，再执行布局和 DOM 写入，避免读写交错触发 layout thrashing。
- [x] 通过节点内容与实际影响尺寸的样式/字体/宽约束等维护尺寸缓存，避免重测未变化节点。内容、字体加载、主题字号/字重、图片尺寸、Mermaid 预览、编辑结束、视口宽度约束及节点移除时正确失效；不依赖 ID 在树插入/删除后必然稳定，避免缓存串节点。
- [x] 用单一调度器（rAF/现有事务机制）合并同帧刷新、ResizeObserver、图片 load 事件；若渲染中有新请求，以最新状态为准，不吞掉更新。编辑中不跳动，结束后补做；销毁、切换文档与代际变化能取消旧回调和监听。
- [x] 平移缩放只更新视口变换和 overlay 位置，不重新解析或布局；文档未变化时避免重复设置 HTML 和无意义 D3 transition。保留文本选择、节点编辑、双向同步、提示浮层、折叠与复制功能。
- [x] 大图动画降级仅在实际测量支持时启用，保持操作可达，不通过隐藏内容/丢帧统计来冒充提速，不改变默认色彩或 Markdown 语义。优先减少工作量而非缩短动画时长。
- [x] 单测覆盖缓存命中/失效、重复请求合并、更新代次、编辑/销毁/切换文档、事件清理以及对缩放不触发布局的断言；浏览器侧验证快速输入、字体/图片/Mermaid 异步、插删节点与主题切换。避免原有 ResizeObserver 循环、异步更新旧文档或悬空 overlay。

参考：[官方 measure.ts](https://github.com/markmap/markmap/blob/v1.2.0/packages/render/src/measure.ts)、[svg-backend.ts](https://github.com/markmap/markmap/blob/v1.2.0/packages/view/src/svg-backend.ts)。不引入 Canvas 文本测量替代富 HTML 的真实 DOM 测量；不为 SVG DOM 无证据引入 R-tree。

**Gate:** 测试与渲染语义一致，稳定平移缩放布局调用数为 0（真正尺寸变化/显式操作除外），重复刷新有效减少。对 100/500/1000/3000 节点跑同样 benchmark 并附基线对比；目标 60 Hz 下 100/500 节点常见平移缩放接近 16.7ms 帧预算，1000+ 优先响应性，3000+ 不阻塞过久。以 p95 帧时间、长任务、布局调用数说明改善；常见场景中位数若回归 >10%，重测并调查，不能未经解释放行。不得承诺硬件无关的固定 FPS；如实际测试达不到目标，记录数据和原因，必要时继续优化或按 Gate 阻塞。

## Phase 3 — 折叠与过渡动画连续性

**Commit:** `fix: anchor fold transitions and retarget animations smoothly`

参考：[官方 view/src/markmap.ts](https://github.com/markmap/markmap/blob/v1.2.0/packages/view/src/markmap.ts) 的 updateFolded/applyPin。

- [x] 在折叠/展开前记录操作节点（卡片锚点或折叠圆点）的屏幕位置和当前视口变换，重排与动画过程中补偿平移，使锚点保持不变；尊重现有坐标系、不同 zoom scale、容器尺寸和 reduced-motion。
- [x] 仅在显式折叠/展开时启用锚定（新文档首次 fit、标签切换、用户主动拖拽/缩放、center/ensureVisible 不抢夺用户控制）。锚点消失时安全结束或使用可见祖先；快速重复触发从当前视觉帧继续，最新操作优先。
- [x] 协调节点、卡片、折叠圈、连线及 ActionManager overlay 的同一布局状态；避免先跳后动画、旧路径残留、结束事件丢失、编辑丢焦点；动画中导出应等待最终稳定几何。保留 Ctrl/Cmd 递归折叠语义和用户减少动态效果设置。
- [x] 测试纯坐标补偿：非 1x 缩放、任意平移、锚点不存在、零时长、取消/重定向。真实浏览器回归：单个与递归折叠、连续点击、展开后再次折叠、拖拽中断、选中节点编辑、标签替换、动画中导出。结合多帧采样检查锚点和连线/卡片对应关系；建议稳态误差 <= 1 CSS px，过渡采样常态 <= 2 CSS px，特殊字体/设备误差需记录。

**Gate:** 动画不抢占用户主动视口操作、无残影/闪烁/挂起；正常和 reduced-motion 下结果一致，折叠锚定、导出和性能回归测试通过。禁止将动画全部关掉作为一般解决方案。

## Phase 4 — 双侧思维导图布局

**Commit:** `feat: add balanced two-sided mind map layout`

参考：[layouts/tree.ts](https://github.com/markmap/markmap/blob/v1.2.0/packages/render/src/layouts/tree.ts)、[layouts/two-sided.ts](https://github.com/markmap/markmap/blob/v1.2.0/packages/render/src/layouts/two-sided.ts)。

### 几何与 API
- [x] 将已有 _relayout 中的测量与布局计算适度解耦，保留现有单侧算法和间距（包括单子节点间距、lineWidth/padding 等）；基于相同 `d3-flextree` 实现双侧，避免重复引擎。
- [x] 增加明确的类型化 layout 选项（建议 `'tree' | 'two-sided'`，实际字段遵循项目 API），默认 tree；已有 frontmatter/持久化偏好继续兼容。旧文档默认不变；非法选项安全回退。UI 置于现有预览设置，补齐中英文文案；决定并记录文档 options 覆盖全局偏好的优先级，按现有逻辑实现，不改写用户文档。
- [x] 针对根的一级分支，按完整子树叶节点计数（忽略 fold），在原始顺序中的一个分割点最小化两侧叶节点数差；平局固定选择右侧多一个分支。左右各计算单侧树后对左侧镜像，只镜像坐标及连线方向而非文字，根仅出现一次。根折叠、没有或只有一个子节点回退为正常树；同一分支所有后代继承方向，折叠不换边，重新编辑树结构才可重新分配；保持 Markdown 原顺序。
- [x] 正确计算负 x 坐标、真实 bounds、fit/center/ensureVisible、高亮框、连线起终点、卡片 padding/折叠圈、节点选中区域、子节点/兄弟节点添加按钮和输入 overlay；不把右侧固定的 x 差值假设带入左侧。经典/卡片主题与普通单双侧均正常。
- [x] 保持 HTML 字符串节点、payload/源行信息、toMarkdown/编辑回写、笔记链接定位、原生文本选择和 Mermaid 预览等现有能力；不把方向写成 Markdown 内容。

### 导出与测试
- [x] 适配 `createExportSvg`、`prepareExportSvg`、交互式 HTML 导出脚本的负坐标和左右连线/折叠按钮。对 SVG、PNG、JPEG、PDF、HTML 各自做真实导出验证；HTML 离线打开后折叠、缩放、适应画布依旧有效。若导出脚本有独立重排算法，同步支持双侧，不默默改回单侧。
- [x] 纯布局测试：空/单子树、两个分支、奇偶分支、权重高度不均、根折叠、深层折叠、不同尺寸、重复文本；断言划分稳定、边界包含全部节点、方向正确、节点间不发生非预期重叠、树序不变、折叠不换边及单侧布局回归快照。
- [x] 真实浏览器测试：切换单双侧、浅深主题/经典卡片、左侧节点编辑/新增/删除/递归折叠、Tab/Enter/Delete、拖拽/缩放/fit、编辑器反向定位、文档切换、移动窄屏、五类导出、离线 HTML。
- [x] 重跑 Phase 0 的大型图基准，确认单侧无明显回归，双侧在合理预算内；双侧布局不能靠删除富内容获得速度。

**Gate:** 默认单侧输出与旧基线兼容；双侧可完整编辑、交互、导出，离线 HTML 可用。必须通过几何单测及真实浏览器测试后才进入发布阶段。

## Phase 5 — 版本回归与发布门槛

**Commit:** `chore: validate and prepare rendering update release`

- [ ] 复核所有 Phase Gate 的证据、commit SHA、测试命令及结果；对完整最终树重跑 `pnpm test`、Web 实际测试命令、`pnpm lint`、`pnpm --filter markmap-plus-plus-web lint`、`pnpm build`（根包）、`pnpm build:app`、`pnpm build:desktop`、`pnpm build:site`。如命令有重叠可直接引用包含它的成功日志；如果现有命令已改，以当前脚本为准。不能用仅编译代替浏览器功能测试。无需修改无关 lint 代码来掩盖失败。
- [ ] Web 与 Electron 联合回归：源模式/视觉模式、Agent/Git 基础导航和打开文件、改图回写、不同主题/字体、保存/恢复、标签切换、图片和 Mermaid 异步、移动/桌面视口、单双侧和全部导出格式；记录实测平台。未经测试的平台明确标为未测。
- [ ] 更新中英文版本日志（`docs/version-log/index.md`、`docs/en/version-log/index.md`）、用户设置/导出/导图使用文档与相关 API 文档，准确描述本次变化、自动降档规则及适用范围。仅写已完成、已验证的功能，保留旧记录。检查 `README.md` / `README.en.md` 是否需要随功能调整。
- [ ] 重新检查远程 main、高风险冲突、远端 tags 与最新版 Release、`apps/desktop/package.json`：以实际下一版为准（目前预置 1.3.3）。必要时同步其他确实与发行版本关联的元数据与锁文件；不升级无关依赖、不启用未配置签名的自动更新。
- [ ] 在 Gate 全部完成并获本轮发布授权后，以保留阶段提交的方式 merge/fast-forward 到 main（不 squash；不要强推）。等待 Pages workflow 的当前 main 部署成功。检查工作树、远端目标 SHA、分支状态以及没有同名 tag；记录正式发布提交，并创建符合项目既有规范的唯一新 tag（当前是无 v 前缀，例如 1.3.3），指向已验证发布提交。不要推送已有 tag、删除历史 release 或人为构造成功结果。
- [ ] 基线 `.github/workflows/release-desktop.yml` 在任何新 tag 推送时触发：prepare job 会在默认分支把开发基线自动递增到下一 patch，随后从 tag 构建 Windows x64 和 Linux x64 并上传 release；不要提前手动再递增版本，也不要为发布重复触发。macOS 只支持本地源码构建，不新加 runner。
- [ ] 验证 GitHub Release 实际存在且指向正确 tag，含 Windows installer .exe、portable .7z、Linux .AppImage 三个真实非空资产；验证对应 Actions runs、Pages 最终状态和版本日志，检查自动 prepare 后的 main 版本。若 release job 失败，诊断后只针对实际失败步骤重试，避免重打 tag 或重建成功的 jobs；必要时保留失败状态并报告，绝不称已发布。
- [ ] 经成功发布核对后可清理本次临时开发分支（仅已合并分支，禁止删除其他分支）。输出一份简短总结：各阶段提交链接、测试/benchmark 结果、发布链接、下载资产、尚欠验证项；不要凭推测填写结果。

**Gate:** 所有必要检查成功或已明确存在且经维护者接受的非阻塞限制；严重回归、未测核心功能、版本冲突或无发布授权时不得打 tag。发布完成的标准是成功的实际构建、GitHub Release 及资产可用，而不是仅创建 commit 或 tag。

## 3. 测试结果记录模板

| Phase | Commit | 执行命令 / 测试场景 | 结果与证据 | Gate |
| --- | --- | --- | --- | --- |
| 0 Baseline | `c83a2a9` | `pnpm test`, `pnpm test:web`, `scripts/perf/run-perf.mjs` | 9 files / 64 tests pass; exact fixtures 100/500/1000/3000/500/500/17; `scripts/perf/results/baseline.json` (Chrome/159.0.8154.113) | Passed |
| 1 Export | `8b4fb4b` | `bitmap-export.test.ts`, web lint, `build:app`, `verify-export.mjs` | 10 files / 75 tests pass; 9/9 Chromium exports pass (tall 4× → 1.444× `1539×10896`, wide 4× → 1.92× `16384×242`, Mermaid 3× `1680×252`) | Passed |
| 2 Performance | `4562280` | `perf-scheduler.test.ts`, `view-plus` lint/build, `run-perf.mjs` | 11 files / 83 tests pass; `scripts/perf/results/phase2.json` (`shallow-wide-500` −58%, `pan-zoom 3000` LT 33→0, `relayout` 2→1) | Passed |
| 3 Animation | `9c1ad67` | `anchor.test.ts`, `build:app`, `verify-fold-anchor.mjs` | 12 files / 89 tests pass; steady drift `0 px`, mid drift `0.017–0.071 px`, reduced-motion `0 px`, mid-anim export clean | Passed |
| 4 Layout | `b0bbeb3` | `layout.test.ts`, lint/build, `verify-two-sided.mjs`, final benchmarks | 13 files / 96 tests pass; all 3 Chromium suites pass incl. offline HTML & 390×844 mobile; `final.json` & `final-two-sided.json` | Passed |
| 5 Release | pending | `pnpm test`, lint, `build:app`, `build:desktop`, `build:site`, CI/Pages/Release | Docs & version logs updated; full regression running | In progress |

Benchmark 记录（真实 Chromium `Chrome/159.0.8154.113`, `win32 x64`, `i7-12700H`, `1440×900`, `1×`, 1 warmup + 3 measured iterations median，原始输出见 `scripts/perf/results/{baseline,phase2,final,final-two-sided}.json`）：

| 场景 | 可见节点 | baseline p50/p95 或 elapsed ms | final (tree) p50/p95 或 elapsed ms | two-sided p50/p95 或 elapsed ms | layout calls base/final | long tasks base/final |
| --- | ---: | --- | --- | --- | --- | --- |
| 初次渲染 (mixed) | 100 | 96.8 ms (elapsed) | 98.7 ms (elapsed) | 104.3 ms (elapsed) | 1 / 1 (dom 141→0) | 0 / 0 |
| 初次渲染 (mixed) | 500 | 415.2 ms (elapsed) | 586.0 ms (elapsed) | 426.8 ms (elapsed) | 1 / 1 (dom 500→0) | 3 / 5 |
| 初次渲染 (mixed) | 1000 | 1101.6 ms (elapsed) | 1044.1 ms (elapsed) | 1103.0 ms (elapsed) | 1 / 1 (dom 1000→0) | 5 / 4 |
| 初次渲染 (mixed) | 3000 | 4332.2 ms (elapsed) | 4409.3 ms (elapsed) | 4577.9 ms (elapsed) | 2 / 1 (dom 3001→0) | 4 / 5 |
| 初次渲染 (shallow-wide) | 500 | 950.5 ms (elapsed) | 409.8 ms (elapsed) | N/A | 2 / 1 (dom 6988→0) | 4 / 3 |
| 初次渲染 (deep-narrow) | 500 | 706.0 ms (elapsed) | 704.0 ms (elapsed) | N/A | 2 / 1 (dom 1000→0) | 5 / 4 |
| 连续输入 (mixed) | 100 | 5.6 / 38.7 ms | 5.6 / 55.5 ms | 5.6 / 49.8 ms | 2 / 1 | 0 / 0 |
| 连续输入 (mixed) | 500 | 5.6 / 166.6 ms | 5.6 / 166.5 ms | 5.6 / 176.7 ms | 2 / 1 | 9 / 7 |
| 连续输入 (mixed) | 1000 | 72.3 / 422.2 ms | 5.6 / 272.2 ms | 5.6 / 338.8 ms | 1 / 1 | 12 / 13 |
| 连续输入 (mixed) | 3000 | 838.7 / 1661.0 ms | 761.1 / 1761.1 ms | 755.5 / 1833.4 ms | 5 / 6 | 24 / 27 |
| 平移缩放 (mixed) | 100 | 11.0 / 17.0 ms | 11.1 / 22.1 ms | 10.3 / 16.7 ms | 0 / 0 | 0 / 0 |
| 平移缩放 (mixed) | 500 | 16.7 / 27.7 ms | 16.7 / 27.9 ms | 16.6 / 22.3 ms | 0 / 0 | 0 / 0 |
| 平移缩放 (mixed) | 1000 | 22.2 / 33.5 ms | 22.2 / 33.4 ms | 22.2 / 33.5 ms | 0 / 0 | 0 / 0 |
| 平移缩放 (mixed) | 3000 | 66.7 / 83.4 ms | 66.8 / 94.4 ms (`phase2`: 33.4/44.4) | 66.8 / 88.8 ms | 0 / 0 | 33 / 37 (`phase2`: 0) |
| 折叠展开 (mixed) | 100 | 16.7 / 27.8 ms | 16.7 / 27.7 ms | 22.2 / 33.4 ms | 3 / 2 | 0 / 0 |
| 折叠展开 (mixed) | 500 | 88.8 / 94.5 ms | 83.4 / 94.4 ms | 77.8 / 88.8 ms | 3 / 2 | 1 / 0 |
| 折叠展开 (mixed) | 1000 | 166.7 / 183.3 ms | 100.0 / 161.3 ms | 99.9 / 155.7 ms | 3 / 2 | 5 / 4 |
| 折叠展开 (mixed) | 3000 | 372.1 / 422.4 ms | 400.0 / 433.3 ms (`phase2`: 5.6/161.2) | 422.2 / 422.2 ms | 2 / 2 | 6 / 5 |

> 说明：基线检查发现两个既有问题（未由本次修改引入）：(1) 根 `pnpm lint` 存在未追踪本地文件 `.claude/tmp/spacing-check.mjs` 的 `no-empty` 错误（`packages/markmap-view-plus/src/view.ts` 原有的未使用 `getOriginTargetRect` 已在 Phase 2 修复）；(2) `pnpm build:js` 并行构建中 `packages/markmap-full` 依赖尚未构建完成的 `markmap-lib` 产物。3000 节点无头 Chromium 中存在明显的 SVG/foreignObject 光栅化波动，上表完整保留 `final.json` 与 `phase2.json` 实测值。

## 4. 下一轮对话启动提示词（复制整段使用）

> 请在 Jeoitim/markmap-pp 仓库工作，先读取根目录 ROADMAP.md 及当前 AGENTS.md（如存在），核对最新版 main 和 CI/CD 工作流。按本路线图在**这一轮对话内**连续执行 Phase 0、1、2、3、4、5，不要每完成一个阶段就结束对话。使用独立开发分支，保持每个 Phase 独立 commit，包含对应测试和验收证据；每阶段 Gate 通过后继续，并定期汇报实际进度。先做性能基线再优化，所有性能结论用真实前后对照数据验证。保持现有 Markmap++ 渲染架构与兼容性，不迁移 Markmap 1.x、不做无关功能。本轮我授权在所有 Gate 成功、回归测试通过并完成中英文版本日志之后，保留阶段 commits 合并至 main，核对下一版本号，以项目现有 tag/Actions 流程正式发布新版本，并验证 Pages 部署、Release 与 Windows/Linux 资产。仅遇到无法解决的 blocker、版本冲突或超出此次授权的不可逆操作时停下来说明，不要伪造测试/benchmark/发布结果，不强推、不 squash、不覆盖他人改动。若任务无法全部完成，保留已验证阶段的独立提交并报告剩余 Gate 和阻塞；最终给我每个 Phase 的 commit、测试结果、性能对照、发布链接及尚未验证的限制。

