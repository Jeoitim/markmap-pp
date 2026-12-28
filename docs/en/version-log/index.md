---
title: Version Log
description: Major markmap++ features, capabilities and fixes organized by release.
outline: deep
---

# Version Log

This page records the main changes that have reached a released or stable baseline. For the current package and download links, see [Web and desktop apps](/en/app/).

## 1.3.4

Aligned Markmap 1.x Frontmatter syntax, decoupled orthogonal tri-state node styles, added top-down org-chart layout, and upgraded fold/expand and tab-switch animations while keeping the existing D3 SVG/foreignObject, editable nodes, bidirectional sync, 12 community color themes, and KaTeX/Mermaid architecture:

- **Markmap 1.x Frontmatter alignment & direct editing from Preferences**: unified `markmap:` and `options:` block parsing (`options:` takes precedence) supporting `layout` (`'tree' | 'two-sided' | 'org-chart'`, safely falling back invalid values to `'tree'`), `theme` (`'classic' | 'cards' | 'minimal'`, preserving `card -> cards`), 0-based `foldLevel` (mapped accurately to internal 1-based `initialExpandLevel`), and document-scoped `colorScheme` (`'light' | 'dark' | 'auto'` without mutating global preferences). All legacy options and magic comments (`<!-- markmap: fold -->` / `<!-- markmap: foldAll -->`) stay 100% compatible. Frontmatter-declared options remain interactive in Preferences with a “Document” badge and write edits directly back to the editor YAML.
- **Orthogonal tri-state node styles & polished cards**: upgraded the legacy boolean toggle to **Cards / Classic / Minimal** (auto-migrating existing `localStorage` preferences), orthogonal to all 12 community themes. Fixed horizontal `<foreignObject>` padding symmetry (`0 px` diff), removed inner double-frame hover/selected borders, refined Root / L1 / L2 / Leaf hierarchy, and added the Minimal preset (no cards, no underlines, thin soft connectors, small collapse dots) across live view and exports.
- **Top-down `org-chart` layout**: extended `d3-flextree` layout for top-down org charts with `d3.linkVertical()` connectors, bottom-center fold dots, bottom-center `+` overlays, full editing/shortcuts and fold viewport anchoring, plus SVG/PNG/JPEG/PDF export support (including row-grouped table height adjustment) and offline interactive HTML collapse/zoom/fit.
- **Smooth fold/expand & GPU-composited tab-switch animations**: eliminated spurious `ResizeObserver` expand interruptions, switched to parent-anchored collapse/expand motion with bounded soft blur-fade dissolves, and replaced heavy tab-switch tree cloning/dash animations with synchronous layout, instant `fit`, and a single GPU-composited WAAPI reveal.

## 1.3.3

Completed a rendering quality, interaction continuity, two-sided layout and bitmap-export safety update while preserving the existing D3 SVG/foreignObject, KaTeX, Mermaid, theme and bidirectional sync architecture:

- **Safe large PNG/JPEG bitmap exports**: extracted unified sizing and rasterization helpers (`bitmap-export.ts`) that validate dimensions before canvas allocation (default caps: `16,384 px` max edge, `16,777,216` max pixels) across both mind-map and standalone Mermaid bitmap paths without double-scaling. Oversized exports automatically downscale proportionally and show the effective scale and pixel dimensions; failures surface clear localized errors without creating empty files. SVG, PDF, HTML and Markdown remain unrestricted.
- **Render scheduling & performance**: batched all `foreignObject` DOM reads into a single read-only pass, added a content-and-style `MeasureCache` independent of shifting node IDs, and introduced a single rAF `CoalescedScheduler` that filters no-op `ResizeObserver` events and defers relayout while editing. Pan and zoom trigger zero layouts (`relayoutCalls = 0`) and only update transforms and active overlays; graphs with `>= 600` visible nodes bypass per-node transitions for responsiveness.
- **Anchored fold/expand transitions**: explicit fold/expand captures the clicked node's live visual coordinates and compensates viewport translation in lockstep with node animations (verified in Chromium: `0 px` steady-state drift, `0.017–0.071 px` max mid-transition drift, `0 px` under `prefers-reduced-motion`). User drag/wheel immediately interrupts anchoring, and mid-animation exports flush to settled geometry.
- **Balanced two-sided mind map layout**: added `layout: 'tree' | 'two-sided'` (default `'tree'`, with Frontmatter `options.layout` override precedence). Top-level branches split by full-subtree leaf count (ignoring fold state; ties favor the right side), mirroring left-side coordinates, links, fold circles and `+` overlays without flipping text. Folding never swaps branch sides, and exported offline interactive HTML preserves full two-sided collapse, zoom and fit behavior.

## 1.3.2

Aligned pure-editor bottom bars, added independent per-region typography settings, completed localization across the Git repository wizard and UI, and fixed sidebar split-handle layering:

