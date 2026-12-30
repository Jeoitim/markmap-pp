---
layout: home

hero:
  name: 'markmap++'
  text: 'Markdown knowledge and mind-map workspace'
  tagline: Live editing, enhanced card-style mind maps, AI note Q&A and reviewable repository edits across GitHub, Gitee, AtomGit and local Git
  image:
    light: /hero-light-en.png
    dark: /hero-dark-en.png
    alt: markmap++ editor and enhanced mind-map workspace
  actions:
    - theme: brand
      text: Open markmap++
      link: https://jeoitim.github.io/markmap-pp/
    - theme: alt
      text: App overview and downloads
      link: /en/app/
    - theme: alt
      text: Quick start
      link: /en/installation/
    - theme: alt
      text: Multi-provider Git sync
      link: /en/example/
    - theme: alt
      text: Agent guide
      link: /en/agent/
    - theme: alt
      text: Export
      link: /en/export/

features:
  - icon:
      src: https://api.iconify.design/simple-icons/markdown.svg?color=%237056e8
      alt: Markdown document
    title: Markdown is the source of truth
    details: Edit Markdown on the left and watch a zoomable, collapsible, directly editable card-style SVG mind map update on the right.
  - icon:
      src: https://api.iconify.design/lucide/git-branch.svg?color=%237056e8
      alt: Mind-map workspace
    title: Visual editing and browser workspace
    details: Visual and source editing modes with Mermaid previews, KaTeX math, diagnostics, drag-to-reorder tabs and spell checking.
  - icon:
      src: https://api.iconify.design/lucide/palette.svg?color=%237056e8
      alt: Community themes
    title: Community themes and frosted-glass UI
    details: Unified frosted-glass surfaces and smooth micro-interactions; Catppuccin, Everforest, Gruvbox and Tokyo Night support independent syntax and canvas overrides.
  - icon:
      src: https://api.iconify.design/lucide/cloud.svg?color=%237056e8
      alt: Multi-provider Git sync
    title: Multi-provider Git sync
    details: A unified 5-step connection wizard for GitHub, Gitee, AtomGit and desktop local Git, with OAuth / Device Flow and manual PAT fallback.
  - icon:
      src: https://api.iconify.design/lucide/sparkles.svg?color=%237056e8
      alt: Agent
    title: Agent knowledge partner
    details: Powered by Pi providers and streaming responses with custom thinking levels; review Edit-mode changes in a centered frosted-glass Diff modal.
  - icon:
      src: https://api.iconify.design/lucide/download.svg?color=%237056e8
      alt: Export
    title: High-resolution exports
    details: Export Markdown, Mermaid, SVG, static vector PDF, PNG, JPEG and interactive HTML matching the preview controls; bitmaps support 1–4× scale.
  - icon:
      src: https://api.iconify.design/lucide/monitor-smartphone.svg?color=%237056e8
      alt: Desktop and mobile
    title: Desktop and mobile
    details: Desktop adds zero-port-conflict markmap-pp:// OAuth callbacks and OS secure storage; mobile preserves native selection tools.
  - icon:
      src: https://api.iconify.design/lucide/folder-lock.svg?color=%237056e8
      alt: Local-first
    title: Local-first with zero-backend fallback
    details: Drafts, caches, Agent settings and history stay on your device. Works completely without an Auth Worker via PAT, Device Flow or local Git.
---

## Start here

markmap++ runs entirely in the browser. Open the app and edit the welcome guide to try live preview. The guide is restored on the next fresh start, so export important content as Markdown or connect GitHub, Gitee, AtomGit or a local Git repository for persistent storage.

<section class="home-app-spotlight" aria-labelledby="home-app-title">
  <div class="home-app-copy">
    <div class="home-app-brand">
      <img src="../brand/markmap-plus-plus-icon.svg" alt="markmap++ app icon" />
      <div>
        <span class="home-app-kicker">Web + Desktop</span>
        <h2 id="home-app-title">Turn notes into a workspace you can keep using</h2>
      </div>
    </div>
    <p>Use the Web app anywhere, or download the desktop app for direct local Markdown and Git workspace access. Both share the enhanced card-style mind map, frosted-glass UI, Agent and multi-provider Git sync.</p>
    <div class="home-app-actions">
      <a class="home-app-primary" href="./app/">App overview and downloads</a>
      <a class="home-app-secondary" href="https://jeoitim.github.io/markmap-pp/">Open the Web app</a>
    </div>
  </div>
  <div class="home-map-art">
    <img class="home-map-art-light" src="/demo-light-en.png" alt="Light markmap++ enhanced card-style mind-map showcase" />
    <img class="home-map-art-dark" src="/demo-dark-en.png" alt="Dark markmap++ enhanced card-style mind-map showcase" />
  </div>
</section>

<section class="home-workflow" aria-labelledby="home-workflow-title">
  <div class="home-section-heading">
    <span class="home-section-kicker">One source, more momentum</span>
    <h2 id="home-workflow-title">One Markdown file, three ways to keep moving</h2>
    <p>From first notes to organized knowledge and cross-device sync, your work stays in a source file you can review and take with you.</p>
  </div>
  <div class="home-workflow-grid">
    <article class="home-workflow-card">
      <span class="home-workflow-number">01</span>
      <h3>Write it down, see the shape</h3>
      <p>Edit Markdown in visual or source mode on the left and watch a theme-matched enhanced card mind map update live on the right.</p>
      <span class="home-workflow-tag">Markdown → Enhanced Mind Map</span>
    </article>
    <article class="home-workflow-card">
      <span class="home-workflow-number">02</span>
      <h3>Let Agent help you refine it</h3>
      <p>Ask with your notes and context using streaming responses, then review proposed changes in a centered Diff modal before applying.</p>
      <span class="home-workflow-tag">Ask → Review → Apply</span>
    </article>
    <article class="home-workflow-card">
      <span class="home-workflow-number">03</span>
      <h3>Take your repository with you</h3>
      <p>Connect GitHub, Gitee, AtomGit or desktop local Git and continue across the Web app, desktop app and mobile devices.</p>
      <span class="home-workflow-tag">Multi-provider Git sync</span>
    </article>
  </div>
</section>
