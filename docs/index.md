---
layout: home

hero:
  name: 'markmap++'
  text: 'Markdown 知识与思维导图工作台'
  tagline: 实时编辑、卡片式增强思维导图、AI 知识问答与可审核的仓库修改，支持 GitHub、Gitee、AtomGit 与本地 Git 多端同步
  image:
    light: /hero-light.png
    dark: /hero-dark.png
    alt: markmap++ 编辑器与增强样式思维导图工作区
  actions:
    - theme: brand
      text: 打开 markmap++
      link: https://jeoitim.github.io/markmap-pp/
    - theme: alt
      text: App 介绍与下载
      link: /app/
    - theme: alt
      text: 快速开始
      link: /installation/
    - theme: alt
      text: 多平台 Git 同步
      link: /example/
    - theme: alt
      text: Agent 指南
      link: /agent/
    - theme: alt
      text: 导出
      link: /export/

features:
  - icon:
      src: https://api.iconify.design/simple-icons/markdown.svg?color=%237056e8
      alt: Markdown 文档
    title: Markdown 是唯一源文件
    details: 左侧编辑 Markdown，右侧实时生成可缩放、可折叠、可直接编辑节点的卡片式增强 SVG 思维导图。
  - icon:
      src: https://api.iconify.design/lucide/git-branch.svg?color=%237056e8
      alt: 思维导图工作区
    title: 视觉编辑与浏览器工作区
    details: 默认提供视觉编辑与源码双模式，支持 Mermaid 图表、KaTeX 公式、语法诊断、多标签拖动排序与拼写检查。
  - icon:
      src: https://api.iconify.design/lucide/palette.svg?color=%237056e8
      alt: 社区主题
    title: 社区主题与毛玻璃界面
    details: 统一毛玻璃材质与流畅微动效；Catppuccin、Everforest、Gruvbox、Tokyo Night 等主题支持独立语法高亮与画布背景覆盖。
  - icon:
      src: https://api.iconify.design/lucide/cloud.svg?color=%237056e8
      alt: 多平台 Git 同步
    title: 多平台 Git 同步
    details: 统一 5 步连接向导支持 GitHub、Gitee、AtomGit 与桌面端本地 Git；提供 OAuth / Device Flow 与手动 PAT 保底方案。
  - icon:
      src: https://api.iconify.design/lucide/sparkles.svg?color=%237056e8
      alt: Agent
    title: Agent 知识伙伴
    details: 基于 Pi 服务商与流式响应，支持自定义思考强度档位；Edit 模式通过居中毛玻璃 Diff 弹窗审核修改并确认提交。
  - icon:
      src: https://api.iconify.design/lucide/download.svg?color=%237056e8
      alt: 导出
    title: 多格式高清导出
    details: 导出 Markdown、Mermaid、SVG、静态矢量 PDF、PNG、JPEG 和与预览风格统一的交互式 HTML；位图支持 1–4 倍倍率。
  - icon:
      src: https://api.iconify.design/lucide/monitor-smartphone.svg?color=%237056e8
      alt: 桌面与移动设备
    title: 桌面与移动设备
    details: 桌面端支持 markmap-pp:// 零端口冲突 OAuth 回跳与系统安全存储；移动端保留系统选中栏并支持流畅切换编辑与预览。
  - icon:
      src: https://api.iconify.design/lucide/folder-lock.svg?color=%237056e8
      alt: 本地优先
    title: 本地优先与零后端可用
    details: 草稿、缓存、Agent 配置与历史均保存在本机；无 Auth Worker 也可通过 PAT、设备授权或本地 Git 完整使用。
---

## 从这里开始

markmap++ 完全运行在浏览器中。第一次使用可以直接打开应用并修改欢迎示例；示例会在下次打开时恢复，因此需要保留的内容应导出为 Markdown，或者连接 GitHub、Gitee、AtomGit 或本地 Git 仓库进行持久保存。

<section class="home-app-spotlight" aria-labelledby="home-app-title">
  <div class="home-app-copy">
    <div class="home-app-brand">
      <img src="./brand/markmap-plus-plus-icon.svg" alt="markmap++ 应用图标" />
      <div>
        <span class="home-app-kicker">Web + Desktop</span>
        <h2 id="home-app-title">把笔记变成可以继续工作的导图</h2>
      </div>
    </div>
    <p>浏览器版适合随时打开，桌面 App 适合直接读写本地 Markdown 和任意 Git 工作区。两者共享增强样式导图、毛玻璃界面、Agent 与多平台 Git 同步能力。</p>
    <div class="home-app-actions">
      <a class="home-app-primary" href="./app/">了解 App 与下载方式</a>
      <a class="home-app-secondary" href="https://jeoitim.github.io/markmap-pp/">立即打开 Web 版</a>
    </div>
  </div>
  <div class="home-map-art">
    <img class="home-map-art-light" src="/demo-light.png" alt="markmap++ 浅色增强样式思维导图示例" />
    <img class="home-map-art-dark" src="/demo-dark.png" alt="markmap++ 深色增强样式思维导图示例" />
  </div>
</section>

<section class="home-workflow" aria-labelledby="home-workflow-title">
  <div class="home-section-heading">
    <span class="home-section-kicker">One source, more momentum</span>
    <h2 id="home-workflow-title">一份 Markdown，三种继续工作的方式</h2>
    <p>从记录到整理，再到跨设备同步，markmap++ 让内容始终留在你能审阅和带走的源文件里。</p>
  </div>
  <div class="home-workflow-grid">
    <article class="home-workflow-card">
      <span class="home-workflow-number">01</span>
      <h3>写下来，马上看见结构</h3>
      <p>左侧使用视觉或源码模式编写 Markdown，右侧实时展开与主题联动的卡片式思维导图。</p>
      <span class="home-workflow-tag">Markdown → Enhanced Mind Map</span>
    </article>
    <article class="home-workflow-card">
      <span class="home-workflow-number">02</span>
      <h3>让 Agent 帮你继续整理</h3>
      <p>结合当前笔记和上下文流式提问，在 Edit 模式通过居中 Diff 弹窗逐项审核并安全应用修改。</p>
      <span class="home-workflow-tag">Ask → Review → Apply</span>
    </article>
    <article class="home-workflow-card">
      <span class="home-workflow-number">03</span>
      <h3>带着自己的仓库走</h3>
      <p>连接 GitHub、Gitee、AtomGit 或桌面端本地 Git，在浏览器、桌面 App 和移动设备之间随时继续。</p>
      <span class="home-workflow-tag">Multi-provider Git sync</span>
    </article>
  </div>
</section>