- Aligned pure-editor bottom bars & independent 4-area typography settings: introduced a shared `--status-bar-size` (`32px`) so the left repository status bar aligns pixel-for-pixel with the right editor status bar. Upgraded Editor preferences to “Area typography”, allowing independent font family, size (`11px`–`24px`) and weight (`300`–`700`) controls for Source editor, Visual mode, Repository tree and Agent panel with backward-compatible migration and one-click reset.
- Completed localization across the Git repository wizard and UI: added missing English translations and dynamic regex rules for the connection wizard, GitHub / Gitee / AtomGit / Local Git provider banners and errors, note links panel, unsaved dialogs, Agent panel and confirmation prompts. Unified `translate()` with dynamic translation rules and excluded `.ProseMirror` content from DOM localization so visual editor prose is never mutated.
- Fixed sidebar resize and collapse button layering: raised `.split-handle` stacking priority so the resize handle and sidebar collapse button stay visible and clickable above Agent settings/history drawers while remaining beneath modals and topbar menus.

## 1.3.1

Added desktop Pure Editor mode, refined glass UI dialogs and updated the documentation site with 16:9 screenshots:

- Added desktop Pure Editor mode with an Obsidian-style max reading width, keeping Repository and Agent tabs on the left while letting you switch between mind-map and pure-editor modes via a floating top-right button. Reorganized Export into Document, Image and Save to Repository tabs, supporting themed HTML and A4 PDF document export matching the active community theme.
- Refined Agent UI: upgraded the model selector to the frosted-glass `GlassCombobox` with live filtering, and moved Edit-mode Diff review from a narrow side drawer to a spacious centered frosted-glass modal.
- Polished workspace layout: moved the Repository Wizard cancel action into the header as “Back” to avoid overlapping platform cards, aligned the left pane header height pixel-for-pixel with the document tabs bar with a slimmer default sidebar (preserving distinct bar backgrounds so active document tabs stand out), and renamed the split collapse toggle to “Collapse sidebar / Expand sidebar”.
- Updated the documentation site with multi-provider Git sync guides, OAuth / Auth Worker deployment docs, and regenerated true 16:9 widescreen workspace screenshots plus custom light/dark enhanced Demo Markmap renders.

## 1.3.0

A major update across multi-provider Git sync, the Agent workflow and the unified frosted-glass UI:

- Added multi-provider Git hosting with a unified connection wizard supporting GitHub App and Device Flow, Gitee OAuth, read-only AtomGit on the web and local Git on desktop. Added dedicated monochrome provider icons, centered large-emblem platform cards, a subtle expandable PAT fallback entry, and local cache/draft preservation when switching auth methods.
- Added a zero-port-conflict desktop OAuth relay (HTTPS relay to `markmap-pp://oauth/callback`) supporting the single-instance lock, Windows/Linux `second-instance` and macOS `open-url`, while keeping GitHub Device Flow available without a backend. Added an optional stateless Cloudflare Auth Worker.
- Upgraded the note Agent to Pi providers and streaming responses, improved local workspace paths, document counts and actions, and added a custom “Thinking intensity” level card under Advanced Settings.
- Added HTML layout and source syntax highlighting support to the visual Markdown editor, and continued refining Mermaid previews and visual code-block editing.
- Unified frosted-glass surfaces and smooth micro-interactions across the app: fixed modal heights for Preferences, Repository and Export dialogs, merged browser-style tabs into the preview canvas plane, refined the 1px split divider with a floating collapse capsule, introduced clearer Markdown document and Mermaid flowchart icons, and switched the Fit and Preview Settings controls to vertically stacked circular floating buttons shared with exported HTML.
- Introduced a shared frosted-glass `GlassSelect` component replacing every native `<select>` across Preferences, Agent settings, repository branch selection and the text-color palette toolbars, with viewport-aware flip positioning, active-item auto-scroll, keyboard navigation and scoped `Escape` dismissal.

## 1.2.4

Markdown editing, document modes and the multi-tab workflow received another round of refinement:

- Added `.mmd` and `.mermaid` to the desktop file picker and repository tree, alongside `.md` and `.markdown` as recognized Markdown / Mermaid documents.
- Renamed “WYSIWYG (instant rendering)” to “Markdown display mode” and removed the experimental badge. Visual editing is now the default while source mode remains available at any time.
- Fixed italic, strikethrough, underline and math toggles in the selected-text bubble. Italic now renders live in both the editor and Markmap, and math can be toggled off with a second click.
- Fixed repeated text-color actions producing nested `span` elements and malformed HTML. Reapplying the same color no longer adds wrappers, and existing nested color markup is normalized when parsed again.
- Improved Markdown / Mermaid switching by restoring the previous Markdown editor mode and rebuilding diagnostics in sync, preventing stale syntax errors. Dark-theme Markmap text also keeps its correct light color after switching back to Markdown.
- Added drag-to-reorder tabs with a responsive lift and smooth displacement animation. Overflowing tabs keep readable widths and can be navigated with explicit back and forward scroll buttons instead of overlapping.
- Added a download path for the community macOS Apple Silicon (arm64) build. Mac users can get the DMG from the [Releases maintained by @KwoMingde](https://github.com/KwoMingde/markmap-pp/releases); many thanks to @KwoMingde for adapting, packaging and publishing it.

## 1.2.3

The themed Mermaid and Markmap experience, motion system and exports reached a stable release:

- Added enhanced Mermaid styling tied to the active community theme, together with improved vertical timeline layout, width controls, editing feedback and code-block previews.
- Added the default-on Markmap card treatment, deriving node fills, borders and branch colors from the current community theme while keeping the classic display available through the enhancement toggle.
- Reworked mind-map update motion so text edits reuse their existing nodes and resize cards smoothly; adding, removing, expanding and collapsing no longer gathers nodes at their parent position.
- Replaced tab-switch morphing with an outgoing scene fade, depth-aware link drawing and staggered node placement, while coalescing layout measurements during the reveal to prevent stacked cards, flashes and leftover paths.
- Fixed infinite horizontal growth, classic-theme style leakage and malformed production selectors introduced by the enhanced renderer; removed the arrow glyph inside expandable-node controls.
- Fixed enhanced Markmap HTML export layout by preserving font-measured coordinates, using card-center link anchors, clearing transient animation state, and refining interactive collapse motion and the icon-only Fit control.

## 1.2.2

Editing, export and cross-device shortcut behavior received another refinement:

- Added redo, copy, cut, paste, delete and select-all commands to the Edit menu, with shared handling across source and visual editor modes.
- Preferences can be opened with `Ctrl+,`; the new shortcut manager supports custom bindings, reset and disabling, and marks conflicts with an exclamation indicator. On the web, “Open file…” uses `Ctrl+O`, separate from the ordered-list shortcut.
- Completed inline and block KaTeX rendering in the visual Markdown editor. Block conversion now covers heading levels, math, code, quotes, ordered lists, unordered lists and task lists, while tables keep their row and column actions.
- The selected-text bubble and mobile bottom bar now support links, bold, italic, underline, inline code, text color and highlights. Color presets include Classic, Macaron and Morandi, with editable values and palette restore.
- Export themes can follow the current theme or use an independent preset. Solarized Light and Everforest Light now have separate export palettes, with body, link, code-block and task-box colors following the theme semantics.
- Removed the visual editor’s unsupported “Convert to HTML block” entry so HTML is no longer represented as a code-like pseudo-block.

## 1.2.1

Agent, cross-device editing and desktop window behavior received another refinement:

- Added selectable Anthropic Messages, OpenAI Chat Completions, OpenAI Responses API and Gemini Native `generateContent` upstream formats, with a default chosen from the provider, Base URL, model and search setting.
- Added native search integrations for OpenAI, Anthropic, Gemini, MiMo, Azure OpenAI, DeepSeek, Groq and Moonshot / Kimi; Agent parses available citations, URLs, grounding sources and search operations.
- Added MiMo `force_search`; the [Agent guide](/en/agent/) documents protocol selection, model detection, source availability and provider plugin or permission requirements.
- Refined the Notion-style block actions, heading conversion, formatting bubble and mobile toolbar in the visual Markdown editor while preserving native copy, paste and other system context-menu actions.
- Fixed theme colors flowing through body text, hyperlinks, code-block backgrounds and Markmap previews; code text without an explicit color now inherits the theme text color.
- Added “Use system title-bar material” under Preferences > Global in Electron, enabled by default. Windows uses Mica and macOS uses a translucent blurred title bar; users can turn it off to return to the regular window background.

## 1.2.0

The theme system and accessibility work became part of the stable release:

- Added community color themes including Catppuccin, Everforest, Gruvbox, Tokyo Night, Nord and Dracula, while keeping their original names and color semantics.
- Centralized editor, preview, appearance, spelling, global and shortcut preferences; mobile uses expandable categories and desktop uses a sidebar layout.
- Theme presets can control the UI, editor and preview together. Syntax highlighting and canvas background can be enabled as independent overrides.
- Dark / light mode can follow the system or switch the default theme manually; the export surface keeps its own color logic.
- Markmap branch lines adapt their lightness to the background for better contrast; document metadata such as `options.color` always has the highest priority.
- Agent controls, selected states and workspace controls now use the active theme accents.

## 1.1.0

Editing and cross-device behavior received a major refresh:

- Added Mermaid document mode, code-block previews and Mermaid source export.
- Added the experimental WYSIWYG visual editor and remembered the last source / visual mode in the browser.
- Preserved the native mobile text-selection toolbar for select all, dictionary lookup and other system actions; repository files can open directly in the editor on mobile.
- Reworked mobile editing controls and heading bubbles while keeping the desktop heading controls as a floating action on the right.
- Expanded GitHub file navigation, spell checking and preferences, together with desktop window and local-file workspace support.
- Added static vector PDF export and improved export consistency for fonts, tables, formulas and Mermaid previews.

## 1.0.x

- Established the Markdown-to-editable-SVG mind-map workflow.
- Added node editing, canvas zoom, links, tables, formulas, code blocks and multi-format export.
- Established the shared local workspace and GitHub sync foundation for web, Electron and mobile use.

## How to read the docs

The Version Log records what changed. Use the [feature guide](/en/modules/) for workflows and the [development guide](/en/web-development/) for builds and deployment.
