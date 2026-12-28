import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent as ReactWheelEvent } from 'react'
import { createPortal } from 'react-dom'
import DOMPurify from 'dompurify'
import katex from 'katex'
import { Transformer } from 'markmap-plus'
import { defaultOptions, deriveOptions, Markmap, toMarkdown } from 'markmap-view-plus'
import type { IMarkmapLayout, IMarkmapNodeStyle, IMarkmapOptions } from 'markmap-view-plus'
import {
  buildDocumentRenderConfig,
  cssDeclaration,
  MARKMAP_PREVIEW_ID,
  migrateMarkmapNodeStyle,
  patchMarkdownFrontmatterOption,
  patchMarkdownFrontmatterStyleBackground,
  type FrontmatterEditableKey,
} from './markmap-frontmatter'
import type { IPureNode } from 'markmap-common'
import type { Diagnostic } from '@codemirror/lint'
import katexStyles from 'katex/dist/katex.min.css?inline'
import 'katex/dist/katex.min.css'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource-variable/noto-sans-sc/wght.css'
import '@fontsource-variable/noto-serif-sc/wght.css'
import 'lxgw-wenkai-webfont/lxgwwenkai-regular.css'
import MarkdownEditor, { type EditorCommand, type MarkdownEditorHandle, type MarkdownEditorSelection } from './markdown-editor'
import { markdownThemePalette, type MarkdownThemeKey } from './markdown-theme'
import VisualMarkdownEditor, { type VisualBlockShortcutId, type VisualMarkdownEditorHandle, type VisualMarkdownSelection } from './visual-markdown-editor'
import type { AgentCommitResult, AgentCommitSelection, AgentMutationResult } from './agent-panel'
import { downloadMermaidSvg, mermaidRenderId, mermaidViewBoxSize, renderMermaidImage, renderMermaidSvg, type MermaidDiagram, type MermaidRenderOptions, type MermaidTheme } from './mermaid-renderer'
import { DEFAULT_MERMAID_TIMELINE_WIDTH } from './mermaid-enhanced-theme'
import { createNodeStyleOptions, postprocessNodeStyleSvg } from './markmap-enhanced-theme'
import { inspectMermaid } from './mermaid-lint'
import type { AgentSourceFile } from './agent-client'
import { normalizeWorkspaceLocator, workspaceKeyFor, type AgentWorkspaceRef, type AgentWorkspaceSelectionResult } from './agent-history'
import guideEnglish from '../content/markmap++ guide.md?raw'
import guideChinese from '../content/markmap++ 操作指南.md?raw'
import { useI18n } from '../i18n-hook'
import { GlassSelect } from './glass-select'
import { renderDocumentHtml } from './document-export'
import { renderSvgToBitmapBlob } from './bitmap-export'
import type { Locale } from '../i18n'
import { desktopApi, saveBlob, type DesktopAppInfo, type DesktopLocalGitCommit, type DesktopLocalGitFile, type DesktopLocalGitGraph, type DesktopLocalGitRepository, type DesktopLocalGitState } from './desktop-api'
import { createStaticPdfHtml, openPdfPrintWindow, printStaticPdf } from './pdf-export'
import { inspectMarkdown } from './markdown-lint'
import { MobileSelectionActionBar, NoteLinksPanel, RepositoryLinkPicker, SelectionActionMenu, type BacklinkEntry, type LinkTarget, type OutgoingLinkEntry } from './note-link-ui'
import { externalDocumentUrl, indexRepositoryNote, repositoryLinkHref, repositoryMarkdownLink, resolveHeading, resolveRepositoryLink, rewriteRepositoryLinks } from './repository-links'
import RepositoryCreateDialog, { type RepositoryEntryKind } from './repository-create-dialog'
import RepositoryWizard, { type PendingWizardAuth } from './repository-wizard'
import {
  clearPendingOAuthSession,
  exchangeOAuthCode,
  getGitProvider,
  getProviderCapabilities,
  githubAppInstallUrl,
  isAuthFailure,
  loadPendingOAuthSession,
  loadPublicOAuthConfig,
  makeCredentialKey,
  onTokenRotated,
  parseOAuthCallbackParams,
  ProviderIcon,
  saveTokenBundle,
  sharesSameRepositoryCache,
  validateOAuthCallback,
  type ParsedOAuthCallback,
  type RemoteRepositoryConfig,
  type RemoteUser,
} from './git'
import {
  downloadMarkdown,
  downloadMarkdownAtCommit,
  listCachedFiles,
  listFileCommits,
  listRemoteMarkdown,
  listRepositoryBranches,
  listRepositoryCommits,
  loadGitHubConfig,
  loadStoredGitHubConfig,
  loadStoredGitHubProfiles,
  pushCachedChanges,
  putCachedFile,
  removeCachedFile,
  repoKeyOf,
  repositoryProfileId,
  saveGitHubConfig,
  saveStoredGitHubProfiles,
  type CachedMarkdownFile,
  type GitHubBranch,
  type GitHubFileCommit,
  type GitHubRepositoryCommit,
  type GitHubRepositoryProfile,
  type GitHubConfig,
  type RemoteMarkdownFile,
} from './github-sync'

window.katex = katex as unknown as typeof window.katex
const transformer = new Transformer()
const SETTINGS_KEY = 'markmap-plus-plus:settings'
const VIRTUAL_FOLDERS_KEY = 'markmap-plus-plus:virtual-folders'
const DESKTOP_WORKSPACE_KEY = 'markmap-plus-plus:desktop-workspace'
const brandIconUrl = `${import.meta.env.BASE_URL}brand/markmap-plus-plus-icon.png`

type Pane = 'editor' | 'preview'
type PreferenceSection = 'editor' | 'preview' | 'appearance' | 'spelling' | 'global' | 'shortcuts'
type EditorHighlightTheme = 'follow' | MarkdownThemeKey
type Panel = 'preferences' | 'export' | 'github' | 'help' | 'about' | 'links' | null
const HELP_TIP_COUNT = 5
type ExportFormat = 'md' | 'svg' | 'png' | 'jpeg' | 'html' | 'pdf'
type ExportTextTheme = 'auto' | 'light' | 'dark'
type ExportThemePreset = 'follow' | 'custom' | MarkdownThemeKey
type PreviewFont = 'inter' | 'notoSans' | 'notoSerif' | 'wenkai' | 'mono'
type ThemeMode = 'system' | 'light' | 'dark'
type LightThemePreset = 'github-light' | 'solarized-light' | 'gruvbox-light' | 'catppuccin-latte' | 'everforest-light' | 'tokyonight-day'
type DarkThemePreset = 'everforest' | 'gruvbox-dark' | 'tokyonight' | 'catppuccin-mocha' | 'nord' | 'dracula'
type SpellCheckLanguage = 'auto' | 'zh-CN' | 'en-US' | 'ja-JP'
type StartupBehavior = 'restore' | 'blank'
type RepositorySort = 'name' | 'time'
type RepositorySortDirection = 'asc' | 'desc'
type TitleBarBrand = 'both' | 'icon' | 'name' | 'none'
type EditorView = 'markdown' | 'repository' | 'agent'
type DocumentMode = 'markdown' | 'mermaid'
type DocumentEditorMode = 'source' | 'visual'
type WorkspaceMode = 'mindmap' | 'editor'
type ExportTab = 'document' | 'image' | 'repository'
const EDITOR_MODE_KEY = 'markmap-plus-plus:editor-mode'

const shortcutDefinitions = [
  { id: 'newTab', label: '新建标签页', defaultBinding: 'Mod+T', webBinding: 'Mod+Alt+T' },
  { id: 'openFile', label: '打开文件…', defaultBinding: 'Mod+O', webBinding: 'Mod+O' },
  { id: 'save', label: '保存', defaultBinding: 'Mod+S' },
  { id: 'closeTab', label: '关闭标签页', defaultBinding: 'Mod+W', webBinding: 'Mod+Alt+W' },
  { id: 'undo', label: '撤回', defaultBinding: 'Mod+Z' },
  { id: 'redo', label: '重做', defaultBinding: 'Mod+Shift+Z' },
  { id: 'copy', label: '复制', defaultBinding: 'Mod+C' },
  { id: 'cut', label: '剪切', defaultBinding: 'Mod+X' },
  { id: 'paste', label: '粘贴', defaultBinding: 'Mod+V' },
  { id: 'delete', label: '删除', defaultBinding: 'Delete' },
  { id: 'selectAll', label: '全选', defaultBinding: 'Mod+A' },
  { id: 'openPreferences', label: '偏好设置', defaultBinding: 'Mod+,' },
  { id: 'toggleFullscreen', label: '全屏', defaultBinding: 'F11' },
  { id: 'heading1', label: '标题 1', defaultBinding: 'Mod+1' },
  { id: 'heading2', label: '标题 2', defaultBinding: 'Mod+2' },
  { id: 'heading3', label: '标题 3', defaultBinding: 'Mod+3' },
  { id: 'heading4', label: '标题 4', defaultBinding: 'Mod+4' },
  { id: 'heading5', label: '标题 5', defaultBinding: 'Mod+5' },
  { id: 'heading6', label: '标题 6', defaultBinding: 'Mod+6' },
  { id: 'mathBlock', label: '数学公式', defaultBinding: 'Mod+Alt+M' },
  { id: 'codeBlock', label: '代码块', defaultBinding: 'Mod+Alt+C' },
  { id: 'quoteBlock', label: '引用块', defaultBinding: 'Mod+Alt+Q' },
  { id: 'orderedList', label: '有序列表', defaultBinding: 'Mod+Alt+O' },
  { id: 'bulletList', label: '无序列表', defaultBinding: 'Mod+Alt+U' },
  { id: 'taskList', label: '任务列表', defaultBinding: 'Mod+Alt+X' },
] as const

type ShortcutId = typeof shortcutDefinitions[number]['id']
type ShortcutOverrides = Partial<Record<ShortcutId, string | null>>

const visualBlockShortcutMap: Partial<Record<ShortcutId, VisualBlockShortcutId>> = {
  heading1: 'heading1',
  heading2: 'heading2',
  heading3: 'heading3',
  heading4: 'heading4',
  heading5: 'heading5',
  heading6: 'heading6',
  mathBlock: 'mathBlock',
  codeBlock: 'codeBlock',
  quoteBlock: 'quoteBlock',
  orderedList: 'orderedList',
  bulletList: 'bulletList',
  taskList: 'taskList',
}

const shortcutModifierOrder = ['Mod', 'Alt', 'Shift'] as const
const shortcutModifierNames = new Set<string>(shortcutModifierOrder)
const shortcutModifierKeys = new Set(['Control', 'Meta', 'Alt', 'Shift', 'OS', 'Command'])

function normalizeShortcutKey(value: string) {
  if (value === ' ') return 'Space'
  const key = value.trim()
  if (!key) return null
  if (key.length === 1) return key.toUpperCase()
  if (/^f\d{1,2}$/i.test(key)) return key.toUpperCase()
  return key
}

function normalizeShortcutBinding(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const parts = value.split('+').map((part) => part.trim()).filter(Boolean)
  if (!parts.length) return null
  const rawKey = parts.pop()!
  const key = normalizeShortcutKey(rawKey)
  if (!key || shortcutModifierNames.has(key) || shortcutModifierKeys.has(rawKey)) return null
  const modifiers = parts.map((part) => part === 'Ctrl' ? 'Mod' : part)
  if (modifiers.some((part) => !shortcutModifierNames.has(part))) return null
  const uniqueModifiers = shortcutModifierOrder.filter((part) => modifiers.includes(part))
  return [...uniqueModifiers, key].join('+')
}

function shortcutBindingFromEvent(event: KeyboardEvent) {
  const key = normalizeShortcutKey(event.key)
  if (!key || shortcutModifierNames.has(key) || shortcutModifierKeys.has(event.key)) return null
  const modifiers = [
    event.ctrlKey || event.metaKey ? 'Mod' : null,
    event.altKey ? 'Alt' : null,
    event.shiftKey ? 'Shift' : null,
  ].filter((part): part is 'Mod' | 'Alt' | 'Shift' => Boolean(part))
  return [...modifiers, key].join('+')
}

function isTextEditingElement(element: Element | null) {
  return element instanceof HTMLInputElement
    || element instanceof HTMLTextAreaElement
    || element instanceof HTMLElement && (element.isContentEditable || element.classList.contains('cm-content'))
}

function isDocumentEditorElement(element: Element | null) {
  return Boolean(element?.closest('.code-editor, .ProseMirror'))
}

function normalizeShortcutOverrides(value: unknown): ShortcutOverrides {
  if (!value || typeof value !== 'object') return {}
  const stored = value as Record<string, unknown>
  const overrides: ShortcutOverrides = {}
  shortcutDefinitions.forEach(({ id }) => {
    if (!Object.prototype.hasOwnProperty.call(stored, id)) return
    if (stored[id] === null) overrides[id] = null
    else {
      const binding = normalizeShortcutBinding(stored[id])
      if (binding) overrides[id] = binding
    }
  })
  return overrides
}

interface ThemePreset {
  label: string
  background: string
}

const lightThemePresets: Record<LightThemePreset, ThemePreset> = {
  'github-light': { label: 'GitHub Light', background: '#ffffff' },
  'solarized-light': { label: 'Solarized Light', background: '#fdf6e3' },
  'gruvbox-light': { label: 'Gruvbox Light', background: '#fbf1c7' },
  'catppuccin-latte': { label: 'Catppuccin Latte', background: '#eff1f5' },
  'everforest-light': { label: 'Everforest Light', background: '#fdf6e3' },
  'tokyonight-day': { label: 'Tokyo Night Day', background: '#e1e2e7' },
}

const darkThemePresets: Record<DarkThemePreset, ThemePreset> = {
  everforest: { label: 'Everforest Dark', background: '#2d353b' },
  'gruvbox-dark': { label: 'Gruvbox Dark', background: '#282828' },
  tokyonight: { label: 'Tokyo Night', background: '#1a1b26' },
  'catppuccin-mocha': { label: 'Catppuccin Mocha', background: '#1e1e2e' },
  nord: { label: 'Nord', background: '#2e3440' },
  dracula: { label: 'Dracula', background: '#282a36' },
}

const exportBackgroundPresets = [
  ['#ffffff', 'GitHub Light', 'github-light'],
  ['#fdf6e3', 'Solarized Light', 'solarized-light'],
  ['#fdf6e3', 'Everforest Light', 'everforest-light'],
  ['#fbf1c7', 'Gruvbox Light', 'gruvbox-light'],
  ['#eff1f5', 'Catppuccin Latte', 'catppuccin-latte'],
  ['#2d353b', 'Everforest Dark', 'everforest'],
  ['#282828', 'Gruvbox Dark', 'gruvbox-dark'],
  ['#1a1b26', 'Tokyo Night', 'tokyonight'],
  ['#1e1e2e', 'Catppuccin Mocha', 'catppuccin-mocha'],
  ['#2e3440', 'Nord', 'nord'],
  ['#282a36', 'Dracula', 'dracula'],
  ['#000000', '纯黑', null],
] as const

function exportPaletteForBackground(currentThemePreset: MarkdownThemeKey, exportThemePreset: ExportThemePreset) {
  const themeKey = exportThemePreset === 'follow' || exportThemePreset === 'custom' ? currentThemePreset : exportThemePreset
  return markdownThemePalette[themeKey]
}

const legacyLightThemePresets: Record<string, LightThemePreset> = {
  violet: 'github-light',
  paper: 'solarized-light',
  ocean: 'tokyonight-day',
}

const legacyDarkThemePresets: Record<string, DarkThemePreset> = {
  midnight: 'tokyonight',
  forest: 'everforest',
}

function isLightThemePreset(value: unknown): value is LightThemePreset {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(lightThemePresets, value)
}

function isDarkThemePreset(value: unknown): value is DarkThemePreset {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(darkThemePresets, value)
}

function isMarkdownThemeKey(value: unknown): value is MarkdownThemeKey {
  return isLightThemePreset(value) || isDarkThemePreset(value)
}

function loadPreferredEditorMode(): DocumentEditorMode {
  try { return localStorage.getItem(EDITOR_MODE_KEY) === 'source' ? 'source' : 'visual' } catch { return 'visual' }
}

function savePreferredEditorMode(mode: DocumentEditorMode) {
  try { localStorage.setItem(EDITOR_MODE_KEY, mode) } catch { /* storage may be disabled */ }
}

const MERMAID_TEXT_TARGET_SELECTOR = 'text, tspan, foreignObject, .label, .nodeLabel, [contenteditable="true"]'

function isMermaidTextTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest(MERMAID_TEXT_TARGET_SELECTOR))
}

function clearNativeTextSelection() {
  window.getSelection()?.removeAllRanges()
}

function detectTouchSelectionMode() {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
}

interface DesktopWorkspaceSession {
  repositorySource: 'remote' | 'local'
  editorView: EditorView
  localRepositoryId: string | null
  localPath: string | null
  remotePath: string | null
}

function loadDesktopWorkspaceSession(): DesktopWorkspaceSession | null {
  if (!desktopApi()) return null
  try {
    const value = JSON.parse(localStorage.getItem(DESKTOP_WORKSPACE_KEY) || 'null') as Partial<DesktopWorkspaceSession> | null
    if (!value || (value.repositorySource !== 'remote' && value.repositorySource !== 'local')) return null
    return {
      repositorySource: value.repositorySource,
      editorView: value.editorView === 'repository' || value.editorView === 'agent' ? value.editorView : 'markdown',
      localRepositoryId: typeof value.localRepositoryId === 'string' ? value.localRepositoryId : null,
      localPath: typeof value.localPath === 'string' ? value.localPath : null,
      remotePath: typeof value.remotePath === 'string' ? value.remotePath : null,
    }
  } catch { return null }
}

type TextSelectionTarget = ({ source: 'editor' } & MarkdownEditorSelection) | VisualMarkdownSelection | {
  source: 'preview'
  x: number
  y: number
  text: string
  range: Range
  nodePath: string
  contentElement: HTMLElement
  anchor?: HTMLAnchorElement
}

function RepositoryContextMenuPortal({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [style, setStyle] = useState<CSSProperties>({ left: x, top: y, visibility: 'hidden' })

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const margin = 8
    const updatePosition = () => {
      const rect = menu.getBoundingClientRect()
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight
      const maxLeft = Math.max(margin, viewportWidth - rect.width - margin)
      const maxTop = Math.max(margin, viewportHeight - rect.height - margin)
      const left = Math.min(Math.max(x, margin), maxLeft)
      const top = Math.min(Math.max(y, margin), maxTop)
      setStyle((current) => current.left === left && current.top === top && current.visibility === 'visible'
        ? current
        : { left, top, visibility: 'visible' })
    }
    updatePosition()
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition)
    resizeObserver?.observe(menu)
    window.addEventListener('resize', updatePosition)
    window.visualViewport?.addEventListener('resize', updatePosition)
    window.visualViewport?.addEventListener('scroll', updatePosition)
    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', updatePosition)
      window.visualViewport?.removeEventListener('resize', updatePosition)
      window.visualViewport?.removeEventListener('scroll', updatePosition)
    }
  }, [x, y])

  if (typeof document === 'undefined') return null
  return createPortal(
    <div ref={menuRef} className="repository-context-menu" style={style} onPointerDown={(event) => event.stopPropagation()}>
      {children}
    </div>,
    document.body,
  )
}

interface PendingRepositoryNavigation {
  path: string
  fragment: string
  localRepositoryId?: string
  line?: number
}

interface AppSettings {
  editorFontSize: number
  editorFont: PreviewFont
  editorWeight: number
  visualFontSize: number
  visualFont: PreviewFont
  visualWeight: number
  repositoryFontSize: number
  repositoryFont: PreviewFont
  repositoryWeight: number
  agentFontSize: number
  agentFont: PreviewFont
  agentWeight: number
  editorHighlightTheme: EditorHighlightTheme
  workspaceMode: WorkspaceMode
  editorSpellCheck: boolean
  spellCheckLanguage: SpellCheckLanguage
  userDictionary: string[]
  previewNodeNavigation: boolean
  previewFontSize: number
  previewFont: PreviewFont
  previewWeight: number
  colorFreezeLevel: number
  showGrid: boolean
  previewMermaid: boolean
  markmapNodeStyle: IMarkmapNodeStyle
  markmapLayout: IMarkmapLayout
  mermaidEnhancedTheme: boolean
  mermaidVerticalTimeline: boolean
  mermaidTimelineWidth: number
  themeMode: ThemeMode
  lightThemePreset: LightThemePreset
  darkThemePreset: DarkThemePreset
  lightThemeBackgroundOverride: boolean
  darkThemeBackgroundOverride: boolean
  lightThemeBackground: string
  darkThemeBackground: string
  previewBackgroundColor: string
  exportBackgroundColor: string
  exportThemePreset: ExportThemePreset
  autoSave: boolean
  autoSaveDelay: number
  startupBehavior: StartupBehavior
  repositorySort: RepositorySort
  repositorySortDirection: RepositorySortDirection
  titleBarBrand: TitleBarBrand
  titleBarMaterial: boolean
  shortcuts: ShortcutOverrides
}

const defaultSettings: AppSettings = {
  editorFontSize: 14,
  editorFont: 'notoSans',
  editorWeight: 400,
  visualFontSize: 14,
  visualFont: 'notoSans',
  visualWeight: 400,
  repositoryFontSize: 14,
  repositoryFont: 'notoSans',
  repositoryWeight: 400,
  agentFontSize: 14,
  agentFont: 'notoSans',
  agentWeight: 400,
  editorHighlightTheme: 'follow',
  workspaceMode: 'mindmap',
  editorSpellCheck: false,
  spellCheckLanguage: 'auto',
  userDictionary: [],
  previewNodeNavigation: false,
  previewFontSize: 16,
  previewFont: 'notoSans',
  previewWeight: 400,
  colorFreezeLevel: 2,
  showGrid: true,
  previewMermaid: false,
  markmapNodeStyle: 'cards',
  markmapLayout: 'tree',
  mermaidEnhancedTheme: true,
  mermaidVerticalTimeline: true,
  mermaidTimelineWidth: DEFAULT_MERMAID_TIMELINE_WIDTH,
  themeMode: 'system',
  lightThemePreset: 'catppuccin-latte',
  darkThemePreset: 'catppuccin-mocha',
  lightThemeBackgroundOverride: false,
  darkThemeBackgroundOverride: false,
  lightThemeBackground: lightThemePresets['catppuccin-latte'].background,
  darkThemeBackground: darkThemePresets['catppuccin-mocha'].background,
  previewBackgroundColor: lightThemePresets['catppuccin-latte'].background,
  exportBackgroundColor: '#ffffff',
  exportThemePreset: 'follow',
  autoSave: true,
  autoSaveDelay: 350,
  startupBehavior: 'restore',
  repositorySort: 'name',
  repositorySortDirection: 'asc',
  titleBarBrand: 'both',
  titleBarMaterial: true,
  shortcuts: {},
}

const AUTO_SAVE_DELAY_MIN = 100
const AUTO_SAVE_DELAY_MAX = 3000
const AUTO_SAVE_DELAY_STEP = 50
const MERMAID_TIMELINE_WIDTH_MIN = 320
const MERMAID_TIMELINE_WIDTH_MAX = 960
const MERMAID_TIMELINE_WIDTH_STEP = 20

function normalizeAutoSaveDelay(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return defaultSettings.autoSaveDelay
  const stepped = Math.round(value / AUTO_SAVE_DELAY_STEP) * AUTO_SAVE_DELAY_STEP
  return Math.min(AUTO_SAVE_DELAY_MAX, Math.max(AUTO_SAVE_DELAY_MIN, stepped))
}

function normalizeMermaidTimelineWidth(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return defaultSettings.mermaidTimelineWidth
  const stepped = Math.round(value / MERMAID_TIMELINE_WIDTH_STEP) * MERMAID_TIMELINE_WIDTH_STEP
  return Math.min(MERMAID_TIMELINE_WIDTH_MAX, Math.max(MERMAID_TIMELINE_WIDTH_MIN, stepped))
}

function normalizeUserDictionary(value: unknown): string[] | null {
  const words = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && 'words' in value
      ? (value as { words?: unknown }).words
      : null
  if (!Array.isArray(words)) return null
  return Array.from(new Set(words.filter((word): word is string => typeof word === 'string').map((word) => word.trim()).filter(Boolean))).slice(0, 500)
}

const previewFonts: Record<PreviewFont, { label: string; family: string }> = {
  notoSans: { label: '思源黑体（Noto Sans SC Variable）', family: '"Noto Sans SC Variable", sans-serif' },
  notoSerif: { label: '思源宋体（Noto Serif SC Variable）', family: '"Noto Serif SC Variable", serif' },
  wenkai: { label: '霞鹜文楷（LXGW WenKai）', family: '"LXGW WenKai", cursive' },
  inter: { label: 'Inter Variable', family: '"Inter Variable", sans-serif' },
  mono: { label: 'JetBrains Mono Variable', family: '"JetBrains Mono Variable", monospace' },
}

function nextAnimationFrame() {
  return new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
}

async function waitForFontReady(font: string) {
  if (typeof document === 'undefined' || !document.fonts) return
  try {
    await document.fonts.load(font)
  } catch {
    // Invalid user-provided font shorthand should not prevent the map from rendering.
  }
  await document.fonts.ready
}

async function renderStableMarkmap(markmap: Markmap) {
  const duration = markmap.options.duration
  markmap.interruptTransitions?.()
  markmap.setOptions({ duration: 0 })
  try {
    await markmap.setData()
    // Markmap applies node positions through d3 transitions. Flush the zero-duration
    // transition before cloning the SVG for an export.
    await nextAnimationFrame()
    await nextAnimationFrame()
  } finally {
    markmap.setOptions({ duration })
  }
}

function getForeignContentElement(foreignObject: SVGForeignObjectElement) {
  const content = foreignObject.firstElementChild?.firstElementChild
  return content instanceof HTMLElement ? content : null
}

function inlineComputedStyles(source: Element, target: Element) {
  const computed = getComputedStyle(source)
  const declarations: string[] = []
  for (let index = 0; index < computed.length; index += 1) {
    const property = computed.item(index)
    const isThemeColor = property === 'color' || property === '-webkit-text-fill-color' || property === 'text-decoration-color' || (property.endsWith('color') && !property.startsWith('background')) || property === 'fill' || property === 'stroke'
    if (isThemeColor) continue
    const value = computed.getPropertyValue(property)
    if (value) declarations.push(`${property}:${value}`)
  }
  target.setAttribute('style', declarations.join(';'))
  const sourceChildren = Array.from(source.children)
  const targetChildren = Array.from(target.children)
  sourceChildren.forEach((child, index) => {
    const targetChild = targetChildren[index]
    if (targetChild && child.tagName.toLowerCase() === targetChild.tagName.toLowerCase()) inlineComputedStyles(child, targetChild)
  })
}

function readBlobAsDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('无法读取图片资源'))
    reader.readAsDataURL(blob)
  })
}

function removeExternalFontFaces(css: string) {
  return css.replace(/@font-face\s*\{[^{}]*\}/g, '')
}

async function resolveExportImageSource(source: string) {
  if (!source || source.startsWith('data:')) return source
  try {
    const response = await fetch(new URL(source, window.location.href), { mode: 'cors' })
    if (!response.ok) return source
    return await readBlobAsDataUrl(await response.blob())
  } catch {
    return source
  }
}

function resolveFontFamily(value: string | undefined, fallback: string) {
  if (!value) return fallback
  return value in previewFonts ? previewFonts[value as PreviewFont].family : value
}

interface RepositoryRow {
  type: 'folder' | 'file'
  path: string
  name: string
  depth: number
  remote?: RemoteMarkdownFile
  cached?: CachedMarkdownFile
  local?: DesktopLocalGitFile
}

function repositoryRowTimestamp(row: RepositoryRow) {
  return row.local?.updatedAt || row.cached?.updatedAt || 0
}

function sortRepositoryRows(rows: RepositoryRow[], collapsedFolders: Set<string>, sortMode: RepositorySort, sortDirection: RepositorySortDirection) {
  const timestamps = new Map(rows.map((row) => [row.path, repositoryRowTimestamp(row)]))
  rows.filter((row) => row.type === 'file').forEach((row) => {
    let folder = parentPath(row.path)
    while (folder) {
      timestamps.set(folder, Math.max(timestamps.get(folder) || 0, timestamps.get(row.path) || 0))
      folder = parentPath(folder)
    }
  })
  const children = new Map<string, RepositoryRow[]>()
  rows.forEach((row) => {
    const parent = parentPath(row.path)
    const current = children.get(parent) || []
    current.push(row)
    children.set(parent, current)
  })
  const compare = (left: RepositoryRow, right: RepositoryRow) => {
    let result = 0
    if (sortMode === 'time') result = (timestamps.get(left.path) || 0) - (timestamps.get(right.path) || 0)
    if (result === 0) result = left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' }) || left.path.localeCompare(right.path)
    return sortDirection === 'desc' ? -result : result
  }
  const sorted: RepositoryRow[] = []
  const visit = (parent: string) => {
    const siblings = [...(children.get(parent) || [])].sort(compare)
    siblings.forEach((row) => {
      sorted.push(row)
      if (row.type === 'folder' && !collapsedFolders.has(row.path)) visit(row.path)
    })
  }
  visit('')
  return sorted
}

function buildLocalRepositoryRows(files: DesktopLocalGitFile[], folderPaths: string[], collapsedFolders: Set<string>, sortMode: RepositorySort = 'name', sortDirection: RepositorySortDirection = 'asc'): RepositoryRow[] {
  const folders = new Set(folderPaths)
  files.forEach((file) => {
    const parts = file.path.split('/')
    for (let index = 0; index < parts.length - 1; index += 1) folders.add(parts.slice(0, index + 1).join('/'))
  })
  const rows: RepositoryRow[] = [
    ...Array.from(folders, (path) => ({ type: 'folder' as const, path, name: baseName(path), depth: path.split('/').length - 1 })),
    ...files.map((local) => ({ type: 'file' as const, path: local.path, name: baseName(local.path), depth: local.path.split('/').length - 1, local })),
  ]
  return sortRepositoryRows(rows, collapsedFolders, sortMode, sortDirection)
}

type RepositoryTarget = Pick<RepositoryRow, 'type' | 'path' | 'name'> | { type: 'root'; path: ''; name: '仓库根目录' }
const repositoryRoot: RepositoryTarget = { type: 'root', path: '', name: '仓库根目录' }
type RepositoryCreation = { kind: RepositoryEntryKind; folder: string; location: string; repositoryId?: string }
const repositoryCreationActions = [
  { kind: 'markdown', label: '新建 Markdown 文件', shortLabel: 'Markdown', icon: 'file-plus' },
  { kind: 'mermaid', label: '新建 Mermaid 文档', shortLabel: 'Mermaid', icon: 'mermaid-svg' },
  { kind: 'folder', label: '新建文件夹', shortLabel: '文件夹', icon: 'folder-plus' },
] as const
const newMermaidSource = 'flowchart TD\n  A --> B\n'
type RepositoryClipboard = { mode: 'copy' | 'cut'; target: RepositoryTarget }
type RepositoryHistoryState = {
  target: RepositoryTarget
  x: number
  y: number
  commits: GitHubFileCommit[]
  loading: boolean
  error: string
}
type GraphBranch = { name: string; sha: string; remote?: boolean; current?: boolean }

function RepositoryGraphBranches<T extends GraphBranch>({ branches, current, busy, onSelect }: {
  branches: T[]; current: string; busy: boolean; onSelect: (branch: T) => void
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const visible = branches.filter((branch) => branch.name.toLowerCase().includes(query.trim().toLowerCase()))
  const hasRemote = branches.some((branch) => branch.remote)
  const groups = hasRemote ? [
    { label: '本地分支', items: visible.filter((branch) => !branch.remote) },
    { label: '远程跟踪分支', items: visible.filter((branch) => branch.remote) },
  ] : [{ label: '分支', items: visible }]
  return <div className="repository-graph-picker">
    {branches.length > 0 && <input autoFocus type="search" aria-label={t('筛选分支')} placeholder={t('筛选分支')} value={query} onChange={(event) => setQuery(event.target.value)} />}
    <div className="repository-graph-branches" aria-busy={busy}>
      {groups.filter((group) => group.items.length > 0).map((group) => <section key={group.label}>
        {hasRemote && <h4>{t(group.label)}</h4>}
        {group.items.map((branch) => {
          const active = branch.current ?? (!branch.remote && branch.name === current)
          return <button type="button" className={active ? 'active' : ''} aria-current={active || undefined} key={branch.name} disabled={busy} onClick={() => onSelect(branch)}>
            <Icon name="branch" /><span title={branch.name}>{branch.name}</span>
            {active ? <em>{t('当前分支')}</em> : <small>{branch.sha.slice(0, 7)}</small>}
          </button>
        })}
      </section>)}
      {!visible.length && <p className="repository-graph-empty">{t(busy ? '正在读取分支…' : query ? '未找到匹配的分支' : '没有可用分支')}</p>}
    </div>
  </div>
}

function movedLocalPath(path: string, source: string, destination: string, kind: 'file' | 'folder') {
  if (path === source) return destination
  return kind === 'folder' && path.startsWith(`${source}/`) ? `${destination}${path.slice(source.length)}` : path
}

type LocalRepositoryHistoryState = Omit<RepositoryHistoryState, 'commits'> & { repositoryId: string; commits: DesktopLocalGitCommit[] }
type RepositoryGraphState = {
  branches: GitHubBranch[]
  commits: GitHubRepositoryCommit[]
  loading: boolean
  error: string
}
type GitHubBusyAction = 'bind' | 'open-file' | 'load-repository' | 'save' | 'move' | 'delete' | 'sync' | 'discard' | 'refresh' | 'open-history-file' | 'switch-branch' | 'open-commit'

function parentPath(path: string) {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

function baseName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function documentModeForName(name: string): DocumentMode {
  return /\.(?:mmd|mermaid)$/i.test(name) ? 'mermaid' : 'markdown'
}

function documentStem(name: string) {
  return baseName(name.replaceAll('\\', '/')).replace(/\.(?:md|markdown|mmd|mermaid)$/i, '')
}

function documentNameForMode(name: string, mode: DocumentMode) {
  const stem = documentStem(name).trim() || '未命名'
  return `${stem}.${mode === 'mermaid' ? 'mmd' : 'md'}`
}

function documentMimeType(mode: DocumentMode) {
  return mode === 'mermaid' ? 'text/plain;charset=utf-8' : 'text/markdown;charset=utf-8'
}

function historicalFileName(path: string, commitSha: string) {
  const name = baseName(path)
  const match = name.match(/^(.*?)(\.(?:md|markdown|mmd|mermaid))$/i)
  return `${match?.[1] || name} [${commitSha.slice(0, 7)}]${match?.[2] || '.md'}`
}

function formatCommitDate(value: string) {
  if (!value) return '时间未知'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '时间未知'
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date)
}

function joinPath(folder: string, name: string) {
  return [folder, name].filter(Boolean).join('/')
}

function validRepositoryPath(path: string) {
  return Boolean(path) && !path.startsWith('/') && !path.endsWith('/') && !path.split('/').some((part) => !part || part === '.' || part === '..')
}

function loadVirtualFolders(repoKey: string) {
  try {
    const stored = JSON.parse(localStorage.getItem(VIRTUAL_FOLDERS_KEY) || '{}') as Record<string, string[]>
    return stored[repoKey] || []
  } catch {
    return []
  }
}

function saveVirtualFolders(repoKey: string, folders: string[]) {
  try {
    const stored = JSON.parse(localStorage.getItem(VIRTUAL_FOLDERS_KEY) || '{}') as Record<string, string[]>
    stored[repoKey] = folders
    localStorage.setItem(VIRTUAL_FOLDERS_KEY, JSON.stringify(stored))
  } catch { /* storage may be disabled */ }
}

function buildRepositoryRows(remoteFiles: RemoteMarkdownFile[], cachedFiles: CachedMarkdownFile[], virtualFolders: string[], collapsedFolders: Set<string>, sortMode: RepositorySort = 'name', sortDirection: RepositorySortDirection = 'asc'): RepositoryRow[] {
  const files = new Map<string, { remote?: RemoteMarkdownFile; cached?: CachedMarkdownFile }>()
  remoteFiles.forEach((remote) => {
    const cached = cachedFiles.find((file) => file.path === remote.path || file.originalPath === remote.path)
    files.set(cached?.status === 'renamed' ? cached.path : remote.path, { remote, cached })
  })
  cachedFiles.forEach((cached) => {
    if (!files.has(cached.path)) files.set(cached.path, { cached })
  })
  const folders = new Set<string>()
  virtualFolders.forEach((path) => {
    const parts = path.split('/')
    parts.forEach((_, index) => folders.add(parts.slice(0, index + 1).join('/')))
  })
  Array.from(files).forEach(([path]) => {
    const parts = path.split('/')
    for (let index = 0; index < parts.length - 1; index += 1) {
      folders.add(parts.slice(0, index + 1).join('/'))
    }
  })
  const rows: RepositoryRow[] = [
    ...Array.from(folders, (path) => ({ type: 'folder' as const, path, name: baseName(path), depth: path.split('/').length - 1 })),
    ...Array.from(files, ([path, value]) => ({ type: 'file' as const, path, name: baseName(path), depth: path.split('/').length - 1, ...value })),
  ]
  return sortRepositoryRows(rows, collapsedFolders, sortMode, sortDirection)
}

type IconName = 'bot' | 'branch' | 'check' | 'chevron-down' | 'chevron-left' | 'chevron-right' | 'clock' | 'code' | 'collapse' | 'copy' | 'download' | 'edit' | 'expand' | 'eye' | 'file-plus' | 'focus' | 'folder' | 'folder-plus' | 'github' | 'globe' | 'help' | 'link' | 'map' | 'menu' | 'mermaid-svg' | 'minus' | 'moon' | 'more' | 'plus' | 'refresh' | 'settings' | 'spinner' | 'sun' | 'svg-editor' | 'sync' | 'tabs' | 'trash' | 'undo' | 'warning' | 'window-minimize' | 'window-maximize' | 'window-restore' | 'x'

const iconPaths: Record<IconName, React.ReactNode> = {
  bot: <><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M8 16c2 1.3 6 1.3 8 0"/></>,
  branch: <><path d="M6 4v12a4 4 0 0 0 4 4h8"/><path d="M18 8V4m0 0-3 3m3-3 3 3"/><circle cx="6" cy="4" r="2"/><circle cx="18" cy="20" r="2"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  'chevron-down': <path d="m6 9 6 6 6-6"/>,
  'chevron-left': <path d="m15 18-6-6 6-6"/>,
  'chevron-right': <path d="m9 18 6-6-6-6"/>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  code: <path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>,
  collapse: <><path d="M4 14h6v6M20 10h-6V4"/><path d="M14 20v-6h6M10 4v6H4"/></>,
  copy: <><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
  download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M5 19h14"/></>,
  edit: <><path d="m4 16-.8 4.8L8 20l11.2-11.2a2.8 2.8 0 0 0-4-4Z"/><path d="m13.8 6.2 4 4"/></>,
  expand: <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/>,
  eye: <><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
  'file-plus': <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5"/><path d="M9 12h6M9 16h4"/></>,
  focus: <><circle cx="12" cy="12" r="3"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/></>,
  folder: <><path d="M3 7.5V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z"/><path d="M3 9h18"/></>,
  'folder-plus': <><path d="M3 7.5V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z"/><path d="M9 13h6m-3-3v6"/></>,
  github: <><circle cx="6" cy="5" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="8" cy="19" r="2"/><path d="M6 7v5a3 3 0 0 0 3 3h5a4 4 0 0 0 4-4V8M8 17v-2"/></>,
  globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.4 2.5 3.5 5.5 3.5 9s-1.1 6.5-3.5 9c-2.4-2.5-3.5-5.5-3.5-9S9.6 5.5 12 3Z"/></>,
  help: <><circle cx="12" cy="12" r="9"/><path d="M9.8 9a2.3 2.3 0 1 1 3.4 2c-.8.5-1.2 1-1.2 2"/><path d="M12 17h.01"/></>,
  link: <><path d="M10 13a5 5 0 0 0 7.1.1l2-2A5 5 0 0 0 12 4l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1.1-1.1"/></>,
  map: <><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3Z"/><path d="M9 3v15m6-12v15"/></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16"/>,
  'mermaid-svg': <><rect x="8.5" y="3.5" width="7" height="4.5" rx="1.2"/><rect x="3" y="16" width="6.5" height="4.5" rx="1.2"/><rect x="14.5" y="16" width="6.5" height="4.5" rx="1.2"/><path d="M12 8v4M6.25 16v-2a2 2 0 0 1 2-2h7.5a2 2 0 0 1 2 2v2"/></>,
  minus: <path d="M5 12h14"/>,
  moon: <path d="M20 15.2A8 8 0 1 1 8.8 4 6.5 6.5 0 0 0 20 15.2Z"/>,
  more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  refresh: <><path d="M20 7v5h-5"/><path d="M18.2 16.5A8 8 0 1 1 19.8 9L20 12"/></>,
  settings: <><path d="M4 7h10m4 0h2M4 12h3m4 0h9M4 17h8m4 0h4"/><circle cx="16" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="14" cy="17" r="2"/></>,
  spinner: <><circle cx="12" cy="12" r="8" opacity=".24"/><path d="M12 4a8 8 0 0 1 8 8"/></>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></>,
  'svg-editor': <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m8 9-3 3 3 3m8-6 3 3-3 3m-3-7-2 8"/></>,
  sync: <><path d="m8 15 4-4 4 4m-4-4v9"/><path d="M7 18H5.8A3.8 3.8 0 0 1 5 10.5 7 7 0 0 1 18.5 9a4.5 4.5 0 0 1 .5 8.9"/></>,
  tabs: <><rect x="7" y="4" width="13" height="15" rx="2"/><path d="M4 8v10a2 2 0 0 0 2 2h10"/></>,
  trash: <><path d="M4 7h16M10 11v6m4-6v6"/><path d="M9 7V4h6v3m-9 0 1 13h10l1-13"/></>,
  undo: <><path d="M9 7 4 12l5 5"/><path d="M5 12h8a6 6 0 0 1 6 6v1"/></>,
  warning: <><path d="M10.3 3.7 2.5 17.2A2 2 0 0 0 4.2 20h15.6a2 2 0 0 0 1.7-2.8L13.7 3.7a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 3h.01"/></>,
  'window-minimize': <path d="M5 18h14"/>,
  'window-maximize': <rect x="5" y="5" width="14" height="14" rx="1"/>,
  'window-restore': <><path d="M8 8h11v11H8z"/><path d="M5 16H4V5h11v1"/></>,
  x: <path d="m6 6 12 12M18 6 6 18"/>,
}

function Icon({ name, className, busy = false }: { name: IconName; className?: string; busy?: boolean }) {
  const displayed = busy && name !== 'refresh' ? 'spinner' : name
  return <svg className={className} data-spinning={busy || displayed === 'spinner' || undefined} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{iconPaths[displayed]}</svg>
}

async function renderMarkmapMermaidImages(root: IPureNode, theme: MermaidTheme, options: MermaidRenderOptions, imageTitle: string) {
  const previews = new Map<string, string>()
  const diagrams = new Map<string, MermaidDiagram>()
  const contents = new Set<string>()
  const collect = (node: IPureNode) => {
    if (/language-mermaid/i.test(node.content)) contents.add(node.content)
    node.children.forEach(collect)
  }
  collect(root)
  await Promise.all(Array.from(contents, async (content) => {
    const template = document.createElement('template')
    template.innerHTML = content
    const blocks = Array.from(template.content.querySelectorAll('pre > code[class~="language-mermaid" i]'))
    let changed = false
    await Promise.all(blocks.map(async (code) => {
      const source = code.textContent?.replace(/\n$/, '')
      if (!source?.trim()) return
      const image = await renderMermaidImage(source, theme, options)
      if (!image) return
      const element = document.createElement('img')
      element.className = 'markmap-mermaid-image'
      element.src = image.url
      element.alt = 'Mermaid'
      element.title = imageTitle
      // Give the shrink-wrapped node a measurable size before laying out the map.
      const scale = Math.min(1, 420 / image.w, 280 / image.h)
      const width = Math.max(1, Math.round(image.w * scale))
      element.width = width
      element.height = Math.max(1, Math.round(image.h * scale))
      element.style.width = `${width}px`
      diagrams.set(image.url, { source, svg: image.svg })
      const pre = code.parentElement!
      const lines = pre.getAttribute('data-lines')
      if (lines) element.setAttribute('data-lines', lines)
      pre.replaceWith(element)
      changed = true
    }))
    if (changed) previews.set(content, template.innerHTML)
  }))
  return { previews, diagrams }
}

function MermaidPreviewModal({ viewer, onClose }: { viewer: MermaidDiagram; onClose: () => void }) {
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [diagramSize, setDiagramSize] = useState<{ w: number; h: number } | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const zoomLayerRef = useRef<HTMLDivElement | null>(null)
  const gesture = useRef<{ points: Record<number, { x: number; y: number }>; panStart?: { x: number; y: number; originX: number; originY: number }; pinchStart?: { distance: number; zoom: number } }>({ points: {} })

  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', closeOnEscape) }
  }, [onClose])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const size = mermaidViewBoxSize(viewer.svg)
    setDiagramSize(size)
    setPan({ x: 0, y: 0 })
    setZoom(Math.max(.2, Math.min(8, viewport.clientWidth * .9 / size.w, viewport.clientHeight * .9 / size.h)))
  }, [viewer.svg])

  useEffect(() => {
    if (zoomLayerRef.current) zoomLayerRef.current.innerHTML = viewer.svg
  }, [diagramSize, viewer.svg])

  const zoomBy = (factor: number) => setZoom((value) => Math.min(8, Math.max(.2, value * factor)))
  const fitToViewport = () => {
    const viewport = viewportRef.current
    if (!viewport || !diagramSize) return
    setPan({ x: 0, y: 0 })
    setZoom(Math.max(.2, Math.min(8, viewport.clientWidth * .9 / diagramSize.w, viewport.clientHeight * .9 / diagramSize.h)))
  }
  const copySource = () => { void navigator.clipboard?.writeText(viewer.source) }
  const downloadSvg = () => { void downloadMermaidSvg(viewer.svg) }
  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (event.pointerType === 'mouse' && isMermaidTextTarget(event.target)) return
    event.preventDefault()
    clearNativeTextSelection()
    event.currentTarget.classList.add('is-dragging')
    event.currentTarget.setPointerCapture(event.pointerId)
    const state = gesture.current
    state.points[event.pointerId] = { x: event.clientX, y: event.clientY }
    const points = Object.values(state.points)
    if (points.length === 1) state.panStart = { x: event.clientX, y: event.clientY, originX: pan.x, originY: pan.y }
    if (points.length === 2) state.pinchStart = { distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), zoom }
  }
  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = gesture.current
    if (!state.points[event.pointerId]) return
    state.points[event.pointerId] = { x: event.clientX, y: event.clientY }
    const points = Object.values(state.points)
    if (points.length === 2 && state.pinchStart) {
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
      setZoom(Math.min(8, Math.max(.2, state.pinchStart.zoom * distance / Math.max(1, state.pinchStart.distance))))
    } else if (points.length === 1 && state.panStart) {
      setPan({ x: state.panStart.originX + event.clientX - state.panStart.x, y: state.panStart.originY + event.clientY - state.panStart.y })
    }
  }
  const pointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    delete gesture.current.points[event.pointerId]
    gesture.current.panStart = undefined
    gesture.current.pinchStart = undefined
    if (!Object.keys(gesture.current.points).length) event.currentTarget.classList.remove('is-dragging')
  }
  const zoomWithWheel = (event: ReactWheelEvent<HTMLDivElement>) => { event.preventDefault(); setZoom((value) => Math.min(8, Math.max(.2, value * (event.deltaY < 0 ? 1.1 : .9)))) }

  return <div className="agent-mermaid-modal" role="dialog" aria-modal="true" aria-label="全屏查看 Mermaid 图表"><div className="agent-mermaid-viewport" ref={viewportRef} onWheel={zoomWithWheel} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd}>{diagramSize && <div ref={zoomLayerRef} className="agent-mermaid-zoom-layer" style={{ '--diagram-w': `${diagramSize.w * zoom}px`, '--diagram-h': `${diagramSize.h * zoom}px`, transform: `translate(${pan.x}px, ${pan.y}px)` } as CSSProperties} />}</div><div className="agent-mermaid-tools"><button type="button" onClick={() => zoomBy(1 / 1.2)} aria-label="缩小" title="缩小"><Icon name="minus" /></button><b title="适应窗口" onClick={fitToViewport}>{Math.round(zoom * 100)}%</b><button type="button" onClick={() => zoomBy(1.2)} aria-label="放大" title="放大"><Icon name="plus" /></button><i aria-hidden="true" /><button type="button" onClick={copySource} aria-label="复制源代码" title="复制源代码"><Icon name="copy" /></button><button type="button" onClick={downloadSvg} aria-label="下载 SVG" title="下载 SVG"><Icon name="download" /></button></div><button type="button" className="agent-mermaid-close" onClick={onClose} aria-label="关闭全屏查看" title="关闭"><Icon name="x" /></button></div>
}

function StandaloneMermaidPreview({ source, theme, renderOptions, onRendered, onFitReady }: { source: string; theme: 'dark' | 'default'; renderOptions: MermaidRenderOptions; onRendered: (viewer: MermaidDiagram | null) => void; onFitReady: (fit: (() => void) | null) => void }) {
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [diagramSize, setDiagramSize] = useState<{ w: number; h: number } | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const zoomLayerRef = useRef<HTMLDivElement | null>(null)
  const gesture = useRef<{ points: Record<number, { x: number; y: number }>; panStart?: { x: number; y: number; originX: number; originY: number }; pinchStart?: { distance: number; zoom: number } }>({ points: {} })

  useEffect(() => {
    let disposed = false
    if (!source.trim()) return () => { disposed = true; onRendered(null) }
    void renderMermaidSvg(source, mermaidRenderId(`standalone:${source}`), theme, { ...renderOptions, width: Math.max(340, viewportRef.current?.clientWidth || 640) }).then((rendered) => {
      if (disposed) return
      setSvg(rendered)
      setDiagramSize(mermaidViewBoxSize(rendered))
      onRendered({ source, svg: rendered })
    }).catch((reason) => {
      if (disposed) return
      setError(reason instanceof Error ? reason.message : 'Mermaid 图表语法无法渲染')
      onRendered(null)
    })
    return () => { disposed = true; onRendered(null) }
  }, [onFitReady, onRendered, renderOptions, source, theme])

  const fitToViewport = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport || !diagramSize) return
    setPan({ x: 0, y: 0 })
    setZoom(Math.max(.2, Math.min(8, viewport.clientWidth * .9 / diagramSize.w, viewport.clientHeight * .9 / diagramSize.h)))
  }, [diagramSize])

  useEffect(() => {
    onFitReady(diagramSize ? fitToViewport : null)
    return () => onFitReady(null)
  }, [diagramSize, fitToViewport, onFitReady])

  useEffect(() => {
    if (!svg || !diagramSize) return
    const frame = window.requestAnimationFrame(fitToViewport)
    return () => window.cancelAnimationFrame(frame)
  }, [diagramSize, fitToViewport, svg])

  useEffect(() => {
    if (zoomLayerRef.current) zoomLayerRef.current.innerHTML = svg
  }, [diagramSize, svg])

  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (event.pointerType === 'mouse' && isMermaidTextTarget(event.target)) return
    event.preventDefault()
    clearNativeTextSelection()
    event.currentTarget.classList.add('is-dragging')
    event.currentTarget.setPointerCapture(event.pointerId)
    const state = gesture.current
    state.points[event.pointerId] = { x: event.clientX, y: event.clientY }
    const points = Object.values(state.points)
    if (points.length === 1) state.panStart = { x: event.clientX, y: event.clientY, originX: pan.x, originY: pan.y }
    if (points.length === 2) state.pinchStart = { distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), zoom }
  }

  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = gesture.current
    if (!state.points[event.pointerId]) return
    state.points[event.pointerId] = { x: event.clientX, y: event.clientY }
    const points = Object.values(state.points)
    if (points.length === 2 && state.pinchStart) {
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
      setZoom(Math.min(8, Math.max(.2, state.pinchStart.zoom * distance / Math.max(1, state.pinchStart.distance))))
    } else if (points.length === 1 && state.panStart) {
      setPan({ x: state.panStart.originX + event.clientX - state.panStart.x, y: state.panStart.originY + event.clientY - state.panStart.y })
    }
  }

  const pointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    delete gesture.current.points[event.pointerId]
    gesture.current.panStart = undefined
    gesture.current.pinchStart = undefined
    if (!Object.keys(gesture.current.points).length) event.currentTarget.classList.remove('is-dragging')
  }

  const zoomWithWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault()
    setZoom((value) => Math.min(8, Math.max(.2, value * (event.deltaY < 0 ? 1.1 : .9))))
  }

  const viewer = svg ? { source, svg } : null
  return <div className="standalone-mermaid-preview"><div className="standalone-mermaid-viewport" ref={viewportRef} onWheel={zoomWithWheel} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd}>{viewer && diagramSize ? <div ref={zoomLayerRef} className="standalone-mermaid-zoom-layer" style={{ '--diagram-w': `${diagramSize.w * zoom}px`, '--diagram-h': `${diagramSize.h * zoom}px`, transform: `translate(${pan.x}px, ${pan.y}px)` } as CSSProperties} /> : error ? <div className="standalone-mermaid-error"><Icon name="warning" /><span>{error}</span></div> : <div className="standalone-mermaid-pending">正在渲染 Mermaid…</div>}</div></div>
}

function loadDocument(locale: Locale) {
  return locale === 'en-US' ? guideEnglish : guideChinese
}

interface DocumentTab {
  id: string
  sourceKey: string
  name: string
  content: string
  editorMode: DocumentEditorMode
  repositoryPath: string | null
  localRepositoryId: string | null
  localPath: string | null
  savedContent: string | null
  desktopFileId: string | null
  desktopPath: string | null
}

type DocumentTabPersistence = Pick<DocumentTab, 'savedContent' | 'desktopFileId' | 'desktopPath'> & { editorMode?: DocumentEditorMode }

let documentTabSequence = 0

function createDocumentTab(name: string, content: string, sourceKey?: string, repositoryPath: string | null = null, localRepositoryId: string | null = null, localPath: string | null = null, persistence: Partial<DocumentTabPersistence> = {}): DocumentTab {
  documentTabSequence += 1
  return {
    id: `document-${Date.now().toString(36)}-${documentTabSequence.toString(36)}`,
    sourceKey: sourceKey || `document:${Date.now()}:${documentTabSequence}`,
    name,
    content,
    editorMode: persistence.editorMode || loadPreferredEditorMode(),
    repositoryPath,
    localRepositoryId,
    localPath,
    savedContent: 'savedContent' in persistence ? persistence.savedContent ?? null : content,
    desktopFileId: persistence.desktopFileId ?? null,
    desktopPath: persistence.desktopPath ?? null,
  }
}

function tabHasUnsavedChanges(tab: DocumentTab) {
  if (tab.repositoryPath) return false
  return tab.savedContent === null || tab.content !== tab.savedContent
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)
}

type TypographyArea = 'source' | 'visual' | 'repository' | 'agent'

interface TypographyAreaConfig {
  id: TypographyArea
  label: string
  description: string
  icon: IconName
  fontKey: 'editorFont' | 'visualFont' | 'repositoryFont' | 'agentFont'
  sizeKey: 'editorFontSize' | 'visualFontSize' | 'repositoryFontSize' | 'agentFontSize'
  weightKey: 'editorWeight' | 'visualWeight' | 'repositoryWeight' | 'agentWeight'
  sampleLabel: string
  sampleText: string
}

const typographyAreas: TypographyAreaConfig[] = [
  {
    id: 'source',
    label: '源码编辑',
    description: 'Markdown 与 Mermaid 源码编辑区',
    icon: 'code',
    fontKey: 'editorFont',
    sizeKey: 'editorFontSize',
    weightKey: 'editorWeight',
    sampleLabel: '源码编辑预览',
    sampleText: '# Markdown Source 0123',
  },
  {
    id: 'visual',
    label: '视觉模式',
    description: '所见即所得 Markdown 渲染编辑区',
    icon: 'eye',
    fontKey: 'visualFont',
    sizeKey: 'visualFontSize',
    weightKey: 'visualWeight',
    sampleLabel: '视觉模式预览',
    sampleText: '所见即所得 · Visual Markdown 0123',
  },
  {
    id: 'repository',
    label: '仓库目录树',
    description: '左侧仓库与本地文件夹文件列表',
    icon: 'folder',
    fontKey: 'repositoryFont',
    sizeKey: 'repositoryFontSize',
    weightKey: 'repositoryWeight',
    sampleLabel: '仓库目录树预览',
    sampleText: 'docs/guide.md · 笔记目录 0123',
  },
  {
    id: 'agent',
    label: 'Agent 面板',
    description: 'Agent 对话消息、输入框与差异内容',
    icon: 'bot',
    fontKey: 'agentFont',
    sizeKey: 'agentFontSize',
    weightKey: 'agentWeight',
    sampleLabel: 'Agent 内容预览',
    sampleText: 'Agent 对话内容 · AI Chat 0123',
  },
]

function normalizePreviewFont(value: unknown, fallback: PreviewFont): PreviewFont {
  return typeof value === 'string' && value in previewFonts ? value as PreviewFont : fallback
}

function normalizeTypographySize(value: unknown, fallback: number, min = 11, max = 24): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function normalizeTypographyWeight(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const snapped = Math.round(value / 50) * 50
  return Math.min(700, Math.max(300, snapped))
}

function loadSettings(): AppSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') as Partial<AppSettings> & { previewFont?: string; highlightScheme?: string; markmapEnhancedTheme?: boolean }
    const legacyFonts: Record<string, PreviewFont> = { serif: 'notoSerif' }
    const requestedFont = stored.previewFont ? legacyFonts[stored.previewFont] || stored.previewFont : defaultSettings.previewFont
    const previewFont = normalizePreviewFont(requestedFont, defaultSettings.previewFont)
    const editorFont = normalizePreviewFont(stored.editorFont, defaultSettings.editorFont)
    const editorFontSize = normalizeTypographySize(stored.editorFontSize, defaultSettings.editorFontSize)
    const editorWeight = normalizeTypographyWeight(stored.editorWeight, defaultSettings.editorWeight)
    const visualFont = normalizePreviewFont(stored.visualFont, editorFont)
    const visualFontSize = normalizeTypographySize(stored.visualFontSize, editorFontSize)
    const visualWeight = normalizeTypographyWeight(stored.visualWeight, editorWeight)
    const repositoryFont = normalizePreviewFont(stored.repositoryFont, editorFont)
    const repositoryFontSize = normalizeTypographySize(stored.repositoryFontSize, editorFontSize)
    const repositoryWeight = normalizeTypographyWeight(stored.repositoryWeight, editorWeight)
    const agentFont = normalizePreviewFont(stored.agentFont, editorFont)
    const agentFontSize = normalizeTypographySize(stored.agentFontSize, editorFontSize)
    const agentWeight = normalizeTypographyWeight(stored.agentWeight, editorWeight)
    const legacyHighlightThemes: Record<string, EditorHighlightTheme> = { violet: 'catppuccin-mocha', github: 'github-light', solarized: 'solarized-light' }
    const requestedEditorHighlightTheme = stored.editorHighlightTheme || legacyHighlightThemes[stored.highlightScheme || ''] || defaultSettings.editorHighlightTheme
    const editorHighlightTheme: EditorHighlightTheme = requestedEditorHighlightTheme === 'follow' || isMarkdownThemeKey(requestedEditorHighlightTheme) ? requestedEditorHighlightTheme : defaultSettings.editorHighlightTheme
    const workspaceMode: WorkspaceMode = stored.workspaceMode === 'editor' || stored.workspaceMode === 'mindmap' ? stored.workspaceMode : defaultSettings.workspaceMode
    const themeMode = stored.themeMode === 'light' || stored.themeMode === 'dark' || stored.themeMode === 'system' ? stored.themeMode : defaultSettings.themeMode
    const storedLightThemePreset = typeof stored.lightThemePreset === 'string' ? stored.lightThemePreset : ''
    const storedDarkThemePreset = typeof stored.darkThemePreset === 'string' ? stored.darkThemePreset : ''
    const requestedLightThemePreset = legacyLightThemePresets[storedLightThemePreset] || storedLightThemePreset
    const requestedDarkThemePreset = legacyDarkThemePresets[storedDarkThemePreset] || storedDarkThemePreset
    const lightThemePreset = isLightThemePreset(requestedLightThemePreset) ? requestedLightThemePreset : defaultSettings.lightThemePreset
    const darkThemePreset = isDarkThemePreset(requestedDarkThemePreset) ? requestedDarkThemePreset : defaultSettings.darkThemePreset
    const previewBackgroundColor = isHexColor(stored.previewBackgroundColor) ? stored.previewBackgroundColor : defaultSettings.previewBackgroundColor
    const hasLightThemeBackground = isHexColor(stored.lightThemeBackground)
    const hasDarkThemeBackground = isHexColor(stored.darkThemeBackground)
    const lightThemeBackgroundOverride = typeof stored.lightThemeBackgroundOverride === 'boolean'
      ? stored.lightThemeBackgroundOverride
      : hasLightThemeBackground && stored.lightThemeBackground !== lightThemePresets[lightThemePreset].background
    const darkThemeBackgroundOverride = typeof stored.darkThemeBackgroundOverride === 'boolean'
      ? stored.darkThemeBackgroundOverride
      : hasDarkThemeBackground && stored.darkThemeBackground !== darkThemePresets[darkThemePreset].background
    const hasLegacyPreviewBackground = isHexColor(stored.previewBackgroundColor)
    const legacyLightBackgrounds: Record<string, string> = { violet: '#fafafa', paper: '#fffaf2', ocean: '#f1f8fc' }
    const legacyDarkBackgrounds: Record<string, string> = { midnight: '#15181d', forest: '#12201b' }
    const migratedLightBackground = !hasLightThemeBackground && !hasDarkThemeBackground && hasLegacyPreviewBackground && previewBackgroundColor && !shouldUseDarkTheme(previewBackgroundColor)
      ? legacyLightBackgrounds[storedLightThemePreset] === previewBackgroundColor ? lightThemePresets[lightThemePreset].background : previewBackgroundColor
      : lightThemePresets[lightThemePreset].background
    const migratedDarkBackground = !hasLightThemeBackground && !hasDarkThemeBackground && hasLegacyPreviewBackground && previewBackgroundColor && shouldUseDarkTheme(previewBackgroundColor)
      ? legacyDarkBackgrounds[storedDarkThemePreset] === previewBackgroundColor ? darkThemePresets[darkThemePreset].background : previewBackgroundColor
      : darkThemePresets[darkThemePreset].background
    const userDictionary = normalizeUserDictionary(stored.userDictionary) || defaultSettings.userDictionary
    const spellCheckLanguage = stored.spellCheckLanguage === 'zh-CN' || stored.spellCheckLanguage === 'en-US' || stored.spellCheckLanguage === 'ja-JP' || stored.spellCheckLanguage === 'auto'
      ? stored.spellCheckLanguage
      : defaultSettings.spellCheckLanguage
    const autoSaveDelay = normalizeAutoSaveDelay(stored.autoSaveDelay)
    const startupBehavior = stored.startupBehavior === 'blank' || stored.startupBehavior === 'restore' ? stored.startupBehavior : defaultSettings.startupBehavior
    const repositorySort = stored.repositorySort === 'time' || stored.repositorySort === 'name' ? stored.repositorySort : defaultSettings.repositorySort
    const repositorySortDirection = stored.repositorySortDirection === 'desc' || stored.repositorySortDirection === 'asc' ? stored.repositorySortDirection : defaultSettings.repositorySortDirection
    const titleBarBrand = stored.titleBarBrand === 'both' || stored.titleBarBrand === 'icon' || stored.titleBarBrand === 'name' || stored.titleBarBrand === 'none' ? stored.titleBarBrand : defaultSettings.titleBarBrand
    const titleBarMaterial = typeof stored.titleBarMaterial === 'boolean' ? stored.titleBarMaterial : defaultSettings.titleBarMaterial
    const shortcuts = normalizeShortcutOverrides(stored.shortcuts)
    const exportThemePreset: ExportThemePreset = stored.exportThemePreset === 'follow' || stored.exportThemePreset === 'custom' || isMarkdownThemeKey(stored.exportThemePreset)
      ? stored.exportThemePreset
      : defaultSettings.exportThemePreset
    return {
      ...defaultSettings,
      ...stored,
      editorFont,
      editorFontSize,
      editorWeight,
      visualFont,
      visualFontSize,
      visualWeight,
      repositoryFont,
      repositoryFontSize,
      repositoryWeight,
      agentFont,
      agentFontSize,
      agentWeight,
      editorHighlightTheme,
      workspaceMode,
      previewFont,
      markmapNodeStyle: migrateMarkmapNodeStyle(stored),
      markmapLayout: stored.markmapLayout === 'two-sided' || stored.markmapLayout === 'org-chart' || stored.markmapLayout === 'tree' ? stored.markmapLayout : defaultSettings.markmapLayout,
      mermaidEnhancedTheme: typeof stored.mermaidEnhancedTheme === 'boolean' ? stored.mermaidEnhancedTheme : defaultSettings.mermaidEnhancedTheme,
      mermaidVerticalTimeline: typeof stored.mermaidVerticalTimeline === 'boolean' ? stored.mermaidVerticalTimeline : defaultSettings.mermaidVerticalTimeline,
      mermaidTimelineWidth: normalizeMermaidTimelineWidth(stored.mermaidTimelineWidth),
      spellCheckLanguage,
      userDictionary,
      themeMode,
      lightThemePreset,
      darkThemePreset,
      lightThemeBackgroundOverride,
      darkThemeBackgroundOverride,
      lightThemeBackground: lightThemeBackgroundOverride ? (hasLightThemeBackground ? stored.lightThemeBackground! : migratedLightBackground) : lightThemePresets[lightThemePreset].background,
      darkThemeBackground: darkThemeBackgroundOverride ? (hasDarkThemeBackground ? stored.darkThemeBackground! : migratedDarkBackground) : darkThemePresets[darkThemePreset].background,
      previewBackgroundColor,
      exportBackgroundColor: isHexColor(stored.exportBackgroundColor) ? stored.exportBackgroundColor : defaultSettings.exportBackgroundColor,
      exportThemePreset,
      autoSave: typeof stored.autoSave === 'boolean' ? stored.autoSave : defaultSettings.autoSave,
      autoSaveDelay,
      startupBehavior,
      repositorySort,
      repositorySortDirection,
      titleBarBrand,
      titleBarMaterial,
      shortcuts,
    }
  } catch {
    return defaultSettings
  }
}

function loadInitialSettings() {
  return loadSettings()
}

const previewLightText = '#f4f6f9'
const previewDarkText = '#30333a'
const defaultLinkColor = '#0097e6'

function colorChannels(color: string) {
  const value = color.trim()
  const hex = value.match(/^#([\da-f]{3}|[\da-f]{6})$/i)
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].split('').map((channel) => `${channel}${channel}`).join('') : hex[1]
    return [0, 2, 4].map((start) => Number.parseInt(digits.slice(start, start + 2), 16) / 255)
  }
  const rgb = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (rgb) return rgb.slice(1, 4).map((channel) => Math.min(255, Number(channel)) / 255)
  return null
}

function colorLuminance(color: string) {
  const channels = colorChannels(color)
  if (!channels) return 1
  const linear = channels.map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
  return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722
}

function rgbToHsl(color: string) {
  const channels = colorChannels(color)
  if (!channels) return null
  const [red, green, blue] = channels
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const lightness = (max + min) / 2
  const distance = max - min
  if (!distance) return { hue: 0, saturation: 0, lightness }
  const saturation = lightness > .5 ? distance / (2 - max - min) : distance / (max + min)
  let hue = 0
  if (max === red) hue = ((green - blue) / distance + (green < blue ? 6 : 0)) / 6
  else if (max === green) hue = ((blue - red) / distance + 2) / 6
  else hue = ((red - green) / distance + 4) / 6
  return { hue: hue * 360, saturation, lightness }
}

function hslToHex(hue: number, saturation: number, lightness: number) {
  const normalizedHue = ((hue % 360) + 360) % 360 / 360
  const hueToRgb = (p: number, q: number, t: number) => {
    let value = t
    if (value < 0) value += 1
    if (value > 1) value -= 1
    if (value < 1 / 6) return p + (q - p) * 6 * value
    if (value < 1 / 2) return q
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6
    return p
  }
  if (saturation === 0) {
    const channel = Math.round(lightness * 255).toString(16).padStart(2, '0')
    return `#${channel}${channel}${channel}`
  }
  const q = lightness < .5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation
  const p = 2 * lightness - q
  const channels = [hueToRgb(p, q, normalizedHue + 1 / 3), hueToRgb(p, q, normalizedHue), hueToRgb(p, q, normalizedHue - 1 / 3)]
  return `#${channels.map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`
}

function contrastRatio(first: number, second: number) {
  const lighter = Math.max(first, second)
  const darker = Math.min(first, second)
  return (lighter + .05) / (darker + .05)
}

function shouldUseDarkTheme(backgroundColor: string) {
  const backgroundLuminance = colorLuminance(backgroundColor)
  return contrastRatio(backgroundLuminance, colorLuminance(previewLightText)) >= contrastRatio(backgroundLuminance, colorLuminance(previewDarkText))
}

function systemPrefersDark() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)
}

function resolveThemeDark(mode: ThemeMode) {
  return mode === 'dark' || (mode === 'system' && systemPrefersDark())
}

function accessibleColor(backgroundColor: string, baseColor: string, minimumContrast: number) {
  const backgroundLuminance = colorLuminance(backgroundColor)
  const baseLuminance = colorLuminance(baseColor)
  if (contrastRatio(backgroundLuminance, baseLuminance) >= minimumContrast) return baseColor
  const hsl = rgbToHsl(baseColor)
  if (!hsl) return baseColor
  const darken = backgroundLuminance > baseLuminance
  const lightnessStep = .005
  const saturationStep = .02
  for (let saturation = hsl.saturation; saturation >= -.001; saturation -= saturationStep) {
    for (let index = 1; index <= 200; index += 1) {
      const lightness = hsl.lightness + (darken ? -index : index) * lightnessStep
      if (lightness < 0 || lightness > 1) break
      const candidate = hslToHex(hsl.hue, Math.max(0, saturation), lightness)
      if (contrastRatio(backgroundLuminance, colorLuminance(candidate)) >= minimumContrast) return candidate
    }
  }
  return darken ? '#000000' : '#ffffff'
}

function accessibleLinkColor(backgroundColor: string, baseColor = defaultLinkColor) {
  return accessibleColor(backgroundColor, baseColor, 4.5)
}

function accessibleBranchColor(backgroundColor: string, baseColor: string) {
  // WCAG 1.4.11 uses 3:1 for non-text graphical objects. Keep the branch
  // hue/saturation and only move its lightness far enough to reach that floor.
  return accessibleColor(backgroundColor, baseColor, 3)
}

function adjustMarkmapLineColors(root: ParentNode, backgroundColor: string) {
  root.querySelectorAll<SVGPathElement | SVGLineElement>('.markmap-link, g.markmap-node > line').forEach((element) => {
    const baseColor = element.getAttribute('stroke')
    if (!baseColor || baseColor === 'none') return
    // This writes a presentation attribute only. A document style rule has
    // higher CSS precedence, so explicit metadata styling remains authoritative.
    element.setAttribute('stroke', accessibleBranchColor(backgroundColor, baseColor))
  })
}

function mixHexColors(first: string, second: string, amount: number) {
  const firstChannels = colorChannels(first)
  const secondChannels = colorChannels(second)
  if (!firstChannels || !secondChannels) return first
  const channels = [0, 2, 4].map((start) => {
    const firstChannel = firstChannels[start / 2] * 255
    const secondChannel = secondChannels[start / 2] * 255
    return Math.round(firstChannel + (secondChannel - firstChannel) * amount)
  })
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

function codeBackgroundColor(backgroundColor: string, darkMode: boolean) {
  return mixHexColors(backgroundColor, darkMode ? '#ffffff' : '#000000', darkMode ? .16 : .06)
}

function extractCssColor(value: string | undefined) {
  if (!value) return undefined
  return value.match(/#[\da-f]{3,8}|rgba?\([^)]*\)|\b(?:transparent|white|black)\b/i)?.[0]
}

function readUserPreviewBackground(style: string) {
  const rule = style.match(new RegExp(`[^{}]*#${MARKMAP_PREVIEW_ID}[^{}]*\\{([^{}]*)\\}`, 'i'))?.[1]
  if (!rule) return undefined
  return extractCssColor(cssDeclaration(rule, 'background-color') || cssDeclaration(rule, 'background'))
}

function sourceLineFromValue(value: unknown) {
  const line = Number(String(value ?? '').match(/\d+/)?.[0])
  return Number.isFinite(line) ? line + 1 : undefined
}

function normalizeSourceText(value: string) {
  return value
    .replace(/^\s{0,3}(?:#{1,6}|[-+*]|\d+[.)])\s+/, '')
    .replace(/[*_~`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase()
}

function sourceLineFromNode(node: { content: string; payload?: Record<string, unknown> }, markdown?: string, text?: string) {
  const payloadLine = sourceLineFromValue(node.payload?.lines)
  if (payloadLine !== undefined) return payloadLine
  const contentLine = sourceLineFromValue(node.content.match(/\bdata-lines\s*=\s*["'](\d+)/i)?.[1])
  if (contentLine !== undefined) return contentLine
  if (!markdown || !text) return undefined
  const normalizedText = normalizeSourceText(text)
  if (!normalizedText) return undefined
  const line = markdown.split(/\r?\n/).findIndex((source) => {
    const normalizedSource = normalizeSourceText(source)
    return normalizedSource && (normalizedSource === normalizedText || normalizedSource.includes(normalizedText) || normalizedText.includes(normalizedSource))
  })
  return line >= 0 ? line + 1 : undefined
}

function textFromNodeContent(content: string) {
  const container = document.createElement('div')
  container.innerHTML = content
  return container.textContent?.replace(/\s+/g, ' ').trim() || undefined
}

const AgentPanel = lazy(() => import('./agent-panel'))

export default function MarkmapHooks() {
  const { locale, setLocale, t } = useI18n()
  const desktopWorkspaceSessionRef = useRef(loadDesktopWorkspaceSession())
  const initialSettingsRef = useRef(loadInitialSettings())
  const shouldRestoreDesktopWorkspace = Boolean(desktopWorkspaceSessionRef.current && initialSettingsRef.current.startupBehavior === 'restore')
  const [documentTabs, setDocumentTabs] = useState<DocumentTab[]>(() => [desktopApi() && initialSettingsRef.current.startupBehavior === 'blank'
    ? createDocumentTab('未命名.md', '# 新思维导图\n\n- 开始输入内容\n', 'startup', undefined, null, null, { savedContent: null })
    : createDocumentTab(locale === 'en-US' ? 'markmap++ guide.md' : 'markmap++ 操作指南.md', loadDocument(locale), 'starter')])
  const [activeTabId, setActiveTabId] = useState(() => documentTabs[0].id)
  const activeTabIdRef = useRef(activeTabId)
  activeTabIdRef.current = activeTabId
  const lastRenderedMarkmapTabIdRef = useRef<string | null>(null)
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null)
  const [pendingCloseBusy, setPendingCloseBusy] = useState(false)
  const [pendingCloseError, setPendingCloseError] = useState('')
  const [windowClosePending, setWindowClosePending] = useState(false)
  const [mobileTabsOpen, setMobileTabsOpen] = useState(false)
  const documentTabsRef = useRef(documentTabs)
  const documentTabsScrollRef = useRef<HTMLDivElement | null>(null)
  const tabLayoutRef = useRef(new Map<string, number>())
  const tabDragRef = useRef<{ id: string; pointerId: number; grabOffset: number; pointerX: number; startX: number; startScrollLeft: number; originIndex: number; tabStride: number; dragging: boolean } | null>(null)
  const suppressTabClickRef = useRef<string | null>(null)
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null)
  const [closingTabIds, setClosingTabIds] = useState<string[]>([])
  const closingTimersRef = useRef<Map<string, number>>(new Map())
  const [tabScrollState, setTabScrollState] = useState({ overflow: false, canBack: false, canForward: false })
  const [markdown, setMarkdown] = useState(() => documentTabs[0].content)
  const [renderedMarkdown, setRenderedMarkdown] = useState(markdown)
  const [fileName, setFileName] = useState(() => documentTabs[0].name)
  const documentMode = documentModeForName(fileName)
  const activeDocumentTab = documentTabs.find((tab) => tab.id === activeTabId) || documentTabs[0]
  const [mobilePane, setMobilePane] = useState<Pane>('editor')
  const [touchSelectionMode, setTouchSelectionMode] = useState(detectTouchSelectionMode)
  const [editorView, setEditorView] = useState<EditorView>(() => shouldRestoreDesktopWorkspace ? desktopWorkspaceSessionRef.current?.editorView || 'markdown' : 'markdown')
  const [markdownEditorMode, setMarkdownEditorMode] = useState<DocumentEditorMode>(() => documentTabs[0].editorMode)
  const documentEditorMode = documentMode === 'mermaid' ? 'source' : markdownEditorMode
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved')
  const [settings, setSettings] = useState(() => initialSettingsRef.current)
  const [dark, setDark] = useState(() => resolveThemeDark(initialSettingsRef.current.themeMode))
  const [activePanel, setActivePanel] = useState<Panel>(null)
  const [preferenceSection, setPreferenceSection] = useState<PreferenceSection>('global')
  const [typographyArea, setTypographyArea] = useState<TypographyArea>('source')
  const [mobilePreferenceNavOpen, setMobilePreferenceNavOpen] = useState(false)
  const [shortcutEditing, setShortcutEditing] = useState<ShortcutId | null>(null)
  const [shortcutNotice, setShortcutNotice] = useState('')
  const [shortcutConflictId, setShortcutConflictId] = useState<ShortcutId | null>(null)
  const [helpTipIndex, setHelpTipIndex] = useState(0)
  const [editorWidth, setEditorWidth] = useState(33)
  const [editorCollapsed, setEditorCollapsed] = useState(false)
  const lastLeftSidebarTabRef = useRef<'repository' | 'agent'>(editorView === 'agent' ? 'agent' : 'repository')
  useEffect(() => {
    if (editorView === 'repository' || editorView === 'agent') lastLeftSidebarTabRef.current = editorView
  }, [editorView])
  const [compactWorkspace, setCompactWorkspace] = useState(() => window.matchMedia('(max-width: 45rem)').matches)
  const pureEditorActive = !compactWorkspace && settings.workspaceMode === 'editor'
  const effectiveLeftView: EditorView = pureEditorActive && editorView === 'markdown' ? lastLeftSidebarTabRef.current : editorView
  const editorHidden = editorCollapsed && !compactWorkspace
  useEffect(() => {
    const media = window.matchMedia('(max-width: 45rem)')
    const onResize = () => setCompactWorkspace(media.matches)
    media.addEventListener('change', onResize)
    return () => media.removeEventListener('change', onResize)
  }, [])
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [desktopPlatform, setDesktopPlatform] = useState<string | null>(null)
  const [desktopAppInfo, setDesktopAppInfo] = useState<DesktopAppInfo | null>(null)
  const [desktopWindowMaximized, setDesktopWindowMaximized] = useState(false)
  const [actionMenuOpen, setActionMenuOpen] = useState(false)
  const [desktopMenuOpen, setDesktopMenuOpen] = useState(false)
  const [desktopMenuLanguageOpen, setDesktopMenuLanguageOpen] = useState(false)
  const [desktopMenuSection, setDesktopMenuSection] = useState<'file' | 'edit' | 'view' | 'help'>('file')
  const [exportFormat, setExportFormat] = useState<ExportFormat>('png')
  const [mermaidViewer, setMermaidViewer] = useState<MermaidDiagram | null>(null)
  const [standaloneMermaidViewer, setStandaloneMermaidViewer] = useState<MermaidDiagram | null>(null)
  const [standaloneMermaidFit, setStandaloneMermaidFit] = useState<(() => void) | null>(null)
  const registerStandaloneMermaidFit = useCallback((fit: (() => void) | null) => setStandaloneMermaidFit(() => fit), [])
  const [exportScale, setExportScale] = useState(2)
  const [exportTransparentBackground, setExportTransparentBackground] = useState(false)
  const [exportTextTheme, setExportTextTheme] = useState<ExportTextTheme>('auto')
  const [exportTab, setExportTab] = useState<ExportTab>('image')
  const [documentExportFormat, setDocumentExportFormat] = useState<'pdf' | 'html' | 'md'>('pdf')
  const [documentExportTheme, setDocumentExportTheme] = useState<'follow' | MarkdownThemeKey>('follow')
  useEffect(() => {
    if (documentMode === 'mermaid' && exportFormat === 'html') setExportFormat('svg')
  }, [documentMode, exportFormat])
  const showMindmapCanvas = documentMode !== 'mermaid' && (!pureEditorActive || (activePanel === 'export' && exportTab === 'image'))
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const [exportNotice, setExportNotice] = useState('')
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  const [mermaidDiagnostics, setMermaidDiagnostics] = useState<Diagnostic[]>([])
  const mermaidDiagnosticsRevisionRef = useRef(0)
  const [githubConfig, setGithubConfig] = useState<GitHubConfig | null>(loadGitHubConfig)
  const [githubProfiles, setGithubProfiles] = useState<GitHubRepositoryProfile[]>([])
  const [addingRemoteRepository, setAddingRemoteRepository] = useState(false)
  const [wizardMode, setWizardMode] = useState<'connect' | 'switch-auth'>('connect')
  const [pendingWizardAuth, setPendingWizardAuth] = useState<PendingWizardAuth | null>(null)
  const [repositorySettingsTab, setRepositorySettingsTab] = useState<'remote' | 'local'>('remote')
  const [repositorySource, setRepositorySource] = useState<'remote' | 'local'>(() => shouldRestoreDesktopWorkspace ? desktopWorkspaceSessionRef.current?.repositorySource || 'remote' : 'remote')
  const [remoteFiles, setRemoteFiles] = useState<RemoteMarkdownFile[]>([])
  const [cachedFiles, setCachedFiles] = useState<CachedMarkdownFile[]>([])
  // Agent 自动应用后可能在 React 下一次渲染前立即请求提交；ref 保证提交读取到刚写入的实时文件集合。
  const cachedFilesRef = useRef<CachedMarkdownFile[]>([])
  const remoteCacheRevisionRef = useRef(new Map<string, number>())
  const remoteCacheQueueRef = useRef(new Map<string, Promise<void>>())
  const [remoteHead, setRemoteHead] = useState('')
  const [repositoryCommitRef, setRepositoryCommitRef] = useState<string | null>(null)
  const [repositoryGraph, setRepositoryGraph] = useState<RepositoryGraphState | null>(null)
  const [repositoryGraphBranchesOpen, setRepositoryGraphBranchesOpen] = useState(false)
  const [activeRepoPath, setActiveRepoPath] = useState<string | null>(null)
  const [activeLocalFile, setActiveLocalFile] = useState<{ repositoryId: string; path: string } | null>(null)
  const [localGitState, setLocalGitState] = useState<DesktopLocalGitState>({ activeId: null, repositories: [] })
  const [localGitLoaded, setLocalGitLoaded] = useState(false)
  const [localAgentContext, setLocalAgentContext] = useState<{ repositoryId: string | null; files: AgentSourceFile[] }>({ repositoryId: null, files: [] })
  const [localGitBusy, setLocalGitBusy] = useState(false)
  const [localGitActivity, setLocalGitActivity] = useState<'open-folder' | 'refresh' | 'sync' | 'commit' | 'push' | 'move' | 'remove' | 'discard' | 'switch' | null>(null)
  const [localGitError, setLocalGitError] = useState('')
  const [localGitNotice, setLocalGitNotice] = useState('')
  const [githubBusyAction, setGithubBusyAction] = useState<GitHubBusyAction | null>(null)
  const githubBusy = githubBusyAction !== null
  const [githubError, setGithubError] = useState('')
  const [githubNotice, setGithubNotice] = useState('')
  const [virtualFolders, setVirtualFolders] = useState<string[]>([])
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set())
  const [localCollapsedFolders, setLocalCollapsedFolders] = useState<Set<string>>(() => new Set())
  const [repositorySaveCollapsedFolders, setRepositorySaveCollapsedFolders] = useState<Set<string>>(() => new Set())
  const [repositoryClipboard, setRepositoryClipboard] = useState<RepositoryClipboard | null>(null)
  const [localRepositoryClipboard, setLocalRepositoryClipboard] = useState<RepositoryClipboard | null>(null)
  const [repositoryMenu, setRepositoryMenu] = useState<{ x: number; y: number; target: RepositoryTarget } | null>(null)
  const [localRepositoryMenu, setLocalRepositoryMenu] = useState<{ x: number; y: number; target: RepositoryTarget } | null>(null)
  const [repositoryCreation, setRepositoryCreation] = useState<RepositoryCreation | null>(null)
  const [localRepositoryGraph, setLocalRepositoryGraph] = useState<(DesktopLocalGitGraph & { repositoryId: string; loading: boolean; error: string }) | null>(null)
  const [localRepositoryGraphBranchesOpen, setLocalRepositoryGraphBranchesOpen] = useState(false)
  const [localRepositoryHistory, setLocalRepositoryHistory] = useState<LocalRepositoryHistoryState | null>(null)
  const [repositoryHistory, setRepositoryHistory] = useState<RepositoryHistoryState | null>(null)
  const [repositoryLoadingPath, setRepositoryLoadingPath] = useState<string | null>(null)
  const [repositorySaveMode, setRepositorySaveMode] = useState(false)
  const [repositorySaveFolder, setRepositorySaveFolder] = useState('')
  const [repositorySaveName, setRepositorySaveName] = useState('')
  const [repositoryNewFolderParent, setRepositoryNewFolderParent] = useState<string | null>(null)
  const [repositoryNewFolderName, setRepositoryNewFolderName] = useState('')
  const [draggedRepositoryTarget, setDraggedRepositoryTarget] = useState<RepositoryTarget | null>(null)
  const [draggedLocalRepositoryTarget, setDraggedLocalRepositoryTarget] = useState<RepositoryTarget | null>(null)
  const [repositoryDropFolder, setRepositoryDropFolder] = useState<string | null>(null)
  const [localRepositoryDropFolder, setLocalRepositoryDropFolder] = useState<string | null>(null)
  const [repositoryTouchDrag, setRepositoryTouchDrag] = useState<{ target: RepositoryTarget; dropFolder: string | null; dragging: boolean; x: number; y: number } | null>(null)
  const [renamingRepositoryTarget, setRenamingRepositoryTarget] = useState<RepositoryTarget | null>(null)
  const [repositoryRenameValue, setRepositoryRenameValue] = useState('')
  const [renamingLocalRepositoryTarget, setRenamingLocalRepositoryTarget] = useState<RepositoryTarget | null>(null)
  const [localRepositoryRenameValue, setLocalRepositoryRenameValue] = useState('')
  const [selectionMenu, setSelectionMenu] = useState<TextSelectionTarget | null>(null)
  const [mobileSelection, setMobileSelection] = useState<TextSelectionTarget | null>(null)
  const [linkPickerSelection, setLinkPickerSelection] = useState<TextSelectionTarget | null>(null)
  const [linkNotice, setLinkNotice] = useState('')
  const [pendingRepositoryNavigation, setPendingRepositoryNavigation] = useState<PendingRepositoryNavigation | null>(null)
  useEffect(() => {
    const media = window.matchMedia('(pointer: coarse)')
    const update = () => setTouchSelectionMode(media.matches)
    update()
    media.addEventListener?.('change', update)
    return () => media.removeEventListener?.('change', update)
  }, [])

  useEffect(() => {
    setMobileSelection(null)
  }, [activeTabId, documentEditorMode, editorView, mobilePane, touchSelectionMode])

  useEffect(() => {
    const nextName = locale === 'en-US' ? 'markmap++ guide.md' : 'markmap++ 操作指南.md'
    const nextContent = loadDocument(locale)
    const previousContent = loadDocument(locale === 'en-US' ? 'zh-CN' : 'en-US')
    const current = documentTabsRef.current.find((tab) => tab.id === activeTabId)
    if (!current || current.sourceKey !== 'starter' || (current.content !== previousContent && markdown !== previousContent)) return
    const nextTabs = documentTabsRef.current.map((tab) => tab.id === current.id ? { ...tab, name: nextName, content: nextContent } : tab)
    documentTabsRef.current = nextTabs
    setDocumentTabs(nextTabs)
    setMarkdown(nextContent)
    setRenderedMarkdown(nextContent)
    setFileName(nextName)
  }, [activeTabId, locale])
  const markdownEditorRef = useRef<MarkdownEditorHandle | null>(null)
  const visualMarkdownEditorRef = useRef<VisualMarkdownEditorHandle | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const mmRef = useRef<Markmap | null>(null)
  const previewNativeContextMenuOnceRef = useRef(false)
  const imageRelayoutTimerRef = useRef<number | null>(null)
  const suppressRepositoryClickRef = useRef(false)
  const markmapRenderRef = useRef<Promise<void> | null>(null)
  const markmapRenderSeqRef = useRef(0)
  const benchExportRef = useRef<((format: ExportFormat, opts?: { scale?: number; transparent?: boolean; mermaid?: boolean }) => Promise<unknown>) | null>(null)
  const markmapMermaidImagesRef = useRef(new Map<string, MermaidDiagram>())
  const repositoryTouchGestureRef = useRef<{
    target: RepositoryTarget
    element: HTMLElement
    originalDraggable: boolean
    startX: number
    startY: number
    lastX: number
    lastY: number
    longPressed: boolean
    dragging: boolean
    dropFolder: string | null
    timer: number
  } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dictionaryImportRef = useRef<HTMLInputElement | null>(null)
  const actionsRef = useRef<HTMLElement | null>(null)
  const desktopMenuRef = useRef<HTMLDivElement | null>(null)
  const workspaceRef = useRef<HTMLElement | null>(null)
  const settingsPanelRef = useRef<HTMLElement | null>(null)
  const panelReturnFocusRef = useRef<HTMLElement | null>(null)
  const resizeWidthRef = useRef(editorWidth)
  const markdownRef = useRef(markdown)
  const localPathMoveRef = useRef<{ repositoryId: string; source: string; destination: string; kind: 'file' | 'folder' } | null>(null)
  const localMoveRevisionRef = useRef(0)
  const requestLocalInspectionRef = useRef<((id: string) => void) | null>(null)
  const localGraphRequestRef = useRef(0)
  const localAutosaveRevisionRef = useRef(new Map<string, number>())
  const localAutosaveQueueRef = useRef(new Map<string, Promise<void>>())
  const localAutosaveTimersRef = useRef(new Map<string, number>())
  const standaloneAutosaveRevisionRef = useRef(0)
  const standaloneAutosaveTimerRef = useRef<number | null>(null)
  const standaloneAutosaveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const historyRef = useRef<string[]>([])
  const redoHistoryRef = useRef<string[]>([])
  const lastEditRef = useRef({ source: '', time: 0 })
  const helpTouchStartRef = useRef<{ x: number; y: number } | null>(null)
  const desktopWorkspaceRestoredRef = useRef(!shouldRestoreDesktopWorkspace)

  useEffect(() => () => {
    const gesture = repositoryTouchGestureRef.current
    if (!gesture) return
    window.clearTimeout(gesture.timer)
    gesture.element.draggable = gesture.originalDraggable
  }, [])

  useEffect(() => () => {
    localAutosaveTimersRef.current.forEach((timer) => window.clearTimeout(timer))
    localAutosaveTimersRef.current.clear()
    if (standaloneAutosaveTimerRef.current !== null) window.clearTimeout(standaloneAutosaveTimerRef.current)
  }, [])

  useEffect(() => {
    const unsubscribe = onTokenRotated((rotatedConfig, bundle) => {
      setGithubConfig((current) => {
        if (!current) return current
        if (repositoryProfileId(current) !== repositoryProfileId(rotatedConfig)) return current
        const next: GitHubConfig = {
          ...current,
          token: bundle.accessToken,
          authSession: {
            tokenType: bundle.tokenType,
            refreshToken: bundle.refreshToken,
            expiresAt: bundle.expiresAt,
            refreshTokenExpiresAt: bundle.refreshTokenExpiresAt,
            scope: bundle.scope,
            authMethod: bundle.authMethod,
            account: bundle.account || current.authSession?.account,
            createdAt: bundle.createdAt,
            clientId: bundle.clientId,
            installationId: bundle.installationId,
          },
        }
        saveGitHubConfig(next)
        return next
      })
      setGithubProfiles((current) => {
        const next = current.map((profile) =>
          profile.id === repositoryProfileId(rotatedConfig)
            ? {
                ...profile,
                config: { ...profile.config, token: bundle.accessToken },
                updatedAt: Date.now(),
                lastAuthError: undefined,
              }
            : profile,
        )
        void saveStoredGitHubProfiles(next)
        return next
      })
    })
    return unsubscribe
  }, [])

  const processOAuthCallback = useCallback((callback: ParsedOAuthCallback, isDisposed: () => boolean) => {
    const pending = loadPendingOAuthSession()
    clearPendingOAuthSession()

    const validation = validateOAuthCallback(callback, pending, window.location.origin, {
      authWorkerUrl: loadPublicOAuthConfig().authWorkerUrl,
    })
    if (!validation.ok) {
      setGithubError(validation.error)
      setActivePanel('github')
      setRepositorySettingsTab('remote')
      setAddingRemoteRepository(true)
      return
    }
    const { session, code } = validation
    setGithubBusyAction('bind')
    setGithubError('')
    void (async () => {
      try {
        const tokens = await exchangeOAuthCode(session.provider, {
          code,
          codeVerifier: session.codeVerifier,
          redirectUri: session.redirectUri,
          installationId: callback.installationId,
        })
        const git = getGitProvider(session.provider)
        const user = await git.getCurrentUser({
          provider: session.provider,
          owner: 'placeholder',
          repo: 'placeholder',
          branch: 'main',
          token: tokens.accessToken,
          authMethod: 'oauth_pkce',
        })
        const key = makeCredentialKey(session.provider, user.id || user.login)
        const storedBundle = { ...tokens, account: user }
        await saveTokenBundle(key, storedBundle)
        if (isDisposed()) return
        setPendingWizardAuth({
          provider: session.provider,
          authMethod: 'oauth_pkce',
          tokenBundle: storedBundle,
          account: user,
          credentialKey: key,
          intent: session.intent,
          targetRepo: session.targetRepo,
        })
        setWizardMode(session.intent === 'switch-auth' ? 'switch-auth' : 'connect')
        setRepositorySettingsTab('remote')
        setAddingRemoteRepository(true)
        setActivePanel('github')
      } catch (err) {
        if (!isDisposed()) {
          setGithubError(err instanceof Error ? err.message : '授权完成但获取令牌失败')
          setActivePanel('github')
          setRepositorySettingsTab('remote')
          setAddingRemoteRepository(true)
        }
      } finally {
        if (!isDisposed()) setGithubBusyAction(null)
      }
    })()
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const callback = parseOAuthCallbackParams(window.location.search)
    if (!callback.code && !callback.error) return
    // Strip authorization code and state from URL immediately so credentials never linger in history/logs.
    const cleanUrl = new URL(window.location.href)
    cleanUrl.searchParams.delete('code')
    cleanUrl.searchParams.delete('state')
    cleanUrl.searchParams.delete('provider')
    cleanUrl.searchParams.delete('error')
    cleanUrl.searchParams.delete('error_description')
    cleanUrl.searchParams.delete('installation_id')
    cleanUrl.searchParams.delete('setup_action')
    window.history.replaceState({}, document.title, cleanUrl.toString())

    let disposed = false
    processOAuthCallback(callback, () => disposed)
    return () => { disposed = true }
  }, [processOAuthCallback])

  useEffect(() => {
    const onOAuthCallback = desktopApi()?.gitAuth?.onOAuthCallback
    if (!onOAuthCallback) return
    let disposed = false
    const unsubscribe = onOAuthCallback((payload) => {
      if (disposed) return
      processOAuthCallback(
        {
          code: payload.code,
          state: payload.state,
          provider: payload.provider,
          error: payload.error,
          errorDescription: payload.error_description,
          installationId: payload.installation_id,
        },
        () => disposed,
      )
    })
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [processOAuthCallback])

  useEffect(() => { cachedFilesRef.current = cachedFiles }, [cachedFiles])

  useEffect(() => {
    let disposed = false
    void Promise.all([loadStoredGitHubConfig(), loadStoredGitHubProfiles()]).then(([config, profiles]) => {
      if (disposed) return
      setGithubProfiles(profiles)
      if (!config) return
      setGithubConfig(config)
      setGithubProfiles(profiles.length ? profiles : [{ id: repositoryProfileId(config), config, updatedAt: Date.now() }])
    }).catch(() => { if (!disposed) setGithubError('无法读取本地 GitHub 配置') })
    return () => { disposed = true }
  }, [])

  useEffect(() => {
    const desktop = desktopApi()
    if (!desktop) return
    let disposed = false
    void desktop.localGit.get()
      .then((state) => { if (!disposed) setLocalGitState(state) })
      .catch((error) => { if (!disposed) setLocalGitError(error instanceof Error ? error.message : '无法读取本地 Git 仓库') })
      .finally(() => { if (!disposed) setLocalGitLoaded(true) })
    return () => { disposed = true }
  }, [])

  useEffect(() => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || repositorySource !== 'local' || !repositoryId) return
    let disposed = false
    const checkRemote = async () => {
      if (localPathMoveRef.current?.repositoryId === repositoryId) return
      const revision = localMoveRevisionRef.current
      try {
        const repository = await desktop.localGit.refresh(repositoryId)
        if (!disposed && revision === localMoveRevisionRef.current && localPathMoveRef.current?.repositoryId !== repositoryId) setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repository.id ? repository : item) }))
      } catch {
        // 后台检查不打断编辑；手动刷新仍会显示完整错误。
      }
    }
    void checkRemote()
    const timer = window.setInterval(checkRemote, 60_000)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [localGitState.activeId, repositorySource])

  useEffect(() => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || repositorySource !== 'local' || !repositoryId) return
    let disposed = false
    let inspecting = false
    let pending = false
    const inspect = async () => {
      if (localPathMoveRef.current?.repositoryId === repositoryId) return
      if (inspecting) { pending = true; return }
      inspecting = true
      const revision = localMoveRevisionRef.current
      try {
        const repository = await desktop.localGit.inspect(repositoryId)
        if (!disposed && revision === localMoveRevisionRef.current) setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repository.id ? repository : item) }))
      } catch {
        // 文件监听是后台状态同步；手动刷新仍负责向用户展示错误。
      } finally {
        inspecting = false
        if (pending && !disposed) { pending = false; void inspect() }
      }
    }
    const requestInspection = (id: string) => { if (id === repositoryId) void inspect() }
    requestLocalInspectionRef.current = requestInspection
    const unsubscribe = desktop.localGit.onChanged(requestInspection)
    void desktop.localGit.watch(repositoryId).catch(() => {})
    return () => {
      disposed = true
      if (requestLocalInspectionRef.current === requestInspection) requestLocalInspectionRef.current = null
      unsubscribe()
      void desktop.localGit.watch(null).catch(() => {})
    }
  }, [localGitState.activeId, repositorySource])

  useEffect(() => {
    const revision = ++mermaidDiagnosticsRevisionRef.current
    if (documentMode !== 'mermaid') {
      setMermaidDiagnostics([])
      return
    }
    setMermaidDiagnostics([])
    void inspectMermaid(markdown, locale).then((next) => {
      if (mermaidDiagnosticsRevisionRef.current === revision) setMermaidDiagnostics(next)
    })
  }, [documentMode, markdown, locale])

  const diagnostics = useMemo(() => documentMode === 'markdown' ? inspectMarkdown(markdown, locale) : mermaidDiagnostics, [documentMode, locale, markdown, mermaidDiagnostics])
  const repositoryPaths = useMemo(() => Array.from(new Set([
    ...remoteFiles.map((file) => file.path),
    ...cachedFiles.filter((file) => file.status !== 'deleted').map((file) => file.path),
  ])).sort((first, second) => first.localeCompare(second)), [cachedFiles, remoteFiles])
  const repositoryIndexes = useMemo(() => cachedFiles
    .filter((file) => file.status !== 'deleted')
    .map((file) => indexRepositoryNote(file.path, file.path === activeRepoPath ? markdown : file.content)), [activeRepoPath, cachedFiles, markdown])
  const repositoryIndexByPath = useMemo(() => new Map(repositoryIndexes.map((index) => [index.path, index])), [repositoryIndexes])
  const activeRepositoryIndex = activeRepoPath ? repositoryIndexByPath.get(activeRepoPath) : undefined
  const backlinks = useMemo<BacklinkEntry[]>(() => activeRepoPath ? repositoryIndexes.flatMap((index) => index.path !== activeRepoPath ? index.links.flatMap((link) => link.resolution.kind === 'internal' && link.resolution.path === activeRepoPath
    ? [{ sourcePath: index.path, line: link.line, label: link.label }]
    : []) : []) : [], [activeRepoPath, repositoryIndexes])
  const outgoingLinks = useMemo<OutgoingLinkEntry[]>(() => {
    const entries: OutgoingLinkEntry[] = []
    for (const link of activeRepositoryIndex?.links || []) {
      if (link.resolution.kind === 'external') continue
      if (link.resolution.kind === 'invalid') { entries.push({ label: link.label, href: link.href, line: link.line, broken: true, reason: link.resolution.reason }); continue }
      const targetIndex = repositoryIndexByPath.get(link.resolution.path)
      const missingPath = !repositoryPaths.includes(link.resolution.path)
      const missingHeading = Boolean(link.resolution.fragment && targetIndex && !resolveHeading(targetIndex, link.resolution.fragment))
      entries.push({ label: link.label, href: link.href, line: link.line, targetPath: link.resolution.path, broken: missingPath || missingHeading, reason: missingPath ? '目标笔记不存在' : missingHeading ? '目标标题不存在' : undefined })
    }
    return entries
  }, [activeRepositoryIndex, repositoryIndexByPath, repositoryPaths])
  const documentRenderConfig = useMemo(() => buildDocumentRenderConfig(renderedMarkdown, transformer, (html) => DOMPurify.sanitize(html)), [renderedMarkdown])
  const codeFont = documentRenderConfig.font
  const selectedFontFamily = previewFonts[settings.previewFont].family
  const effectiveFontFamily = resolveFontFamily(codeFont.family, selectedFontFamily)
  const effectiveFontSizeCss = codeFont.size || `${settings.previewFontSize}px`
  const effectiveFontWeightCss = codeFont.weight || String(settings.previewWeight)
  const effectiveMarkmapFont = codeFont.shorthand || `${effectiveFontWeightCss} ${effectiveFontSizeCss}/1.35 ${effectiveFontFamily}`
  const effectiveColorFreezeLevel = documentRenderConfig.colorFreezeLevel ?? settings.colorFreezeLevel
  const effectiveShowGrid = documentMode === 'mermaid' ? settings.showGrid : documentRenderConfig.showGrid ?? settings.showGrid
  const effectiveMarkmapNodeStyle: IMarkmapNodeStyle = documentRenderConfig.theme ?? settings.markmapNodeStyle
  const effectiveMarkmapLayout: IMarkmapLayout = documentRenderConfig.layout ?? settings.markmapLayout
  const userPreviewBackground = documentMode === 'mermaid' ? undefined : readUserPreviewBackground(documentRenderConfig.style)
  const activeThemePreset: MarkdownThemeKey = dark ? settings.darkThemePreset : settings.lightThemePreset
  const editorHighlightTheme: MarkdownThemeKey = settings.editorHighlightTheme === 'follow' ? activeThemePreset : settings.editorHighlightTheme
  const previewSchemeDark = documentMode === 'markdown' && (documentRenderConfig.colorScheme === 'light' || documentRenderConfig.colorScheme === 'dark')
    ? documentRenderConfig.colorScheme === 'dark'
    : dark
  const previewThemePreset: MarkdownThemeKey = previewSchemeDark ? settings.darkThemePreset : settings.lightThemePreset
  const previewThemePalette = markdownThemePalette[previewThemePreset]
  const previewThemeBackground = previewSchemeDark ? settings.darkThemeBackground : settings.lightThemeBackground
  const exportBackgroundColor = settings.exportThemePreset === 'follow'
    ? (previewSchemeDark ? darkThemePresets[settings.darkThemePreset].background : lightThemePresets[settings.lightThemePreset].background)
    : settings.exportBackgroundColor
  const previewBackgroundColor = userPreviewBackground || previewThemeBackground
  const previewBackgroundOverride = previewSchemeDark ? settings.darkThemeBackgroundOverride : settings.lightThemeBackgroundOverride
  const previewBackgroundControlsDisabled = Boolean(userPreviewBackground) || !previewBackgroundOverride
  const markdownPreviewBgEditable = documentMode === 'markdown' && Boolean(userPreviewBackground)
  const effectivePreviewBgDisabled = markdownPreviewBgEditable ? false : previewBackgroundControlsDisabled
  const effectivePreviewFontKey: PreviewFont = (() => {
    if (!codeFont.controlsFamily || !codeFont.family) return settings.previewFont
    const raw = codeFont.family.trim().toLowerCase()
    const matched = (Object.entries(previewFonts) as Array<[PreviewFont, { label: string; family: string }]>)
      .find(([key, font]) => key.toLowerCase() === raw || font.family.toLowerCase() === raw || font.family.toLowerCase().includes(raw.replace(/["']/g, '')))
    return matched ? matched[0] : settings.previewFont
  })()
  const effectivePreviewFontSizeNum = (() => {
    const parsed = Number.parseFloat(effectiveFontSizeCss)
    return Number.isFinite(parsed) ? Math.min(28, Math.max(12, Math.round(parsed))) : settings.previewFontSize
  })()
  const effectivePreviewFontWeightNum = (() => {
    const parsed = Number.parseFloat(effectiveFontWeightCss)
    return Number.isFinite(parsed) ? Math.min(700, Math.max(300, Math.round(parsed / 50) * 50)) : settings.previewWeight
  })()
  const previewDarkMode = userPreviewBackground || previewBackgroundOverride ? shouldUseDarkTheme(previewBackgroundColor) : previewSchemeDark
  const configuredPreviewTextColor = cssDeclaration(documentRenderConfig.style, '--markmap-text-color')
  const configuredPreviewCodeBackground = cssDeclaration(documentRenderConfig.style, '--markmap-code-bg')
  const configuredPreviewCodeColor = cssDeclaration(documentRenderConfig.style, '--markmap-code-color')
  const configuredPreviewLinkColor = cssDeclaration(documentRenderConfig.style, '--markmap-a-color')
  const previewTextColor = configuredPreviewTextColor || accessibleColor(previewBackgroundColor, previewThemePalette.foreground || (previewDarkMode ? previewLightText : previewDarkText), 4.5)
  const previewCodeBackground = configuredPreviewCodeBackground || previewThemePalette.codeBackground || codeBackgroundColor(previewBackgroundColor, previewDarkMode)
  const previewCodeColor = configuredPreviewCodeColor || previewTextColor
  const previewLinkColor = configuredPreviewLinkColor || accessibleLinkColor(previewBackgroundColor, previewThemePalette.link || defaultLinkColor)
  const previewCircleOpenBackground = cssDeclaration(documentRenderConfig.style, '--markmap-circle-open-bg') || (previewDarkMode ? '#191c22' : '#ffffff')
  const mermaidPreviewRenderOptions = useMemo<MermaidRenderOptions>(() => ({
    enhancedTheme: settings.mermaidEnhancedTheme,
    verticalTimeline: settings.mermaidVerticalTimeline,
    themeKey: previewThemePreset,
    backgroundColor: previewBackgroundColor,
    fontFamily: selectedFontFamily,
    fontSize: settings.previewFontSize,
    fontWeight: settings.previewWeight,
    timelineWidth: settings.mermaidTimelineWidth,
  }), [previewBackgroundColor, previewThemePreset, selectedFontFamily, settings.mermaidEnhancedTheme, settings.mermaidTimelineWidth, settings.mermaidVerticalTimeline, settings.previewFontSize, settings.previewWeight])
  const documentOwnsBranchColors = Array.isArray(documentRenderConfig.jsonOptions.color) && documentRenderConfig.jsonOptions.color.length > 0
  const exportAutoDarkMode = shouldUseDarkTheme(exportBackgroundColor)
  const exportDarkMode = exportTextTheme === 'auto' ? exportAutoDarkMode : exportTextTheme === 'dark'
  const exportMermaidThemeKey: MarkdownThemeKey = settings.exportThemePreset === 'follow' || settings.exportThemePreset === 'custom' ? previewThemePreset : settings.exportThemePreset
  const exportUsesTransparentBackground = exportFormat === 'png' && exportTransparentBackground
  const effectiveMarkmapOptions = useMemo<Partial<IMarkmapOptions>>(() => deriveOptions({
    ...documentRenderConfig.jsonOptions,
    colorFreezeLevel: effectiveColorFreezeLevel,
    layout: effectiveMarkmapLayout,
  }), [documentRenderConfig.jsonOptions, effectiveColorFreezeLevel, effectiveMarkmapLayout])
  const fontPreviewStyle: React.CSSProperties = codeFont.shorthand
    ? { font: codeFont.shorthand }
    : { fontFamily: effectiveFontFamily, fontSize: effectiveFontSizeCss, fontWeight: effectiveFontWeightCss }
  const updateSettings = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => setSettings((current) => ({ ...current, [key]: value }))
  const changeWorkspaceMode = (mode: WorkspaceMode) => {
    updateSettings('workspaceMode', mode)
    if (mode === 'editor') {
      if (editorView === 'markdown') setEditorView(lastLeftSidebarTabRef.current)
    } else {
      setEditorView('markdown')
    }
  }
  const openExportPanel = (preferredTab?: ExportTab) => {
    setExportError('')
    cancelRepositorySave()
    const nextTab: ExportTab = preferredTab || (documentMode === 'mermaid' ? 'image' : (pureEditorActive || (compactWorkspace && mobilePane === 'editor') ? 'document' : 'image'))
    if (nextTab === 'image' && documentMode === 'markdown' && exportFormat === 'md') setExportFormat('png')
    setExportTab(nextTab)
    setActivePanel('export')
  }
  const updatePreviewBackground = (color: string) => {
    setSettings((current) => ({
      ...current,
      [dark ? 'darkThemeBackgroundOverride' : 'lightThemeBackgroundOverride']: true,
      [dark ? 'darkThemeBackground' : 'lightThemeBackground']: color,
      previewBackgroundColor: color,
    }))
  }
  const updateThemeBackground = (mode: 'light' | 'dark', color: string) => {
    setSettings((current) => ({
      ...current,
      [mode === 'dark' ? 'darkThemeBackgroundOverride' : 'lightThemeBackgroundOverride']: true,
      [mode === 'dark' ? 'darkThemeBackground' : 'lightThemeBackground']: color,
      previewBackgroundColor: (mode === 'dark') === dark ? color : current.previewBackgroundColor,
    }))
  }
  const updateThemeBackgroundOverride = (mode: 'light' | 'dark', enabled: boolean) => {
    setSettings((current) => {
      const isDarkMode = mode === 'dark'
      const backgroundKey = isDarkMode ? 'darkThemeBackground' : 'lightThemeBackground'
      const overrideKey = isDarkMode ? 'darkThemeBackgroundOverride' : 'lightThemeBackgroundOverride'
      const presetBackground = isDarkMode ? darkThemePresets[current.darkThemePreset].background : lightThemePresets[current.lightThemePreset].background
      const background = enabled ? current[backgroundKey] : presetBackground
      return {
        ...current,
        [overrideKey]: enabled,
        [backgroundKey]: background,
        previewBackgroundColor: isDarkMode === dark ? background : current.previewBackgroundColor,
      }
    })
  }
  const updateExportBackground = (color: string, preset: MarkdownThemeKey | null = null) => {
    setSettings((current) => ({
      ...current,
      exportBackgroundColor: color,
      exportThemePreset: preset || 'custom',
    }))
  }
  const isExportPresetActive = (color: string, preset: MarkdownThemeKey | null) => {
    if (exportBackgroundColor.toLowerCase() !== color.toLowerCase()) return false
    if (settings.exportThemePreset === 'follow') return preset === activeThemePreset
    if (settings.exportThemePreset === 'custom') return preset === null
    return settings.exportThemePreset === preset
  }
  const updateThemeMode = (mode: ThemeMode) => {
    const nextDark = resolveThemeDark(mode)
    setDark(nextDark)
    setSettings((current) => ({ ...current, themeMode: mode, previewBackgroundColor: nextDark ? current.darkThemeBackground : current.lightThemeBackground }))
  }
  const toggleThemeMode = () => updateThemeMode(dark ? 'light' : 'dark')
  const updateThemePreset = (mode: 'light' | 'dark', preset: LightThemePreset | DarkThemePreset) => {
    if (mode === 'light' && isLightThemePreset(preset)) {
      const background = lightThemePresets[preset].background
      setDark(false)
      setSettings((current) => ({ ...current, themeMode: 'light', lightThemePreset: preset, lightThemeBackground: current.lightThemeBackgroundOverride ? current.lightThemeBackground : background, previewBackgroundColor: current.lightThemeBackgroundOverride ? current.lightThemeBackground : background }))
    }
    if (mode === 'dark' && isDarkThemePreset(preset)) {
      const background = darkThemePresets[preset].background
      setDark(true)
      setSettings((current) => ({ ...current, themeMode: 'dark', darkThemePreset: preset, darkThemeBackground: current.darkThemeBackgroundOverride ? current.darkThemeBackground : background, previewBackgroundColor: current.darkThemeBackgroundOverride ? current.darkThemeBackground : background }))
    }
  }
  const resetPreferenceSection = (section: PreferenceSection) => {
    setSettings((current) => {
      if (section === 'editor') return {
        ...current,
        editorFontSize: defaultSettings.editorFontSize,
        editorFont: defaultSettings.editorFont,
        editorWeight: defaultSettings.editorWeight,
        visualFontSize: defaultSettings.visualFontSize,
        visualFont: defaultSettings.visualFont,
        visualWeight: defaultSettings.visualWeight,
        repositoryFontSize: defaultSettings.repositoryFontSize,
        repositoryFont: defaultSettings.repositoryFont,
        repositoryWeight: defaultSettings.repositoryWeight,
        agentFontSize: defaultSettings.agentFontSize,
        agentFont: defaultSettings.agentFont,
        agentWeight: defaultSettings.agentWeight,
        editorHighlightTheme: defaultSettings.editorHighlightTheme,
        workspaceMode: defaultSettings.workspaceMode,
      }
      if (section === 'preview') return { ...current, previewNodeNavigation: defaultSettings.previewNodeNavigation, previewFontSize: defaultSettings.previewFontSize, previewFont: defaultSettings.previewFont, previewWeight: defaultSettings.previewWeight, colorFreezeLevel: defaultSettings.colorFreezeLevel, showGrid: defaultSettings.showGrid, previewMermaid: defaultSettings.previewMermaid, markmapNodeStyle: defaultSettings.markmapNodeStyle, markmapLayout: defaultSettings.markmapLayout, mermaidEnhancedTheme: defaultSettings.mermaidEnhancedTheme, mermaidVerticalTimeline: defaultSettings.mermaidVerticalTimeline, mermaidTimelineWidth: defaultSettings.mermaidTimelineWidth }
      if (section === 'appearance') {
        const nextDark = resolveThemeDark(defaultSettings.themeMode)
        return { ...current, themeMode: defaultSettings.themeMode, lightThemePreset: defaultSettings.lightThemePreset, darkThemePreset: defaultSettings.darkThemePreset, lightThemeBackgroundOverride: defaultSettings.lightThemeBackgroundOverride, darkThemeBackgroundOverride: defaultSettings.darkThemeBackgroundOverride, lightThemeBackground: defaultSettings.lightThemeBackground, darkThemeBackground: defaultSettings.darkThemeBackground, previewBackgroundColor: nextDark ? defaultSettings.darkThemeBackground : defaultSettings.lightThemeBackground }
      }
      if (section === 'spelling') return { ...current, editorSpellCheck: defaultSettings.editorSpellCheck, spellCheckLanguage: defaultSettings.spellCheckLanguage, userDictionary: [...defaultSettings.userDictionary] }
      if (section === 'shortcuts') return { ...current, shortcuts: {} }
      return { ...current, autoSave: defaultSettings.autoSave, autoSaveDelay: defaultSettings.autoSaveDelay, startupBehavior: defaultSettings.startupBehavior, repositorySort: defaultSettings.repositorySort, repositorySortDirection: defaultSettings.repositorySortDirection, titleBarBrand: defaultSettings.titleBarBrand, titleBarMaterial: defaultSettings.titleBarMaterial }
    })
    if (section === 'editor') {
      setMarkdownEditorMode('visual')
      savePreferredEditorMode('visual')
      const nextTabs = documentTabsRef.current.map((tab) => tab.id === activeTabId ? { ...tab, editorMode: 'visual' as const } : tab)
      documentTabsRef.current = nextTabs
      setDocumentTabs(nextTabs)
    }
    if (section === 'appearance') setDark(resolveThemeDark(defaultSettings.themeMode))
    if (section === 'shortcuts') { setShortcutEditing(null); setShortcutNotice(''); setShortcutConflictId(null) }
  }
  const addDictionaryWord = (word: string) => {
    const normalized = word.trim()
    if (!normalized) return
    setSettings((current) => ({ ...current, userDictionary: Array.from(new Set([...current.userDictionary, normalized])).slice(0, 500) }))
  }
  const removeDictionaryWord = (word: string) => setSettings((current) => ({ ...current, userDictionary: current.userDictionary.filter((item) => item !== word) }))
  const [dictionaryDraft, setDictionaryDraft] = useState('')
  const [dictionaryNotice, setDictionaryNotice] = useState('')
  const exportUserDictionary = () => {
    const payload = JSON.stringify({ version: 1, words: settings.userDictionary }, null, 2)
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'markmap-plus-plus-user-dictionary.json'
    link.click()
    URL.revokeObjectURL(url)
    setDictionaryNotice(t('用户词典已导出'))
  }
  const importUserDictionary = async (file: File) => {
    try {
      const imported = normalizeUserDictionary(JSON.parse(await file.text()))
      if (!imported) throw new Error('invalid dictionary')
      setSettings((current) => ({ ...current, userDictionary: Array.from(new Set([...current.userDictionary, ...imported])).slice(0, 500) }))
      setDictionaryNotice(`${t('已导入用户词典')} ${imported.length} ${t('个词条。')}`)
    } catch {
      setDictionaryNotice(t('用户词典文件格式无效'))
    }
  }
  const preferenceSectionTitle = t(preferenceSection === 'editor' ? '编辑器' : preferenceSection === 'preview' ? '预览' : preferenceSection === 'appearance' ? '外观' : preferenceSection === 'spelling' ? '拼写' : preferenceSection === 'shortcuts' ? '快捷键' : '全局')
  const selectPreferenceSection = (section: PreferenceSection) => {
    setPreferenceSection(section)
    setMobilePreferenceNavOpen(false)
  }
  const openPreferencesPanel = useCallback((section: PreferenceSection = 'global') => {
    setPreferenceSection(section)
    setMobilePreferenceNavOpen(false)
    setActivePanel('preferences')
  }, [])
  const openHelpPanel = () => { setHelpTipIndex(0); setActivePanel('help') }
  const openAboutPanel = () => setActivePanel('about')
  const toggleDesktopMenu = () => setDesktopMenuOpen((value) => {
    if (value) setDesktopMenuLanguageOpen(false)
    return !value
  })
  const openExternalLink = (url: string) => {
    const api = desktopApi()
    if (api) {
      void api.openExternal(url).catch(() => setLinkNotice(t('无法打开外部链接')))
      return
    }
    window.open(url, '_blank', 'noopener,noreferrer')
  }
  const moveHelpTip = (direction: number) => setHelpTipIndex((current) => (current + direction + HELP_TIP_COUNT) % HELP_TIP_COUNT)
  const startHelpSwipe = (event: React.TouchEvent<HTMLElement>) => {
    const touch = event.touches[0]
    if (touch) helpTouchStartRef.current = { x: touch.clientX, y: touch.clientY }
  }
  const endHelpSwipe = (event: React.TouchEvent<HTMLElement>) => {
    const start = helpTouchStartRef.current
    helpTouchStartRef.current = null
    const touch = event.changedTouches[0]
    if (!start || !touch) return
    const deltaX = touch.clientX - start.x
    const deltaY = touch.clientY - start.y
    if (Math.abs(deltaX) < 42 || Math.abs(deltaX) < Math.abs(deltaY)) return
    moveHelpTip(deltaX < 0 ? 1 : -1)
  }

  const displayDocumentTab = useCallback((tab: DocumentTab) => {
    historyRef.current = []
    redoHistoryRef.current = []
    lastEditRef.current = { source: '', time: 0 }
    markdownRef.current = tab.content
    setCanUndo(false)
    setCanRedo(false)
    setMermaidViewer(null)
    setSelectionMenu(null)
    setMobileSelection(null)
    setLinkPickerSelection(null)
    setMarkdown(tab.content)
    setRenderedMarkdown(tab.content)
    setFileName(tab.name)
    setMarkdownEditorMode(tab.editorMode)
    setActiveRepoPath(tab.repositoryPath)
    setActiveLocalFile(tab.localRepositoryId && tab.localPath ? { repositoryId: tab.localRepositoryId, path: tab.localPath } : null)
    setSaveState('saved')
    setMobileTabsOpen(false)
  }, [])

  const displayNoOpenDocument = useCallback(() => {
    historyRef.current = []
    redoHistoryRef.current = []
    lastEditRef.current = { source: '', time: 0 }
    markdownRef.current = ''
    setMermaidViewer(null)
    setSelectionMenu(null)
    setMobileSelection(null)
    setLinkPickerSelection(null)
    setMarkdown('')
    setRenderedMarkdown('')
    setFileName('')
    setMarkdownEditorMode('source')
    setActiveRepoPath(null)
    setActiveLocalFile(null)
    setCanUndo(false)
    setCanRedo(false)
    setSaveState('saved')
    setMobileTabsOpen(false)
  }, [])

  const persistActiveDocumentTab = useCallback(() => {
    const nextTabs = documentTabsRef.current.map((tab) => tab.id === activeTabId
      ? { ...tab, name: fileName, content: markdownRef.current, editorMode: markdownEditorMode, repositoryPath: activeRepoPath, localRepositoryId: activeLocalFile?.repositoryId || null, localPath: activeLocalFile?.path || null }
      : tab)
    documentTabsRef.current = nextTabs
    setDocumentTabs(nextTabs)
    return nextTabs
  }, [activeLocalFile, activeRepoPath, activeTabId, fileName, markdownEditorMode])

  const markActiveDocumentSaved = useCallback((content: string) => {
    const nextTabs = documentTabsRef.current.map((tab) => tab.id === activeTabId ? { ...tab, content, savedContent: content } : tab)
    documentTabsRef.current = nextTabs
    setDocumentTabs(nextTabs)
  }, [activeTabId])

  const markDocumentSaved = useCallback((tabId: string, content: string) => {
    const nextTabs = documentTabsRef.current.map((tab) => tab.id === tabId ? { ...tab, content, savedContent: content } : tab)
    documentTabsRef.current = nextTabs
    setDocumentTabs(nextTabs)
  }, [])

  const openDocumentTab = useCallback((name: string, content: string, sourceKey?: string, repositoryPath: string | null = null, localRepositoryId: string | null = null, localPath: string | null = null, persistence: Partial<DocumentTabPersistence> = {}) => {
    const savedTabs = persistActiveDocumentTab()
    const existing = sourceKey ? savedTabs.find((tab) => tab.sourceKey === sourceKey) : undefined
    const tab = existing
      ? { ...existing, name, content, repositoryPath, localRepositoryId, localPath, ...persistence }
      : createDocumentTab(name, content, sourceKey, repositoryPath, localRepositoryId, localPath, persistence)
    const nextTabs = existing ? savedTabs.map((item) => item.id === tab.id ? tab : item) : [...savedTabs, tab]
    documentTabsRef.current = nextTabs
    setDocumentTabs(nextTabs)
    setActiveTabId(tab.id)
    displayDocumentTab(tab)
  }, [displayDocumentTab, persistActiveDocumentTab])

  const activateDocumentTab = useCallback((tabId: string) => {
    if (tabId === activeTabId) { setMobileTabsOpen(false); return }
    const savedTabs = persistActiveDocumentTab()
    const tab = savedTabs.find((item) => item.id === tabId)
    if (!tab) return
    setActiveTabId(tab.id)
    displayDocumentTab(tab)
  }, [activeTabId, displayDocumentTab, persistActiveDocumentTab])

  useEffect(() => {
    const timers = closingTimersRef.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const closeDocumentTab = useCallback((tabId: string, discardUnsaved = false) => {
    if (closingTimersRef.current.has(tabId)) return
    const savedTabs = persistActiveDocumentTab()
    const closingIndex = savedTabs.findIndex((tab) => tab.id === tabId)
    if (closingIndex < 0) return
    const closing = savedTabs[closingIndex]
    if (closing && tabHasUnsavedChanges(closing) && !discardUnsaved) {
      if (closing.localRepositoryId && closing.localPath) {
        const desktop = desktopApi()
        if (desktop) {
          setLocalGitBusy(true)
          void desktop.localGit.write(closing.localRepositoryId, closing.localPath, closing.content).then((result) => {
            setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === result.repository.id ? result.repository : item) }))
            markDocumentSaved(closing.id, closing.content)
            closeDocumentTab(closing.id, true)
          }).catch((error) => setLocalGitError(error instanceof Error ? error.message : '自动保存本地 Markdown 失败')).finally(() => setLocalGitBusy(false))
          return
        }
      }
      setPendingCloseTabId(tabId)
      setPendingCloseError('')
      return
    }
    const remainingVisible = savedTabs.filter((tab) => tab.id !== tabId && !closingTimersRef.current.has(tab.id))
    if (tabId === activeTabId) {
      if (!remainingVisible.length) {
        setActiveTabId('')
        displayNoOpenDocument()
      } else {
        const nextIndex = Math.min(
          Math.max(0, savedTabs.slice(0, closingIndex).filter((tab) => !closingTimersRef.current.has(tab.id)).length),
          remainingVisible.length - 1,
        )
        const nextTab = remainingVisible[nextIndex]
        setActiveTabId(nextTab.id)
        displayDocumentTab(nextTab)
      }
    }
    const skipAnimation =
      typeof window === 'undefined' ||
      window.innerWidth <= 720 ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (skipAnimation) {
      const nextTabs = savedTabs.filter((tab) => tab.id !== tabId)
      documentTabsRef.current = nextTabs
      setDocumentTabs(nextTabs)
      return
    }
    setClosingTabIds((current) => (current.includes(tabId) ? current : [...current, tabId]))
    const timer = window.setTimeout(() => {
      closingTimersRef.current.delete(tabId)
      const nextTabs = documentTabsRef.current.filter((tab) => tab.id !== tabId)
      documentTabsRef.current = nextTabs
      setDocumentTabs(nextTabs)
      setClosingTabIds((current) => current.filter((id) => id !== tabId))
    }, 160)
    closingTimersRef.current.set(tabId, timer)
  }, [activeTabId, displayDocumentTab, displayNoOpenDocument, markDocumentSaved, persistActiveDocumentTab])

  const savePendingDocumentAndClose = useCallback(async () => {
    const tab = documentTabsRef.current.find((item) => item.id === pendingCloseTabId)
    if (!tab) { setPendingCloseTabId(null); return }
    setPendingCloseBusy(true); setPendingCloseError('')
    try {
      const desktop = desktopApi()
      if (tab.localRepositoryId && tab.localPath) {
        if (!desktop) throw new Error('请在桌面应用中保存本地 Git 文件')
        const result = await desktop.localGit.write(tab.localRepositoryId, tab.localPath, tab.content)
        setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === result.repository.id ? result.repository : item) }))
      } else if (tab.desktopFileId) {
        if (!desktop) throw new Error('文件授权已失效，请重新打开')
        await desktop.saveOpenedMarkdown(tab.desktopFileId, tab.content)
      } else {
        const mode = documentModeForName(tab.name)
        const result = await saveBlob(new Blob([tab.content], { type: documentMimeType(mode) }), documentNameForMode(tab.name, mode))
        if (result.canceled) return
      }
      const nextTabs = documentTabsRef.current.map((item) => item.id === tab.id ? { ...item, savedContent: item.content } : item)
      documentTabsRef.current = nextTabs
      setDocumentTabs(nextTabs)
      setPendingCloseTabId(null)
      closeDocumentTab(tab.id, true)
    } catch (error) { setPendingCloseError(error instanceof Error ? error.message : '保存文件失败') }
    finally { setPendingCloseBusy(false) }
  }, [closeDocumentTab, pendingCloseTabId])

  const createBlankDocumentTab = useCallback(() => {
    openDocumentTab('未命名.md', '# 新思维导图\n\n- 开始输入内容\n', undefined, null, null, null, { savedContent: null })
  }, [openDocumentTab])

  const createMermaidDocumentTab = () => {
    openDocumentTab(t('未命名.mmd'), newMermaidSource, undefined, null, null, null, { savedContent: null })
    setEditorView('markdown')
    setEditorCollapsed(false)
    setMobilePane('editor')
  }

  const updateDocumentTabScrollState = useCallback(() => {
    const scroller = documentTabsScrollRef.current
    if (!scroller) return
    const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth)
    const next = { overflow: maxScroll > 2, canBack: scroller.scrollLeft > 2, canForward: scroller.scrollLeft < maxScroll - 2 }
    setTabScrollState((current) => current.overflow === next.overflow && current.canBack === next.canBack && current.canForward === next.canForward ? current : next)
  }, [])

  const scrollDocumentTabs = useCallback((direction: -1 | 1) => {
    const scroller = documentTabsScrollRef.current
    if (!scroller) return
    scroller.scrollBy({ left: direction * Math.max(180, scroller.clientWidth * .68), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [])

  const startDocumentTabDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>, tabId: string) => {
    if (event.button !== 0 || tabDragRef.current) return
    const tab = event.currentTarget.closest<HTMLElement>('.document-tab')
    const scroller = documentTabsScrollRef.current
    if (!tab || !scroller) return
    const rect = tab.getBoundingClientRect()
    tabDragRef.current = { id: tabId, pointerId: event.pointerId, grabOffset: event.clientX - rect.left, pointerX: event.clientX, startX: event.clientX, startScrollLeft: scroller.scrollLeft, originIndex: documentTabsRef.current.findIndex((item) => item.id === tabId), tabStride: rect.width + 2, dragging: false }
  }, [])

  useEffect(() => {
    const positionDraggedTab = () => {
      const drag = tabDragRef.current
      if (!drag?.dragging) return
      const element = Array.from(document.querySelectorAll<HTMLElement>('.document-tab')).find((tab) => tab.dataset.tabId === drag.id)
      if (!element) return
      const rect = element.getBoundingClientRect()
      const currentTranslate = Number(element.dataset.dragTranslate || 0)
      const layoutLeft = rect.left - currentTranslate
      const translate = drag.pointerX - drag.grabOffset - layoutLeft
      element.dataset.dragTranslate = String(translate)
      element.style.transform = `translate3d(${translate}px, -2px, 0) scale(1.015)`
    }
    const finishDrag = (event: PointerEvent) => {
      const drag = tabDragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      const element = Array.from(document.querySelectorAll<HTMLElement>('.document-tab')).find((tab) => tab.dataset.tabId === drag.id)
      if (element) { element.style.transform = ''; delete element.dataset.dragTranslate }
      if (drag.dragging) {
        suppressTabClickRef.current = drag.id
        window.setTimeout(() => { if (suppressTabClickRef.current === drag.id) suppressTabClickRef.current = null }, 0)
      }
      document.body.classList.remove('document-tab-dragging')
      tabDragRef.current = null
      setDraggingTabId(null)
      updateDocumentTabScrollState()
    }
    const moveDrag = (event: PointerEvent) => {
      const drag = tabDragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      drag.pointerX = event.clientX
      if (!drag.dragging && Math.abs(event.clientX - drag.startX) < 5) return
      if (!drag.dragging) { drag.dragging = true; setDraggingTabId(drag.id); document.body.classList.add('document-tab-dragging') }
      event.preventDefault()
      const scroller = documentTabsScrollRef.current
      if (!scroller) return
      const scrollerRect = scroller.getBoundingClientRect()
      if (event.clientX < scrollerRect.left + 42) scroller.scrollBy({ left: -18 })
      else if (event.clientX > scrollerRect.right - 42) scroller.scrollBy({ left: 18 })
      const currentTabs = documentTabsRef.current
      const currentIndex = currentTabs.findIndex((tab) => tab.id === drag.id)
      const slotDelta = Math.round((event.clientX + scroller.scrollLeft - drag.startX - drag.startScrollLeft) / drag.tabStride)
      const targetIndex = Math.max(0, Math.min(currentTabs.length - 1, drag.originIndex + slotDelta))
      if (currentIndex >= 0 && targetIndex !== currentIndex) {
        const dragged = currentTabs[currentIndex]
        const nextTabs = currentTabs.filter((tab) => tab.id !== drag.id)
        nextTabs.splice(targetIndex, 0, dragged)
        documentTabsRef.current = nextTabs
        setDocumentTabs(nextTabs)
      }
      window.requestAnimationFrame(positionDraggedTab)
      updateDocumentTabScrollState()
    }
    window.addEventListener('pointermove', moveDrag, { passive: false })
    window.addEventListener('pointerup', finishDrag)
    window.addEventListener('pointercancel', finishDrag)
    return () => {
      window.removeEventListener('pointermove', moveDrag)
      window.removeEventListener('pointerup', finishDrag)
      window.removeEventListener('pointercancel', finishDrag)
      document.body.classList.remove('document-tab-dragging')
    }
  }, [updateDocumentTabScrollState])

  useLayoutEffect(() => {
    const scroller = documentTabsScrollRef.current
    if (!scroller) return
    const nextLayout = new Map<string, number>()
    for (const tab of scroller.querySelectorAll<HTMLElement>('.document-tab')) {
      const id = tab.dataset.tabId
      if (!id) continue
      const left = tab.getBoundingClientRect().left - Number(tab.dataset.dragTranslate || 0)
      nextLayout.set(id, left)
      const previousLeft = tabLayoutRef.current.get(id)
      if (previousLeft !== undefined && id !== draggingTabId) {
        const delta = previousLeft - left
        if (Math.abs(delta) > .5 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) tab.animate([{ transform: `translate3d(${delta}px, 0, 0)` }, { transform: 'translate3d(0, 0, 0)' }], { duration: 190, easing: 'cubic-bezier(.2,.8,.2,1)' })
      }
    }
    tabLayoutRef.current = nextLayout
    window.requestAnimationFrame(updateDocumentTabScrollState)
  }, [documentTabs, draggingTabId, updateDocumentTabScrollState])

  useEffect(() => {
    const scroller = documentTabsScrollRef.current
    if (!scroller) return
    const update = () => updateDocumentTabScrollState()
    scroller.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(scroller)
    update()
    return () => { scroller.removeEventListener('scroll', update); observer?.disconnect() }
  }, [updateDocumentTabScrollState])

  useEffect(() => {
    if (tabDragRef.current) return
    const scroller = documentTabsScrollRef.current
    const active = Array.from(scroller?.querySelectorAll<HTMLElement>('.document-tab') || []).find((tab) => tab.dataset.tabId === activeTabId)
    active?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' })
  }, [activeTabId])

  const updateMarkdown = useCallback((value: string, source = 'editor') => {
    const current = markdownRef.current
    if (value === current) return
    const now = Date.now()
    const groupedTyping = (source === 'editor' || source === 'frontmatter-setting') && lastEditRef.current.source === source && now - lastEditRef.current.time < 700
    if (!groupedTyping) {
      historyRef.current = [...historyRef.current.slice(-49), current]
      redoHistoryRef.current = []
      setCanUndo(true)
      setCanRedo(false)
    }
    lastEditRef.current = { source, time: now }
    markdownRef.current = value
    setSaveState('saving')
    setMarkdown(value)
  }, [])
  const updateFrontmatterOption = useCallback((key: FrontmatterEditableKey, value: string | number | boolean) => {
    const next = patchMarkdownFrontmatterOption(markdownRef.current, key, value)
    updateMarkdown(next, 'frontmatter-setting')
    setRenderedMarkdown(next)
  }, [updateMarkdown])
  const updateFrontmatterStyleBackground = useCallback((color: string) => {
    const next = patchMarkdownFrontmatterStyleBackground(markdownRef.current, color)
    updateMarkdown(next, 'frontmatter-setting')
    setRenderedMarkdown(next)
  }, [updateMarkdown])
  const changeDocumentEditorMode = useCallback((mode: DocumentEditorMode) => {
    if (mode === 'visual' && documentMode !== 'markdown') return
    if (mode === documentEditorMode) return
    savePreferredEditorMode(mode)
    setSelectionMenu(null)
    setMobileSelection(null)
    setLinkPickerSelection(null)
    setMarkdownEditorMode(mode)
    const nextTabs = documentTabsRef.current.map((tab) => tab.id === activeTabId ? { ...tab, editorMode: mode } : tab)
    documentTabsRef.current = nextTabs
    setDocumentTabs(nextTabs)
  }, [activeTabId, documentEditorMode, documentMode])
  const revealEditorPosition = useCallback((line: number, text?: string) => {
    if (documentMode !== 'markdown') return
    const needsLayout = editorCollapsed || editorView !== 'markdown' || mobilePane === 'preview'
    if (editorView !== 'markdown') setEditorView('markdown')
    if (editorCollapsed) setEditorCollapsed(false)
    if (mobilePane === 'preview') setMobilePane('editor')
    const reveal = () => {
      if (documentEditorMode === 'visual') visualMarkdownEditorRef.current?.revealLine(line, text)
      else markdownEditorRef.current?.revealLine(line)
    }
    window.setTimeout(reveal, needsLayout ? 240 : 0)
  }, [documentEditorMode, documentMode, editorCollapsed, editorView, mobilePane])
  const applyOpenedMarkdown = useCallback((name: string, content: string, sourceKey?: string, persistence: Partial<DocumentTabPersistence> = {}) => {
    openDocumentTab(name, content, sourceKey, null, null, null, persistence)
  }, [openDocumentTab])

  useEffect(() => desktopApi()?.onOpenedMarkdown((file) => applyOpenedMarkdown(file.name, file.content, `desktop:${file.id}`, { desktopFileId: file.id, desktopPath: file.path, savedContent: file.content })), [applyOpenedMarkdown])


  const applyAgentChange = useCallback(async (path: string, content: string, expected: string, branch?: string): Promise<AgentMutationResult> => {
    if (branch !== githubConfig?.branch || repositoryCommitRef) return { ok: false, error: '目标分支已切换或正在查看历史版本。' }
    const current = cachedFilesRef.current
    const file = current.find((item) => item.path === path && item.status !== 'deleted')
    if (!file) return { ok: false, error: `尚未读取 ${path}，请先将该笔记加载到本地。` }
    if (file.content !== expected || (activeRepoPath === path && markdownRef.current !== expected)) return { ok: false, error: '原文已变化，请重新生成 Diff。' }
    const next = {
      ...file,
      content,
      status: (file.status === 'added' ? 'added' : file.originalPath !== file.path ? 'renamed' : content === file.baseContent ? 'clean' : 'modified') as CachedMarkdownFile['status'],
      updatedAt: Date.now(),
    }
    try {
      await putCachedFile(next)
      const updated = current.map((item) => item.id === next.id ? next : item)
      cachedFilesRef.current = updated
      setCachedFiles(updated)
      if (activeRepoPath === path) updateMarkdown(content, 'agent')
      return { ok: true }
    } catch {
      const error = '本地缓存写入失败'
      setGithubError(error)
      return { ok: false, error }
    }
  }, [activeRepoPath, githubConfig?.branch, repositoryCommitRef, updateMarkdown])

  const createAgentFile = useCallback(async (path: string, content: string, branch?: string): Promise<AgentMutationResult> => {
    if ((branch !== undefined && branch !== githubConfig?.branch) || repositoryCommitRef) return { ok: false, error: '目标分支已切换或正在查看历史版本。' }
    if (!githubConfig || !remoteHead) {
      const error = '请先绑定并刷新 GitHub 仓库'
      setGithubError(error)
      return { ok: false, error }
    }
    const occupied = cachedFilesRef.current.some((file) => file.path === path) || remoteFiles.some((file) => file.path === path)
    if (!validRepositoryPath(path) || !/\.md$/i.test(path) || occupied) {
      const error = occupied ? '该笔记文件已存在' : 'AI 提议的文件路径无效'
      setGithubError(error)
      return { ok: false, error }
    }
    const file: CachedMarkdownFile = { id: `${repoKeyOf(githubConfig)}:${path}`, repoKey: repoKeyOf(githubConfig), path, originalPath: path, content, baseContent: '', baseSha: '', baseCommit: remoteHead, status: 'added', updatedAt: Date.now() }
    try {
      await putCachedFile(file)
      const updated = [...cachedFilesRef.current, file].sort((first, second) => first.path.localeCompare(second.path))
      cachedFilesRef.current = updated
      setCachedFiles(updated)
      return { ok: true }
    } catch {
      const error = '本地缓存写入失败'
      setGithubError(error)
      return { ok: false, error }
    }
  }, [githubConfig, remoteFiles, remoteHead, repositoryCommitRef])
  const syncFromMap = useCallback(() => {
    const data = mmRef.current?.getData(true)
    if (data) updateMarkdown(toMarkdown(data), 'map')
  }, [updateMarkdown])
  const viewOptions = useCallback((codeOptions: Partial<IMarkmapOptions>, backgroundColor?: string, preserveDocumentColors = false): Partial<IMarkmapOptions> => {
    const baseColor = codeOptions.color || defaultOptions.color
    const color = backgroundColor && !preserveDocumentColors
      ? (node: Parameters<IMarkmapOptions['color']>[0]) => accessibleBranchColor(backgroundColor, baseColor(node))
      : baseColor
    const baseOptions: Partial<IMarkmapOptions> = {
      ...defaultOptions,
      autoFit: false,
      editable: true,
      addable: true,
      deletable: true,
      collapseOnHover: false,
      hoverBorder: true,
      clickBorder: true,
      duration: 340,
      inputPlaceholder: '输入节点内容',
      onNodeEdit: syncFromMap,
      onNodeAdd: syncFromMap,
      ...codeOptions,
      color,
    }
    const activeNodeStyle: IMarkmapNodeStyle = codeOptions.nodeStyle ?? effectiveMarkmapNodeStyle
    if (!backgroundColor) return { ...baseOptions, nodeStyle: activeNodeStyle }
    return {
      ...baseOptions,
      ...createNodeStyleOptions({
        nodeStyle: activeNodeStyle,
        themeKey: previewThemePreset,
        backgroundColor,
        textColor: previewTextColor,
        branchColor: color,
        preserveDocumentColors,
      }),
      ...codeOptions,
      nodeStyle: activeNodeStyle,
      color: activeNodeStyle === 'minimal' && !preserveDocumentColors
        ? createNodeStyleOptions({
            nodeStyle: 'minimal',
            themeKey: previewThemePreset,
            backgroundColor,
            textColor: previewTextColor,
            branchColor: color,
            preserveDocumentColors,
          }).color || color
        : color,
    }
  }, [effectiveMarkmapNodeStyle, previewTextColor, previewThemePreset, syncFromMap])

  const undoLastChange = useCallback(() => {
    const previous = historyRef.current.pop()
    if (previous === undefined) return
    redoHistoryRef.current = [...redoHistoryRef.current.slice(-49), markdownRef.current]
    lastEditRef.current = { source: '', time: 0 }
    markdownRef.current = previous
    setMarkdown(previous)
    setRenderedMarkdown(previous)
    setSaveState('saving')
    setCanUndo(historyRef.current.length > 0)
    setCanRedo(true)
  }, [])

  const redoLastChange = useCallback(() => {
    const next = redoHistoryRef.current.pop()
    if (next === undefined) return
    historyRef.current = [...historyRef.current.slice(-49), markdownRef.current]
    lastEditRef.current = { source: '', time: 0 }
    markdownRef.current = next
    setMarkdown(next)
    setRenderedMarkdown(next)
    setSaveState('saving')
    setCanUndo(true)
    setCanRedo(redoHistoryRef.current.length > 0)
  }, [])

  const runEditorCommand = useCallback(async (command: EditorCommand) => {
    const activeElement = document.activeElement
    const isTextControl = activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement
    if (isTextControl) {
      activeElement.focus()
      if (command === 'paste' && !document.execCommand('paste')) {
        try {
          const text = await navigator.clipboard.readText()
          if (text) document.execCommand('insertText', false, text)
        } catch { /* Clipboard access may be unavailable in the browser. */ }
      } else {
        document.execCommand(command)
      }
      return
    }
    if (editorView === 'markdown') {
      if (documentEditorMode === 'visual') await visualMarkdownEditorRef.current?.executeCommand(command)
      else await markdownEditorRef.current?.executeCommand(command)
      return
    }
    if (command === 'paste' && !document.execCommand('paste')) {
      try {
        const text = await navigator.clipboard.readText()
        if (text) document.execCommand('insertText', false, text)
      } catch { /* Clipboard access may be unavailable in the browser. */ }
      return
    }
    document.execCommand(command)
  }, [documentEditorMode, editorView])

  const activateCachedFile = useCallback((file: CachedMarkdownFile) => {
    const repositoryKey = githubConfig ? repoKeyOf(githubConfig) : 'github'
    openDocumentTab(file.path, file.content, `repository:${repositoryKey}:${file.path}`, file.path)
  }, [githubConfig, openDocumentTab])

  useEffect(() => {
    const session = desktopWorkspaceSessionRef.current
    if (desktopWorkspaceRestoredRef.current || session?.repositorySource !== 'remote') return
    if (!session.remotePath) { desktopWorkspaceRestoredRef.current = true; return }
    const file = cachedFiles.find((item) => item.path === session.remotePath && item.status !== 'deleted')
    if (!file) return
    desktopWorkspaceRestoredRef.current = true
    activateCachedFile(file)
  }, [activateCachedFile, cachedFiles])

  const activateHistoricalFile = useCallback((content: string, path: string, commitSha: string) => {
    const repositoryKey = githubConfig ? repoKeyOf(githubConfig) : 'github'
    openDocumentTab(historicalFileName(path, commitSha), content, `history:${repositoryKey}:${commitSha}:${path}`)
  }, [githubConfig, openDocumentTab])

  const refreshCachedFiles = useCallback(async (config: GitHubConfig) => {
    const files = await listCachedFiles(repoKeyOf(config))
    setCachedFiles(files)
    return files
  }, [])

  const refreshRepository = useCallback(async (config: GitHubConfig) => {
    const result = await listRemoteMarkdown(config)
    setRemoteHead(result.head)
    setRemoteFiles(result.files)
    await refreshCachedFiles(config)
    return result
  }, [refreshCachedFiles])

  const loadAllRepositoryNotes = useCallback(async () => {
    if (!githubConfig) { setGithubError('请先绑定 GitHub 仓库'); return }
    const existing = new Map(cachedFiles.map((file) => [file.path, file]))
    const pending = remoteFiles.filter((remote) => {
      const file = existing.get(remote.path)
      return !file || (file.status === 'clean' && file.baseSha !== remote.sha)
    })
    if (!pending.length) return
    setGithubBusyAction('load-repository'); setGithubError('')
    try {
      const downloaded: CachedMarkdownFile[] = []
      for (const remote of pending) {
        const file = await downloadMarkdown(githubConfig, remote, remoteHead)
        await putCachedFile(file)
        downloaded.push(file)
      }
      setCachedFiles((current) => [...current.filter((file) => !downloaded.some((item) => item.id === file.id)), ...downloaded].sort((a, b) => a.path.localeCompare(b.path)))
      setGithubNotice(`已读取 ${downloaded.length} 个 Markdown 文件，AI 现在可编辑整个仓库。`)
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '读取仓库笔记失败')
    } finally { setGithubBusyAction(null) }
  }, [cachedFiles, githubConfig, remoteFiles, remoteHead])

  const getAgentGitContext = useCallback(async (paths: string[]) => {
    if (!githubConfig) return ''
    try {
      const [commits, fileCommits] = await Promise.all([
        listRepositoryCommits(githubConfig),
        paths[0] ? listFileCommits(githubConfig, paths[0]) : Promise.resolve([]),
      ])
      const repositoryHistory = commits.slice(0, 12).map((commit) => `${commit.sha.slice(0, 7)} | ${commit.author} | ${formatCommitDate(commit.date)} | ${commit.message.split('\n')[0]}`).join('\n')
      const fileHistory = fileCommits.slice(0, 12).map((commit) => `${commit.sha.slice(0, 7)} | ${commit.author} | ${formatCommitDate(commit.date)} | ${commit.message.split('\n')[0]}`).join('\n')
      return `当前分支最近提交：\n${repositoryHistory || '无'}${paths[0] ? `\n\n文件 ${paths[0]} 的提交：\n${fileHistory || '无'}` : ''}`
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '读取 Git 历史失败')
      return ''
    }
  }, [githubConfig])

  const switchRemoteRepository = async (profileId: string, targetView: EditorView = 'repository') => {
    const profile = githubProfiles.find((item) => item.id === profileId)
    if (!profile || repositoryProfileId(githubConfig || profile.config) === profileId) return
    setGithubBusyAction('load-repository'); setGithubError(''); setGithubNotice('')
    try {
      saveGitHubConfig(profile.config)
      setGithubConfig(profile.config)
      setActiveRepoPath(null)
      setRepositoryCommitRef(null)
      await refreshRepository(profile.config)
      setRepositorySource('remote')
      setEditorView(targetView)
      setActivePanel(null)
      setGithubNotice(`已切换到 ${profile.config.owner}/${profile.config.repo}`)
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '切换远程仓库失败')
    } finally { setGithubBusyAction(null) }
  }

  const completeWizardConnection = async (config: RemoteRepositoryConfig, account?: RemoteUser) => {
    setGithubBusyAction('bind'); setGithubError(''); setGithubNotice('')
    try {
      const sameRepoCache = githubConfig ? sharesSameRepositoryCache({
        provider: githubConfig.provider || 'github',
        owner: githubConfig.owner,
        repo: githubConfig.repo,
        branch: githubConfig.branch,
        token: githubConfig.token,
        authMethod: githubConfig.authMethod || 'pat',
      }, config) : false
      const oldRepoKey = sameRepoCache && githubConfig ? repoKeyOf(githubConfig) : null
      const oldProfileId = sameRepoCache && githubConfig ? repositoryProfileId(githubConfig) : null
      const normalized: GitHubConfig = { ...config }
      const newRepoKey = repoKeyOf(normalized)
      if (sameRepoCache && oldRepoKey && oldRepoKey !== newRepoKey) {
        const existingCached = await listCachedFiles(oldRepoKey)
        const migratedFiles: CachedMarkdownFile[] = []
        for (const file of existingCached) {
          const migrated: CachedMarkdownFile = {
            ...file,
            id: `${newRepoKey}:${file.path}`,
            repoKey: newRepoKey,
          }
          await putCachedFile(migrated)
          await removeCachedFile(file.id)
          migratedFiles.push(migrated)
        }
        if (migratedFiles.length) setCachedFiles(migratedFiles)
        const oldFolders = loadVirtualFolders(oldRepoKey)
        if (oldFolders.length) {
          saveVirtualFolders(newRepoKey, oldFolders)
          saveVirtualFolders(oldRepoKey, [])
          setVirtualFolders(oldFolders)
        }
      }
      saveGitHubConfig(normalized)
      const profileId = repositoryProfileId(normalized)
      const profile: GitHubRepositoryProfile = {
        id: profileId,
        config: normalized,
        updatedAt: Date.now(),
        account,
      }
      const nextProfiles = [
        profile,
        ...githubProfiles.filter((item) => item.id !== profileId && (!oldProfileId || item.id !== oldProfileId)),
      ]
      setGithubProfiles(nextProfiles)
      await saveStoredGitHubProfiles(nextProfiles)
      setGithubConfig(normalized)
      setAddingRemoteRepository(false)
      setWizardMode('connect')
      setRepositorySource('remote')
      if (!sameRepoCache) {
        setActiveRepoPath(null)
        setRepositoryCommitRef(null)
        await refreshRepository(normalized)
      }
      const caps = getProviderCapabilities(normalized.provider || 'github')
      setGithubNotice(sameRepoCache
        ? `已切换授权方式，本地缓存与草稿已保留（${caps.label} · ${normalized.owner}/${normalized.repo}）`
        : `已连接 ${caps.label} · ${normalized.owner}/${normalized.repo} · ${normalized.branch}`)
      setEditorView('repository')
      setActivePanel(null)
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '连接仓库失败')
      throw error
    } finally { setGithubBusyAction(null) }
  }

  const removeRemoteRepository = async () => {
    if (!githubConfig) return
    const dirtyCount = cachedFilesRef.current.filter((file) => file.status !== 'clean').length
    if (dirtyCount > 0 && !window.confirm(t(`当前仓库还有 ${dirtyCount} 个未提交的本地修改。移除绑定不会删除本地缓存，但建议先同步或确认继续？`))) {
      return
    }
    const currentId = repositoryProfileId(githubConfig)
    const nextProfiles = githubProfiles.filter((item) => item.id !== currentId)
    setGithubProfiles(nextProfiles)
    await saveStoredGitHubProfiles(nextProfiles)
    cancelRepositorySave()
    setRemoteFiles([]); setRemoteHead(''); setGithubNotice(''); setActiveRepoPath(null)
    const next = nextProfiles[0]
    if (next) await switchRemoteRepository(next.id)
    else { saveGitHubConfig(null); setGithubConfig(null); setEditorView('markdown') }
  }

  const refreshLocalGitState = async () => {
    const desktop = desktopApi()
    if (!desktop) return
    setLocalGitBusy(true); setLocalGitActivity('refresh'); setLocalGitError('')
    try {
      const repositoryId = localGitState.activeId
      if (!repositoryId) setLocalGitState(await desktop.localGit.get())
      else {
        const repository = await desktop.localGit.refresh(repositoryId)
        setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repository.id ? repository : item) }))
      }
    }
    catch (error) { setLocalGitError(error instanceof Error ? error.message : '刷新本地文件夹失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const openLocalGitFolder = async () => {
    const desktop = desktopApi()
    if (!desktop) { setLocalGitError('网页端不能直接打开本地文件夹，请使用桌面应用。'); return }
    setLocalGitBusy(true); setLocalGitActivity('open-folder'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const state = await desktop.localGit.open()
      if (!state) return
      setLocalGitState(state)
      setRepositorySource('local')
      setEditorView('repository')
      setActivePanel(null)
      const opened = state.repositories.find((item) => item.id === state.activeId)
      if (opened?.isGitRepository) setLocalGitNotice('本地 Git 仓库已打开，文档会自动保存。')
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '打开本地文件夹失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const selectLocalRepository = async (id: string, targetView: EditorView = 'repository') => {
    const desktop = desktopApi()
    if (!desktop) return
    setLocalGitBusy(true); setLocalGitError(''); setLocalGitNotice('')
    try {
      setLocalGitState(await desktop.localGit.select(id))
      setRepositorySource('local')
      setEditorView(targetView)
      setActivePanel(null)
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '切换本地文件夹失败') }
    finally { setLocalGitBusy(false) }
  }

  const forgetLocalRepository = async (id: string) => {
    const desktop = desktopApi()
    if (!desktop) return
    setLocalGitBusy(true); setLocalGitError('')
    try {
      setLocalGitState(await desktop.localGit.forget(id))
      if (activeLocalFile?.repositoryId === id) setActiveLocalFile(null)
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '移除本地仓库记录失败') }
    finally { setLocalGitBusy(false) }
  }

  const openLocalRepositoryFile = async (repositoryId: string, path: string) => {
    const desktop = desktopApi()
    if (!desktop) return false
    setLocalGitBusy(true); setLocalGitError(''); setLocalGitNotice('')
    try {
      const file = await desktop.localGit.read(repositoryId, path)
      setLocalAgentContext((current) => ({
        repositoryId,
        files: [...(current.repositoryId === repositoryId ? current.files.filter((item) => item.path !== file.path) : []), { path: file.path, content: file.content, status: 'clean' }].sort((left, right) => left.path.localeCompare(right.path)),
      }))
      openDocumentTab(file.path, file.content, `local-git:${repositoryId}:${file.path}`, null, repositoryId, file.path)
      setRepositorySource('local')
      setActivePanel(null)
      return true
    } catch (error) {
      setLocalGitError(error instanceof Error ? error.message : '读取本地 Markdown 失败')
      return false
    }
    finally { setLocalGitBusy(false) }
  }

  useEffect(() => {
    const desktop = desktopApi()
    const session = desktopWorkspaceSessionRef.current
    if (!desktop || !localGitLoaded || desktopWorkspaceRestoredRef.current || session?.repositorySource !== 'local') return
    const repositoryId = session.localRepositoryId || localGitState.activeId
    const repository = localGitState.repositories.find((item) => item.id === repositoryId)
    desktopWorkspaceRestoredRef.current = true
    if (!repositoryId || !repository) { setEditorView('repository'); return }
    const restore = async () => {
      if (localGitState.activeId !== repositoryId) setLocalGitState(await desktop.localGit.select(repositoryId))
      if (session.localPath && repository.files.some((file) => file.path === session.localPath && file.gitStatus !== 'D')) await openLocalRepositoryFile(repositoryId, session.localPath)
    }
    void restore().catch((error) => { setEditorView('repository'); setLocalGitError(error instanceof Error ? error.message : '无法恢复上次打开的本地工作区') })
  }, [localGitLoaded, localGitState.activeId, localGitState.repositories])

  const replaceLocalRepository = useCallback((repository: DesktopLocalGitState['repositories'][number]) => {
    setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repository.id ? repository : item) }))
  }, [])

  const rewriteOpenLocalPaths = useCallback((repositoryId: string, sourcePath: string, destinationPath: string, kind: 'file' | 'folder') => {
    const rewrite = (path: string) => movedLocalPath(path, sourcePath, destinationPath, kind)
    const nextTabs = documentTabsRef.current.map((tab) => {
      if (tab.localRepositoryId !== repositoryId || !tab.localPath || (kind === 'file' ? tab.localPath !== sourcePath : tab.localPath !== sourcePath && !tab.localPath.startsWith(`${sourcePath}/`))) return tab
      const localPath = rewrite(tab.localPath)
      return { ...tab, name: baseName(localPath), localPath, sourceKey: `local-git:${repositoryId}:${localPath}` }
    })
    documentTabsRef.current = nextTabs
    setDocumentTabs(nextTabs)
    setLocalAgentContext((current) => current.repositoryId !== repositoryId ? current : { ...current, files: current.files.map((file) => file.path === sourcePath || (kind === 'folder' && file.path.startsWith(`${sourcePath}/`)) ? { ...file, path: rewrite(file.path) } : file) })
    if (activeLocalFile?.repositoryId === repositoryId && (activeLocalFile.path === sourcePath || (kind === 'folder' && activeLocalFile.path.startsWith(`${sourcePath}/`)))) {
      const path = rewrite(activeLocalFile.path)
      setActiveLocalFile({ repositoryId, path })
      setFileName(baseName(path))
    }
  }, [activeLocalFile])

  const pasteLocalRepositoryClipboard = async (destinationFolder: string) => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    const repository = localGitState.repositories.find((item) => item.id === repositoryId)
    const clipboard = localRepositoryClipboard
    if (!desktop || !repositoryId || !repository || !clipboard || clipboard.target.type === 'root') return
    if (clipboard.mode === 'cut') {
      if (await moveLocalRepositoryTarget(clipboard.target, destinationFolder)) setLocalRepositoryClipboard(null)
      return
    }
    const occupied = new Set(buildLocalRepositoryRows(repository.files, repository.folders || [], new Set()).map((row) => row.path))
    const extension = clipboard.target.type === 'file' ? clipboard.target.name.match(/(\.(?:md|markdown|mmd|mermaid))$/i)?.[1] || '' : ''
    const stem = extension ? clipboard.target.name.slice(0, -extension.length) : clipboard.target.name
    let destinationName = clipboard.target.name
    let destinationRoot = joinPath(destinationFolder, destinationName)
    for (let index = 1; occupied.has(destinationRoot); index += 1) {
      destinationName = `${stem} 副本${index > 1 ? ` ${index}` : ''}${extension}`
      destinationRoot = joinPath(destinationFolder, destinationName)
    }
    setLocalGitBusy(true); setLocalGitActivity('move'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const sources = clipboard.target.type === 'file'
        ? repository.files.filter((file) => file.path === clipboard.target.path)
        : repository.files.filter((file) => file.path.startsWith(`${clipboard.target.path}/`))
      let nextRepository = repository
      for (const source of sources) {
        if (source.gitStatus === 'D') continue
        const file = await desktop.localGit.read(repositoryId, source.path)
        const destinationPath = clipboard.target.type === 'file' ? destinationRoot : `${destinationRoot}${source.path.slice(clipboard.target.path.length)}`
        nextRepository = (await desktop.localGit.write(repositoryId, destinationPath, file.content)).repository
      }
      replaceLocalRepository(nextRepository)
      setLocalGitNotice(`已复制 ${clipboard.target.name}`)
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '复制本地文件失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const moveLocalTargetToPath = async (target: RepositoryTarget, destinationPath: string, renaming = false) => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId || target.type === 'root' || destinationPath === target.path || localPathMoveRef.current) return false
    const kind = target.type
    const move = { repositoryId, source: target.path, destination: destinationPath, kind }
    const rewrite = (path: string) => movedLocalPath(path, move.source, move.destination, kind)
    localPathMoveRef.current = move
    localMoveRevisionRef.current += 1
    setLocalGitBusy(true); setLocalGitActivity('move'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const pendingWrites = []
      for (const [key, operation] of localAutosaveQueueRef.current) {
        if (!key.startsWith(`${repositoryId}:`)) continue
        const path = key.slice(repositoryId.length + 1)
        if (rewrite(path) !== path) pendingWrites.push(operation)
      }
      await Promise.allSettled(pendingWrites)
      await desktop.localGit.move(repositoryId, move.source, move.destination, kind)
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((repository) => {
        if (repository.id !== repositoryId) return repository
        const files = new Map(repository.files.map((file) => [file.path, file]))
        for (const file of repository.files) {
          const path = rewrite(file.path)
          if (path === file.path || file.gitStatus === 'D') continue
          files.delete(file.path)
          files.set(path, { ...file, path, gitStatus: repository.isGitRepository ? file.gitStatus === '?' || file.gitStatus === 'A' ? file.gitStatus : 'R' : null })
        }
        const folders = Array.from(new Set(repository.folders.map(rewrite)))
        return { ...repository, files: [...files.values()], folders }
      }) }))
      rewriteOpenLocalPaths(repositoryId, move.source, move.destination, kind)
      setLocalCollapsedFolders((current) => {
        const next = new Set([...current].map(rewrite))
        let parent = parentPath(move.destination)
        while (parent) { next.delete(parent); parent = parentPath(parent) }
        return next
      })
      setLocalGitNotice(renaming ? `已重命名为 ${baseName(destinationPath)}` : `已移动 ${target.name}`)
      return true
    } catch (error) {
      setLocalGitError(error instanceof Error ? error.message : renaming ? '重命名失败' : '移动本地文件失败')
      return false
    } finally {
      localPathMoveRef.current = null
      setLocalGitBusy(false); setLocalGitActivity(null)
      setDraggedLocalRepositoryTarget(null); setLocalRepositoryDropFolder(null)
      requestLocalInspectionRef.current?.(repositoryId)
    }
  }

  const moveLocalRepositoryTarget = (target: RepositoryTarget, destinationFolder: string) =>
    moveLocalTargetToPath(target, joinPath(destinationFolder, target.name))

  const dropLocalRepositoryTarget = async (destinationFolder: string) => {
    const target = draggedLocalRepositoryTarget
    const normalized = target ? normalizeRepositoryDropFolder(target, destinationFolder) : null
    if (target && normalized !== null) await moveLocalRepositoryTarget(target, normalized)
    else { setDraggedLocalRepositoryTarget(null); setLocalRepositoryDropFolder(null) }
  }

  const openLocalRepositoryMenu = (event: React.MouseEvent, target: RepositoryTarget) => {
    event.preventDefault(); event.stopPropagation()
    setLocalRepositoryMenu({ x: event.clientX, y: event.clientY, target })
  }

  const startLocalRepositoryRename = (target: RepositoryTarget) => {
    if (target.type === 'root') return
    setRenamingLocalRepositoryTarget(target)
    setLocalRepositoryRenameValue(target.name)
  }

  const finishLocalRepositoryRename = async () => {
    const target = renamingLocalRepositoryTarget
    const name = localRepositoryRenameValue.trim()
    setRenamingLocalRepositoryTarget(null)
    if (!target || target.type === 'root' || !name || name === target.name || name.includes('/') || name.includes('\\')) return
    if (target.type === 'file' && !/\.(md|markdown|mmd|mermaid)$/i.test(name)) { setLocalGitError('文档文件名需要以 .md、.markdown、.mmd 或 .mermaid 结尾'); return }
    await moveLocalTargetToPath(target, joinPath(parentPath(target.path), name), true)
  }

  const removeLocalRepositoryTarget = async (target: RepositoryTarget) => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId || target.type === 'root') return
    if (!window.confirm(t(`确定删除“${target.name}”吗？此操作会修改磁盘中的文件。`))) return
    setLocalGitBusy(true); setLocalGitActivity('remove'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const repository = await desktop.localGit.remove(repositoryId, target.path, target.type)
      replaceLocalRepository(repository)
      setLocalAgentContext((current) => current.repositoryId === repositoryId ? { ...current, files: current.files.filter((file) => file.path !== target.path && (target.type !== 'folder' || !file.path.startsWith(`${target.path}/`))) } : current)
      const removed = (tab: DocumentTab) => tab.localRepositoryId === repositoryId && Boolean(tab.localPath) && (tab.localPath === target.path || (target.type === 'folder' && tab.localPath!.startsWith(`${target.path}/`)))
      const nextTabs = documentTabsRef.current.filter((tab) => !removed(tab))
      documentTabsRef.current = nextTabs; setDocumentTabs(nextTabs)
      if (activeDocumentTab && removed(activeDocumentTab)) {
        const nextTab = nextTabs[0]
        if (nextTab) { setActiveTabId(nextTab.id); displayDocumentTab(nextTab) }
        else { setActiveTabId(''); displayNoOpenDocument() }
      }
      setLocalGitNotice(`已删除 ${target.name}`)
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '删除本地文件失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const reloadLocalRepositoryTabs = async (repositoryId: string, availablePaths: Set<string>) => {
    const desktop = desktopApi()
    if (!desktop) return
    const refreshed = new Map<string, string>()
    const openPaths = new Set(documentTabsRef.current.flatMap((tab) => tab.localRepositoryId === repositoryId && tab.localPath && availablePaths.has(tab.localPath) ? [tab.localPath] : []))
    await Promise.all([...openPaths].map(async (path) => {
      const file = await desktop.localGit.read(repositoryId, path)
      refreshed.set(path, file.content)
    }))
    const nextTabs = documentTabsRef.current
      .filter((tab) => tab.localRepositoryId !== repositoryId || !tab.localPath || availablePaths.has(tab.localPath))
      .map((tab) => tab.localRepositoryId === repositoryId && tab.localPath && refreshed.has(tab.localPath) ? { ...tab, content: refreshed.get(tab.localPath)!, savedContent: refreshed.get(tab.localPath)! } : tab)
    documentTabsRef.current = nextTabs; setDocumentTabs(nextTabs)
    const active = nextTabs.find((tab) => tab.id === activeTabId) || nextTabs[0]
    if (active) {
      if (active.id !== activeTabId) setActiveTabId(active.id)
      displayDocumentTab(active)
    } else {
      setActiveTabId('')
      displayNoOpenDocument()
    }
  }

  const discardLocalRepositoryChanges = async () => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId || !window.confirm(t('放弃所有未提交的 Markdown 修改？其他类型文件不会受到影响。'))) return
    setLocalGitBusy(true); setLocalGitActivity('discard'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const repository = await desktop.localGit.discard(repositoryId)
      replaceLocalRepository(repository)
      await reloadLocalRepositoryTabs(repositoryId, new Set(repository.files.filter((file) => file.gitStatus !== 'D').map((file) => file.path)))
      setLocalGitNotice('已放弃所有未提交的 Markdown 修改')
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '放弃本地修改失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const discardLocalRepositoryFile = async (target: RepositoryTarget) => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId || target.type !== 'file' || !window.confirm(t(`放弃“${target.name}”的未提交修改？`))) return
    const key = `${repositoryId}:${target.path}`
    const timer = localAutosaveTimersRef.current.get(key)
    if (timer) window.clearTimeout(timer)
    localAutosaveTimersRef.current.delete(key)
    localAutosaveRevisionRef.current.set(key, (localAutosaveRevisionRef.current.get(key) || 0) + 1)
    setLocalGitBusy(true); setLocalGitActivity('discard'); setLocalGitError(''); setLocalGitNotice('')
    try {
      await localAutosaveQueueRef.current.get(key)?.catch(() => {})
      const repository = await desktop.localGit.discardFile(repositoryId, target.path)
      replaceLocalRepository(repository)
      await reloadLocalRepositoryTabs(repositoryId, new Set(repository.files.filter((file) => file.gitStatus !== 'D').map((file) => file.path)))
      setLocalGitNotice(`已放弃 ${target.name} 的修改`)
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '放弃文件修改失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const closeLocalRepositoryGraph = () => {
    localGraphRequestRef.current += 1
    setLocalRepositoryGraph(null)
  }

  const openLocalRepositoryGraph = async () => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId) return
    const request = ++localGraphRequestRef.current
    setLocalRepositoryGraph({ repositoryId, branches: [], commits: [], loading: true, error: '' }); setLocalRepositoryGraphBranchesOpen(false)
    try {
      const graph = await desktop.localGit.graph(repositoryId)
      if (localGraphRequestRef.current === request) setLocalRepositoryGraph({ ...graph, repositoryId, loading: false, error: '' })
    } catch (error) {
      if (localGraphRequestRef.current === request) setLocalRepositoryGraph({ repositoryId, branches: [], commits: [], loading: false, error: error instanceof Error ? error.message : '读取本地提交历史失败' })
    }
  }

  const openLocalRepositoryHistory = async (target: RepositoryTarget, x: number, y: number) => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId || target.type !== 'file') return
    const state: LocalRepositoryHistoryState = {
      repositoryId, target,
      x: Math.max(8, Math.min(x, window.innerWidth - 428)),
      y: Math.max(8, Math.min(y, window.innerHeight - 568)),
      commits: [],
      loading: true,
      error: '',
    }
    setLocalRepositoryMenu(null)
    setLocalRepositoryHistory(state)
    try {
      const commits = await desktop.localGit.fileHistory(repositoryId, target.path)
      setLocalRepositoryHistory((current) => current === state ? { ...current, commits, loading: false } : current)
    } catch (error) {
      setLocalRepositoryHistory((current) => current === state ? { ...current, loading: false, error: error instanceof Error ? error.message : '读取本地文件历史失败' } : current)
    }
  }

  const openLocalRepositoryHistoryVersion = async (commit: DesktopLocalGitCommit) => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    const history = localRepositoryHistory
    if (!desktop || !repositoryId || !history || history.repositoryId !== repositoryId || history.target.type !== 'file') return
    setLocalRepositoryHistory((current) => current ? { ...current, loading: true, error: '' } : current)
    try {
      const file = await desktop.localGit.readVersion(repositoryId, history.target.path, commit.sha)
      openDocumentTab(historicalFileName(file.path, commit.sha), file.content, `local-history:${repositoryId}:${commit.sha}:${file.path}`)
      setLocalRepositoryHistory(null)
    } catch (error) {
      setLocalRepositoryHistory((current) => current ? { ...current, loading: false, error: error instanceof Error ? error.message : '打开本地历史版本失败' } : current)
    }
  }

  const switchLocalRepositoryBranch = async (branch: string, remote: boolean) => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId) return
    setLocalGitBusy(true); setLocalGitActivity('switch'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const graphRequest = localGraphRequestRef.current
      const repository = await desktop.localGit.switchBranch(repositoryId, branch, remote)
      replaceLocalRepository(repository)
      setLocalGitNotice(`已切换到 ${repository.branch}`)
      if (localGraphRequestRef.current === graphRequest) {
        setLocalRepositoryGraphBranchesOpen(false)
        void openLocalRepositoryGraph()
      }
      await reloadLocalRepositoryTabs(repositoryId, new Set(repository.files.filter((file) => file.gitStatus !== 'D').map((file) => file.path)))
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '切换本地分支失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const loadAllLocalAgentNotes = useCallback(async () => {
    const desktop = desktopApi()
    const repositoryId = activeLocalFile?.repositoryId || localGitState.activeId
    const repository = localGitState.repositories.find((item) => item.id === repositoryId)
    if (!desktop || !repositoryId || !repository) return
    setLocalGitBusy(true); setLocalGitError('')
    try {
      const files: AgentSourceFile[] = []
      for (const entry of repository.files) {
        const file = await desktop.localGit.read(repositoryId, entry.path)
        files.push({ path: file.path, content: file.content, status: 'clean' })
      }
      setLocalAgentContext({ repositoryId, files })
      setLocalGitNotice(`Agent 已读取 ${files.length} 个本地 Markdown 文件`)
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '读取本地仓库失败') }
    finally { setLocalGitBusy(false) }
  }, [activeLocalFile?.repositoryId, localGitState.activeId, localGitState.repositories])

  const applyLocalAgentChange = useCallback(async (path: string, content: string, expected: string, branch?: string): Promise<AgentMutationResult> => {
    const desktop = desktopApi()
    const repositoryId = activeLocalFile?.repositoryId || localGitState.activeId
    if (!desktop || !repositoryId || localAgentContext.repositoryId !== repositoryId) return { ok: false, error: '当前本地仓库上下文已切换，请重新读取后再修改。' }
    if (activeLocalFile?.path === path && markdownRef.current !== expected) return { ok: false, error: '编辑器原文已变化，请重新生成 Diff。' }
    try {
      const result = await desktop.localGit.write(repositoryId, path, content, { expected, branch })
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === result.repository.id ? result.repository : item) }))
      setLocalAgentContext((current) => ({ ...current, files: current.files.map((file) => file.path === path ? { ...file, content, status: 'modified' } : file) }))
      if (activeLocalFile?.repositoryId === repositoryId && activeLocalFile.path === path) {
        updateMarkdown(content, 'agent')
        markActiveDocumentSaved(content)
      }
      return { ok: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : '写入本地仓库失败'
      setLocalGitError(message)
      return { ok: false, error: message }
    }
  }, [activeLocalFile, localAgentContext.repositoryId, localGitState.activeId, markActiveDocumentSaved, updateMarkdown])

  const applyStandaloneAgentChange = useCallback(async (path: string, content: string, expected: string): Promise<AgentMutationResult> => {
    if (path !== fileName || markdownRef.current !== expected) return { ok: false, error: '当前文件或原文已变化，请重新生成 Diff。' }
    updateMarkdown(content, 'agent')
    return { ok: true }
  }, [fileName, updateMarkdown])

  const rejectStandaloneAgentCreate = useCallback(async (): Promise<AgentMutationResult> => ({ ok: false, error: '单文件模式不能新建其他文件，请先打开 Git 仓库。' }), [])
  const rejectStandaloneAgentCommit = useCallback(async (): Promise<AgentCommitResult> => ({ ok: false, error: '当前文件不属于 Git 仓库，无法提交。' }), [])
  const emptyAgentGitContext = useCallback(async () => '', [])
  const noopLoadAgentFiles = useCallback(async () => {}, [])

  const createLocalAgentFile = useCallback(async (path: string, content: string, branch?: string): Promise<AgentMutationResult> => {
    const desktop = desktopApi()
    const repositoryId = activeLocalFile?.repositoryId || localGitState.activeId
    if (!desktop || !repositoryId || localAgentContext.repositoryId !== repositoryId) return { ok: false, error: '当前本地仓库上下文已切换，请重新读取后再新建。' }
    if (localAgentContext.files.some((file) => file.path === path)) return { ok: false, error: '该笔记文件已存在' }
    try {
      const result = await desktop.localGit.write(repositoryId, path, content, { expected: null, branch })
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === result.repository.id ? result.repository : item) }))
      setLocalAgentContext((current) => ({ ...current, files: [...current.files, { path, content, status: 'added' }].sort((left, right) => left.path.localeCompare(right.path)) }))
      return { ok: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : '新建本地笔记失败'
      setLocalGitError(message)
      return { ok: false, error: message }
    }
  }, [activeLocalFile?.repositoryId, localAgentContext.files, localAgentContext.repositoryId, localGitState.activeId])

  const getLocalAgentGitContext = useCallback(async (paths: string[]) => {
    const desktop = desktopApi()
    const repositoryId = activeLocalFile?.repositoryId || localGitState.activeId
    const repository = localGitState.repositories.find((item) => item.id === repositoryId)
    if (!desktop || !repositoryId || !repository?.isGitRepository) return ''
    try { return await desktop.localGit.history(repositoryId, paths) }
    catch (error) { setLocalGitError(error instanceof Error ? error.message : '读取本地 Git 历史失败'); return '' }
  }, [activeLocalFile?.repositoryId, localGitState.activeId, localGitState.repositories])

  const commitLocalAgentChanges = useCallback(async (selection: AgentCommitSelection[], branch?: string): Promise<AgentCommitResult> => {
    const desktop = desktopApi()
    const repositoryId = activeLocalFile?.repositoryId || localGitState.activeId
    const currentRepository = localGitState.repositories.find((item) => item.id === repositoryId)
    if (!desktop || !repositoryId) return { ok: false, error: '请先打开本地 Git 仓库' }
    if (!currentRepository?.isGitRepository) return { ok: false, error: '创建提交需要 Git 仓库。' }
    try {
      if (!branch || branch !== currentRepository.branch) return { ok: false, error: '目标分支已切换。' }
      const repository = await desktop.localGit.commit(repositoryId, 'docs: update notes with markmap++ Agent', { branch, files: selection })
      const paths = new Set(selection.map((file) => file.path))
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repository.id ? repository : item) }))
      setLocalAgentContext((current) => current.repositoryId === repositoryId
        ? { ...current, files: current.files.map((file) => paths.has(file.path) ? { ...file, status: 'clean' } : file) } : current)
      return { ok: true, commitSha: repository.head, message: '已提交到本地仓库' }
    } catch (error) {
      const message = error instanceof Error ? error.message : '本地 Git 提交失败'
      setLocalGitError(message)
      return { ok: false, error: message }
    }
  }, [activeLocalFile?.repositoryId, localGitState.activeId, localGitState.repositories])

  const saveActiveLocalDocument = useCallback(async () => {
    const desktop = desktopApi()
    if (!desktop || !activeLocalFile) return
    setLocalGitBusy(true); setLocalGitError(''); setLocalGitNotice('')
    try {
      const result = await desktop.localGit.write(activeLocalFile.repositoryId, activeLocalFile.path, markdownRef.current)
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === result.repository.id ? result.repository : item) }))
      setLocalGitNotice(`已保存 ${activeLocalFile.path}`)
      markActiveDocumentSaved(markdownRef.current)
      setSaveState('saved')
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '保存本地 Markdown 失败') }
    finally { setLocalGitBusy(false) }
  }, [activeLocalFile, markActiveDocumentSaved])

  const localPathMoving = localGitActivity === 'move'
  useEffect(() => {
    const desktop = desktopApi()
    if (!desktop || !activeLocalFile) return
    const { repositoryId: workspaceId, path: filePath } = activeLocalFile
    const move = localPathMoveRef.current
    if (move?.repositoryId === workspaceId && movedLocalPath(filePath, move.source, move.destination, move.kind) !== filePath) return
    const tab = documentTabsRef.current.find((item) => item.id === activeTabId)
    if (!tab || tab.savedContent === markdown) return
    const repositoryId = activeLocalFile.repositoryId
    const path = activeLocalFile.path
    const tabId = activeTabId
    const content = markdown
    const key = `${repositoryId}:${path}`
    if (!settings.autoSave) {
      const previousTimer = localAutosaveTimersRef.current.get(key)
      if (previousTimer) window.clearTimeout(previousTimer)
      localAutosaveTimersRef.current.delete(key)
      localAutosaveRevisionRef.current.set(key, (localAutosaveRevisionRef.current.get(key) || 0) + 1)
      return
    }
    const revision = (localAutosaveRevisionRef.current.get(key) || 0) + 1
    localAutosaveRevisionRef.current.set(key, revision)
    const previousTimer = localAutosaveTimersRef.current.get(key)
    if (previousTimer) window.clearTimeout(previousTimer)
    const timer = window.setTimeout(() => {
      localAutosaveTimersRef.current.delete(key)
      if (localAutosaveRevisionRef.current.get(key) !== revision) return
      const previous = localAutosaveQueueRef.current.get(key) || Promise.resolve()
      const operation = previous.catch(() => {}).then(async () => {
        const move = localPathMoveRef.current
        if (move?.repositoryId === repositoryId && movedLocalPath(path, move.source, move.destination, move.kind) !== path) return
        if (localAutosaveRevisionRef.current.get(key) !== revision) return
        const result = await desktop.localGit.write(repositoryId, path, content)
        if (localAutosaveRevisionRef.current.get(key) !== revision) return
        setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === result.repository.id ? result.repository : item) }))
        setLocalAgentContext((current) => current.repositoryId === repositoryId ? { ...current, files: current.files.map((file) => file.path === path ? { ...file, content, status: 'modified' } : file) } : current)
        markDocumentSaved(tabId, content)
        setSaveState('saved')
        setLocalGitError('')
      }).catch((error) => {
        if (localAutosaveRevisionRef.current.get(key) === revision) setLocalGitError(error instanceof Error ? error.message : '自动保存本地 Markdown 失败')
      })
      localAutosaveQueueRef.current.set(key, operation)
      void operation.finally(() => {
        if (localAutosaveQueueRef.current.get(key) === operation) localAutosaveQueueRef.current.delete(key)
      })
    }, settings.autoSaveDelay)
    localAutosaveTimersRef.current.set(key, timer)
    return () => {
      if (localAutosaveTimersRef.current.get(key) === timer) {
        window.clearTimeout(timer)
        localAutosaveTimersRef.current.delete(key)
      }
    }
  }, [activeLocalFile, activeTabId, localPathMoving, markdown, markDocumentSaved, settings.autoSave, settings.autoSaveDelay])

  const saveStandaloneDocument = useCallback(async () => {
    const tab = documentTabsRef.current.find((item) => item.id === activeTabId)
    if (!tab || tab.repositoryPath || tab.localRepositoryId) return
    const desktop = desktopApi()
    try {
      if (desktop && tab.desktopFileId) {
        await desktop.saveOpenedMarkdown(tab.desktopFileId, markdownRef.current)
        markActiveDocumentSaved(markdownRef.current)
        setLocalGitNotice(`已保存 ${tab.name}`)
        return
      }
      const mode = documentModeForName(tab.name)
      const result = await saveBlob(new Blob([markdownRef.current], { type: documentMimeType(mode) }), documentNameForMode(tab.name, mode))
      if (!result.canceled) {
        markActiveDocumentSaved(markdownRef.current)
        setLocalGitNotice(`已下载 ${tab.name} 的副本`)
      }
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '保存 Markdown 失败') }
  }, [activeTabId, markActiveDocumentSaved])

  useEffect(() => {
    const desktop = desktopApi()
    const tab = documentTabsRef.current.find((item) => item.id === activeTabId)
    if (!desktop || !settings.autoSave || !tab?.desktopFileId || tab.savedContent === markdown) return
    const tabId = activeTabId
    const fileId = tab.desktopFileId
    const content = markdown
    const revision = standaloneAutosaveRevisionRef.current + 1
    standaloneAutosaveRevisionRef.current = revision
    if (standaloneAutosaveTimerRef.current !== null) window.clearTimeout(standaloneAutosaveTimerRef.current)
    standaloneAutosaveTimerRef.current = window.setTimeout(() => {
      standaloneAutosaveTimerRef.current = null
      if (standaloneAutosaveRevisionRef.current !== revision) return
      const operation = standaloneAutosaveQueueRef.current.catch(() => {}).then(async () => {
        await desktop.saveOpenedMarkdown(fileId, content)
        if (standaloneAutosaveRevisionRef.current !== revision) return
        markDocumentSaved(tabId, content)
        setSaveState('saved')
        setLocalGitError('')
      }).catch((error) => {
        if (standaloneAutosaveRevisionRef.current === revision) setLocalGitError(error instanceof Error ? error.message : '自动保存 Markdown 失败')
      })
      standaloneAutosaveQueueRef.current = operation
    }, settings.autoSaveDelay)
    return () => {
      if (standaloneAutosaveTimerRef.current !== null) {
        window.clearTimeout(standaloneAutosaveTimerRef.current)
        standaloneAutosaveTimerRef.current = null
      }
    }
  }, [activeTabId, markdown, markDocumentSaved, settings.autoSave, settings.autoSaveDelay])

  useEffect(() => {
    if (desktopApi()) return
    const hasUnsaved = documentTabs.some((tab) => tabHasUnsavedChanges(tab.id === activeTabId ? { ...tab, content: markdown } : tab))
    if (!hasUnsaved) return
    const warnBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [activeTabId, documentTabs, markdown])

  useEffect(() => {
    const desktop = desktopApi()
    if (!desktop) return
    return desktop.windowControl.onCloseRequested(() => {
      const hasUnsaved = documentTabsRef.current.some((tab) => tabHasUnsavedChanges(tab.id === activeTabId ? { ...tab, content: markdownRef.current } : tab))
      if (hasUnsaved) setWindowClosePending(true)
      else void desktop.windowControl.close()
    })
  }, [activeTabId])

  useEffect(() => {
    const desktop = desktopApi()
    if (!desktop) return
    let active = true
    void desktop.getAppInfo().then(({ platform }) => { if (active) setDesktopPlatform(platform) }).catch(() => {})
    return () => { active = false }
  }, [])

  const isWindowsDesktop = desktopPlatform === 'win32'
  const isMacDesktop = desktopPlatform === 'darwin' || navigator.platform.toLowerCase().includes('mac')
  const shortcutModifier = isMacDesktop ? '⌘' : 'Ctrl'
  const isDesktopRuntime = Boolean(desktopApi())
  const defaultShortcutBinding = useCallback((id: ShortcutId) => {
    const definition = shortcutDefinitions.find((item) => item.id === id)
    return !isDesktopRuntime && definition && 'webBinding' in definition && definition.webBinding ? definition.webBinding : definition?.defaultBinding || ''
  }, [isDesktopRuntime])
  const hasShortcutOverride = useCallback((id: ShortcutId) => Object.prototype.hasOwnProperty.call(settings.shortcuts, id), [settings.shortcuts])
  const shortcutBinding = useCallback((id: ShortcutId) => hasShortcutOverride(id) ? settings.shortcuts[id] ?? null : defaultShortcutBinding(id), [defaultShortcutBinding, hasShortcutOverride, settings.shortcuts])
  const shortcutLabel = useCallback((id: ShortcutId) => {
    const binding = shortcutBinding(id)
    if (!binding) return t('已禁用')
    return binding.split('+').map((part) => part === 'Mod' ? shortcutModifier : part).join('+')
  }, [shortcutBinding, shortcutModifier, t])
  const visualBlockShortcutLabels = useMemo<Partial<Record<VisualBlockShortcutId, string>>>(() => ({
    heading1: shortcutLabel('heading1'),
    heading2: shortcutLabel('heading2'),
    heading3: shortcutLabel('heading3'),
    heading4: shortcutLabel('heading4'),
    heading5: shortcutLabel('heading5'),
    heading6: shortcutLabel('heading6'),
    mathBlock: shortcutLabel('mathBlock'),
    codeBlock: shortcutLabel('codeBlock'),
    quoteBlock: shortcutLabel('quoteBlock'),
    orderedList: shortcutLabel('orderedList'),
    bulletList: shortcutLabel('bulletList'),
    taskList: shortcutLabel('taskList'),
  }), [shortcutLabel])
  const shortcutConflicts = useMemo(() => {
    const groups = new Map<string, ShortcutId[]>()
    shortcutDefinitions.forEach(({ id }) => {
      const binding = shortcutBinding(id)
      if (!binding) return
      groups.set(binding, [...(groups.get(binding) || []), id])
    })
    const conflicts = new Set<ShortcutId>()
    groups.forEach((ids) => { if (ids.length > 1) ids.forEach((id) => conflicts.add(id)) })
    return conflicts
  }, [shortcutBinding])

  useEffect(() => {
    const desktop = desktopApi()
    if (!desktop || !isWindowsDesktop) return
    let active = true
    void desktop.windowControl.getMaximized().then((maximized) => { if (active) setDesktopWindowMaximized(maximized) }).catch(() => {})
    const unsubscribe = desktop.windowControl.onMaximizedChanged(setDesktopWindowMaximized)
    return () => { active = false; unsubscribe() }
  }, [isWindowsDesktop])

  const commitLocalRepository = async () => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId) return
    setLocalGitBusy(true); setLocalGitActivity('commit'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const repository = await desktop.localGit.commit(repositoryId, '')
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repository.id ? repository : item) }))
      setLocalGitNotice(`已创建本地提交 ${repository.head}`)
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '创建本地提交失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const pushLocalRepository = async () => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId) return
    setLocalGitBusy(true); setLocalGitActivity('push'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const repository = await desktop.localGit.push(repositoryId)
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repository.id ? repository : item) }))
      setLocalGitNotice(`已推送到 ${repository.remoteLabel || repository.remoteName}`)
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '推送本地仓库失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const syncLocalRepository = async () => {
    const desktop = desktopApi()
    const repositoryId = localGitState.activeId
    if (!desktop || !repositoryId) return
    setLocalGitBusy(true); setLocalGitActivity('sync'); setLocalGitError(''); setLocalGitNotice('')
    try {
      const repository = await desktop.localGit.sync(repositoryId)
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repository.id ? repository : item) }))
      setLocalGitNotice(repository.behindCount ? '仍有远端提交待同步' : '已同步远端更新，本地编辑内容保持不变')
    } catch (error) { setLocalGitError(error instanceof Error ? error.message : '同步本地仓库失败') }
    finally { setLocalGitBusy(false); setLocalGitActivity(null) }
  }

  const openRepositoryFile = async (remote: RemoteMarkdownFile) => {
    if (!githubConfig) return false
    setRepositoryLoadingPath(remote.path)
    setGithubBusyAction('open-file'); setGithubError(''); setGithubNotice('')
    try {
      const local = cachedFiles.find((file) => file.path === remote.path || file.originalPath === remote.path)
      if (local && (local.status !== 'clean' || local.baseSha === remote.sha)) activateCachedFile(local)
      else {
        const file = await downloadMarkdown(githubConfig, remote, remoteHead)
        await putCachedFile(file)
        setCachedFiles((current) => [...current.filter((item) => item.id !== file.id), file].sort((a, b) => a.path.localeCompare(b.path)))
        activateCachedFile(file)
      }
      setActivePanel(null)
      return true
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '下载文件失败')
      return false
    } finally { setRepositoryLoadingPath(null); setGithubBusyAction(null) }
  }

  const openRepositoryLink = async (href: string) => {
    const sourcePath = activeLocalFile?.path || activeRepoPath || fileName
    const resolution = resolveRepositoryLink(href, sourcePath)
    if (resolution.kind === 'external') {
      const url = externalDocumentUrl(resolution.href)
      if (url) openExternalLink(url)
      else setLinkNotice(`${t('无法打开链接')} · ${href}`)
      return
    }
    if (resolution.kind === 'invalid') { setLinkNotice(t(resolution.reason)); return }
    const { path, fragment } = resolution
    const localRepositoryId = activeLocalFile?.repositoryId
    if (path === sourcePath && (activeRepoPath || localRepositoryId || href.trim().startsWith('#'))) {
      if (fragment) setPendingRepositoryNavigation({ path, fragment, localRepositoryId })
      return
    }
    const missing = () => setLinkNotice(`${t('目标笔记不存在')} · ${path}`)
    const unavailable = () => setLinkNotice(`${t('无法打开链接')} · ${path}`)
    if (localRepositoryId) {
      const repository = localGitState.repositories.find((item) => item.id === localRepositoryId)
      if (!repository?.files.some((file) => file.path === path && file.gitStatus !== 'D')) { missing(); return }
      const tab = documentTabsRef.current.find((item) => item.localRepositoryId === localRepositoryId && item.localPath === path)
      if (tab) activateDocumentTab(tab.id)
      else if (!await openLocalRepositoryFile(localRepositoryId, path)) { unavailable(); return }
      if (fragment) setPendingRepositoryNavigation({ path, fragment, localRepositoryId })
      return
    }
    if (!activeRepoPath) { missing(); return }
    const remote = remoteFiles.find((file) => file.path === path)
    const cached = cachedFilesRef.current.find((file) => file.path === path)
    const moved = cachedFilesRef.current.some((file) => file.status === 'renamed' && file.originalPath === path)
    if (cached?.status === 'deleted' || (!cached && (!remote || moved || repositoryCommitRef))) { missing(); return }
    const sourceKey = githubConfig ? `repository:${repoKeyOf(githubConfig)}:${path}` : ''
    const tab = documentTabsRef.current.find((item) => item.sourceKey === sourceKey)
    if (tab) activateDocumentTab(tab.id)
    else if (cached) activateCachedFile(cached)
    else if (remote && !await openRepositoryFile(remote)) { unavailable(); return }
    if (fragment) setPendingRepositoryNavigation({ path, fragment })
  }

  const openRepositoryLocation = async (path: string, line: number) => {
    const local = cachedFilesRef.current.find((file) => file.status !== 'deleted' && file.path === path)
    const remote = remoteFiles.find((file) => file.path === path)
    if (!local && !remote) { setLinkNotice(`找不到仓库笔记：${path}`); return }
    if (local) activateCachedFile(local)
    else if (remote && !await openRepositoryFile(remote)) {
      setLinkNotice(`${t('无法打开链接')} · ${path}`)
      return
    }
    setPendingRepositoryNavigation({ path, fragment: '', line })
  }

  const buildPreviewSelection = (selection: Selection, x = 0, y = 0): Extract<TextSelectionTarget, { source: 'preview' }> | null => {
    if (selection.isCollapsed || !selection.rangeCount) return null
    const range = selection.getRangeAt(0).cloneRange()
    const common = range.commonAncestorContainer instanceof HTMLElement ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement
    const nodeGroup = common?.closest<SVGGElement>('g.markmap-node')
    const contentElement = nodeGroup?.querySelector<HTMLElement>('foreignObject > div > div')
    const nodePath = nodeGroup?.dataset.path
    const text = selection.toString().trim()
    if (!contentElement || !nodePath || !text || !contentElement.contains(range.commonAncestorContainer)) return null
    return { source: 'preview', x, y, text, range, nodePath, contentElement, anchor: common?.closest<HTMLAnchorElement>('a[href]') || undefined }
  }

  const handlePreviewContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (touchSelectionMode) {
      const selection = window.getSelection()
      const target = selection ? buildPreviewSelection(selection, event.clientX, event.clientY) : null
      if (target) setMobileSelection(target)
      return
    }
    if (event.shiftKey || previewNativeContextMenuOnceRef.current) {
      previewNativeContextMenuOnceRef.current = false
      return
    }
    const selection = window.getSelection()
    if (!selection) return
    const target = buildPreviewSelection(selection, event.clientX, event.clientY)
    if (!target) return
    event.preventDefault()
    setSelectionMenu(target)
  }

  useEffect(() => {
    if (!touchSelectionMode || mobilePane !== 'preview') return
    const handleSelectionChange = () => {
      const selection = window.getSelection()
      setMobileSelection(selection ? buildPreviewSelection(selection) : null)
    }
    document.addEventListener('selectionchange', handleSelectionChange)
    return () => document.removeEventListener('selectionchange', handleSelectionChange)
  }, [mobilePane, touchSelectionMode])

  const handlePreviewLinkClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target.closest('a') : null
    const href = target?.getAttribute('href') ?? target?.getAttribute('xlink:href')
    if (href == null || target?.hasAttribute('download')) return false
    event.preventDefault()
    event.stopPropagation()
    void openRepositoryLink(href)
    return true
  }

  const handlePreviewAuxClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button === 1) handlePreviewLinkClick(event)
  }

  const handlePreviewNodeClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!settings.previewNodeNavigation) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('a[href], .markmap-mermaid-image, .markmap-edit-wrapper, .markmap-edit-input, .markmap-collapse-control, .markmap-collapse-hit')) return
    const nodeGroup = target?.closest<SVGGElement>('g.markmap-node')
    const nodePath = nodeGroup?.dataset.path
    if (!nodePath) return
    const root = mmRef.current?.getData()
    if (!root) return
    let targetNode: NonNullable<typeof root> | undefined
    const visit = (node: NonNullable<typeof root>) => {
      if (node.state?.path === nodePath) { targetNode = node; return }
      for (const child of node.children || []) { if (!targetNode) visit(child) }
    }
    visit(root)
    if (!targetNode) return
    const text = textFromNodeContent(targetNode.content)
    const line = sourceLineFromNode(targetNode, markdown, text)
    if (line === undefined) return
    revealEditorPosition(line, text)
  }

  const handlePreviewClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!handlePreviewLinkClick(event)) handlePreviewNodeClick(event)
  }

  const handlePreviewBlankPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('g.markmap-node, .preview-floating-tools')) return
    clearNativeTextSelection()
    void mmRef.current?.setHighlight(null)
  }

  const syncPreviewSelection = (selection: Extract<TextSelectionTarget, { source: 'preview' }>) => {
    const root = mmRef.current?.getData()
    if (!root) return
    const content = selection.contentElement.cloneNode(true) as HTMLElement
    content.querySelectorAll<HTMLImageElement>('img.markmap-mermaid-image').forEach((image) => {
      const diagram = markmapMermaidImagesRef.current.get(image.src)
      if (!diagram) return
      const pre = document.createElement('pre')
      const lines = image.getAttribute('data-lines')
      if (lines) pre.setAttribute('data-lines', lines)
      const code = document.createElement('code')
      code.className = 'language-mermaid'
      code.textContent = `${diagram.source}\n`
      pre.append(code)
      image.replaceWith(pre)
    })
    const update = (node: typeof root): boolean => {
      if (node.state.path === selection.nodePath) { node.content = content.innerHTML; return true }
      return node.children.some(update)
    }
    if (update(root)) syncFromMap()
  }

  const copySelection = async (selection: TextSelectionTarget) => {
    try { await navigator.clipboard.writeText(selection.text); setLinkNotice('已复制所选文字') }
    catch { setLinkNotice(`${t('浏览器未允许读取剪贴板，请使用')} ${shortcutModifier}+C`) }
    setSelectionMenu(null)
  }

  const cutSelection = async (selection: TextSelectionTarget) => {
    try { await navigator.clipboard.writeText(selection.text) } catch { setLinkNotice('无法写入剪贴板') }
    if (selection.source === 'editor') markdownEditorRef.current?.replaceRange(selection.from, selection.to, '')
    else if (selection.source === 'visual') selection.replace('')
    else {
      selection.range.deleteContents()
      syncPreviewSelection(selection)
    }
    setSelectionMenu(null)
  }

  const pasteSelection = async (selection: TextSelectionTarget) => {
    try {
      const text = await navigator.clipboard.readText()
      if (selection.source === 'editor') markdownEditorRef.current?.replaceRange(selection.from, selection.to, text)
      else if (selection.source === 'visual') selection.replace(text)
      else {
        selection.range.deleteContents()
        selection.range.insertNode(document.createTextNode(text))
        syncPreviewSelection(selection)
      }
    } catch { setLinkNotice(`${t('浏览器未允许读取剪贴板，请使用')} ${shortcutModifier}+V`) }
    setSelectionMenu(null)
  }

  const applyInlineMath = (selection: TextSelectionTarget) => {
    if (!selection.text.trim()) return
    if (selection.source === 'visual') {
      selection.setInlineMath()
      return
    }
    if (selection.source === 'editor') {
      markdownEditorRef.current?.replaceRange(selection.from, selection.to, `$${selection.text}$`)
      return
    }
    selection.range.deleteContents()
    selection.range.insertNode(document.createTextNode(`$${selection.text}$`))
    syncPreviewSelection(selection)
  }

  const removeSelectionLink = (selection: TextSelectionTarget) => {
    if (selection.source === 'editor') {
      if (selection.link) markdownEditorRef.current?.replaceRange(selection.link.from, selection.link.to, selection.link.label)
    } else if (selection.source === 'visual') {
      selection.removeLink()
    } else if (selection.anchor) {
      selection.anchor.replaceWith(...Array.from(selection.anchor.childNodes))
      syncPreviewSelection(selection)
    }
    setSelectionMenu(null)
  }

  const chooseRepositoryLink = (selection: TextSelectionTarget, target: LinkTarget) => {
    const href = repositoryLinkHref(target.path, target.heading?.slug)
    if (selection.source === 'editor') {
      if (selection.link) markdownEditorRef.current?.replaceRange(selection.link.destinationFrom, selection.link.destinationTo, href)
      else markdownEditorRef.current?.replaceRange(selection.from, selection.to, repositoryMarkdownLink(selection.text, target.path, target.heading?.slug))
    } else if (selection.source === 'visual') {
      selection.setLink(href)
    } else if (selection.anchor) {
      selection.anchor.setAttribute('href', href)
      syncPreviewSelection(selection)
    } else {
      const anchor = document.createElement('a')
      anchor.href = href
      anchor.append(selection.range.extractContents())
      selection.range.insertNode(anchor)
      syncPreviewSelection(selection)
    }
    setLinkPickerSelection(null)
    setLinkNotice(target.heading ? `已链接到 ${target.path} › ${target.heading.text}` : `已链接到 ${target.path}`)
  }

  const allowNativeSelectionMenu = (selection: TextSelectionTarget) => {
    if (selection.source === 'editor') markdownEditorRef.current?.allowNativeContextMenuOnce()
    else if (selection.source === 'visual') selection.allowNative()
    else previewNativeContextMenuOnceRef.current = true
    setSelectionMenu(null)
    setLinkNotice('已切换到浏览器菜单，请在原位置再次右键；也可按住 Shift 右键直接打开。')
  }

  const cancelRepositorySave = () => {
    setRepositorySaveMode(false)
    setRepositorySaveFolder('')
    setRepositorySaveName('')
    setRepositoryNewFolderParent(null)
    setRepositoryNewFolderName('')
    setRepositoryMenu(null)
    setDraggedRepositoryTarget(null)
    setRepositoryDropFolder(null)
    setRepositoryTouchDrag(null)
  }

  const startRepositorySave = () => {
    if (!githubConfig) {
      setGithubError('请先绑定 GitHub 仓库')
      setActivePanel('github')
      return
    }
    const extension = documentMode === 'mermaid' ? '.mmd' : '.md'
    const currentName = baseName(fileName) || `未命名${extension}`
    setRepositorySaveName(new RegExp(`\\${extension}$`, 'i').test(currentName) ? currentName : `${documentStem(currentName)}${extension}`)
    setRepositorySaveFolder('')
    setRepositorySaveCollapsedFolders(new Set())
    setRepositorySaveMode(true)
    setExportTab('repository')
    setActivePanel('export')
    setGithubError('')
    setGithubNotice('')
    setGithubBusyAction('load-repository')
    void refreshRepository(githubConfig)
      .catch((error) => setGithubError(error instanceof Error ? error.message : '刷新仓库失败'))
      .finally(() => setGithubBusyAction(null))
  }

  const saveCurrentDocumentToRepository = async () => {
    if (!githubConfig) return
    let name = repositorySaveName.trim()
    const extension = documentMode === 'mermaid' ? '.mmd' : '.md'
    if (!name) { setGithubError(`请输入 ${documentMode === 'mermaid' ? 'Mermaid' : 'Markdown'} 文件名`); return }
    if (!new RegExp(`\\${extension}$`, 'i').test(name)) name += extension
    const path = joinPath(repositorySaveFolder, name)
    const occupied = buildRepositoryRows(remoteFiles, cachedFiles, virtualFolders, new Set()).some((row) => row.path === path)
    if (!validRepositoryPath(path) || /[\\/]/.test(name) || name === '.' || name === '..') { setGithubError('文件名无效，不能包含路径分隔符'); return }
    if (occupied) { setGithubError(`“${path}”已存在，请换一个文件名`); return }
    if (!remoteHead) { setGithubError('仓库尚未准备好，请先刷新文件树'); return }

    setGithubBusyAction('save'); setGithubError(''); setGithubNotice('')
    try {
      const repoKey = repoKeyOf(githubConfig)
      const file: CachedMarkdownFile = {
        id: `${repoKey}:${path}`,
        repoKey,
        path,
        originalPath: path,
        content: markdown,
        baseContent: '',
        baseSha: '',
        baseCommit: remoteHead,
        status: 'added',
        updatedAt: Date.now(),
      }
      await putCachedFile(file)
      setCachedFiles((current) => [...current, file].sort((a, b) => a.path.localeCompare(b.path)))
      cancelRepositorySave()
      activateCachedFile(file)
      setGithubNotice(`已暂存到 ${path}，点击仓库页“同步”后推送`)
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '另存失败')
    } finally { setGithubBusyAction(null) }
  }

  const repositoryFilesForTarget = async (target: RepositoryTarget) => {
    if (!githubConfig || target.type === 'root') return []
    const rows = buildRepositoryRows(remoteFiles, cachedFiles, virtualFolders, new Set())
      .filter((row) => row.type === 'file' && (target.type === 'file' ? row.path === target.path : row.path.startsWith(`${target.path}/`)))
    const downloaded: CachedMarkdownFile[] = []
    for (const row of rows) {
      if (row.cached) downloaded.push(row.cached)
      else if (row.remote) {
        const file = await downloadMarkdown(githubConfig, row.remote, remoteHead)
        await putCachedFile(file)
        downloaded.push(file)
      }
    }
    if (downloaded.length) setCachedFiles((current) => {
      const merged = new Map(current.map((file) => [file.id, file]))
      downloaded.forEach((file) => merged.set(file.id, file))
      const files = Array.from(merged.values()).sort((a, b) => a.path.localeCompare(b.path))
      cachedFilesRef.current = files
      return files
    })
    return rows.map((row) => ({ sourcePath: row.path, file: downloaded.find((file) => file.path === row.path || file.originalPath === row.remote?.path) })).filter((item): item is { sourcePath: string; file: CachedMarkdownFile } => Boolean(item.file))
  }

  const relocateRepositoryTarget = async (target: RepositoryTarget, nextRoot: string, copy: boolean) => {
    if (!githubConfig || target.type === 'root' || !validRepositoryPath(nextRoot)) return
    if (target.type === 'folder' && (nextRoot === target.path || nextRoot.startsWith(`${target.path}/`))) { setGithubError('不能把文件夹移动到自身内部'); return }
    setGithubBusyAction('move'); setGithubError(''); setGithubNotice('')
    try {
      const sources = await repositoryFilesForTarget(target)
      const sourcePaths = new Set(sources.map((item) => item.sourcePath))
      const visibleRows = buildRepositoryRows(remoteFiles, cachedFiles, virtualFolders, new Set())
      const occupied = new Set(visibleRows.filter((row) => row.type === 'file' && !sourcePaths.has(row.path)).map((row) => row.path))
      const changes = sources.map(({ sourcePath, file }) => {
        const suffix = target.type === 'file' ? '' : sourcePath.slice(target.path.length)
        const nextPath = `${nextRoot}${suffix}`
        if (occupied.has(nextPath)) throw new Error(`目标位置已存在 ${nextPath}`)
        occupied.add(nextPath)
        if (copy) return { previous: null, next: { ...file, id: `${file.repoKey}:${nextPath}`, path: nextPath, originalPath: nextPath, baseContent: '', baseSha: '', status: 'added' as const, updatedAt: Date.now() } }
        const added = file.status === 'added'
        return { previous: file, next: { ...file, id: `${file.repoKey}:${nextPath}`, path: nextPath, originalPath: added ? nextPath : file.originalPath, status: added ? 'added' as const : 'renamed' as const, updatedAt: Date.now() } }
      })
      const removed = new Set(changes.flatMap(({ previous }) => previous ? [previous.id] : []))
      const available = new Map(cachedFilesRef.current.map((file) => [file.id, file]))
      sources.forEach(({ file }) => available.set(file.id, file))
      const baseFiles = [...Array.from(available.values()).filter((file) => !removed.has(file.id) && !changes.some(({ next }) => next.id === file.id)), ...changes.map(({ next }) => next)]
      const sourceBefore = new Map(changes.map(({ previous, next }, index) => [next.id, previous?.path || sources[index].sourcePath]))
      const mappings = copy ? [] : changes.map(({ previous, next }, index) => ({ oldPath: previous?.path || sources[index].sourcePath, newPath: next.path }))
      let updatedReferenceCount = 0
      const nextFiles = baseFiles.map((file) => {
        let content = file.content
        let sourcePath = sourceBefore.get(file.id) || file.path
        if (sourcePath !== file.path) {
          const rewritten = rewriteRepositoryLinks(content, sourcePath, '__relocated_source__', '__relocated_source__', file.path)
          content = rewritten.content
          updatedReferenceCount += rewritten.count
          sourcePath = file.path
        }
        for (const mapping of mappings) {
          const rewritten = rewriteRepositoryLinks(content, sourcePath, mapping.oldPath, mapping.newPath, file.path)
          content = rewritten.content
          updatedReferenceCount += rewritten.count
          sourcePath = file.path
        }
        if (content === file.content) return file
        return { ...file, content, status: (file.status === 'clean' ? 'modified' : file.status) as CachedMarkdownFile['status'], updatedAt: Date.now() }
      }).sort((a, b) => a.path.localeCompare(b.path))
      await Promise.all([
        ...changes.flatMap(({ previous }) => previous ? [removeCachedFile(previous.id)] : []),
        ...nextFiles.filter((file) => !available.has(file.id) || available.get(file.id)?.content !== file.content || changes.some(({ next }) => next.id === file.id)).map(putCachedFile),
      ])
      cachedFilesRef.current = nextFiles
      setCachedFiles(nextFiles)
      if (!copy && activeRepoPath && (activeRepoPath === target.path || activeRepoPath.startsWith(`${target.path}/`))) {
        const nextActivePath = `${nextRoot}${activeRepoPath.slice(target.path.length)}`
        setActiveRepoPath(nextActivePath); setFileName(nextActivePath)
      }
      const activeAfterMove = !copy && activeRepoPath && (activeRepoPath === target.path || activeRepoPath.startsWith(`${target.path}/`)) ? `${nextRoot}${activeRepoPath.slice(target.path.length)}` : activeRepoPath
      const activeFile = nextFiles.find((file) => file.path === activeAfterMove)
      if (activeFile && activeFile.content !== markdownRef.current) updateMarkdown(activeFile.content, 'repository-link-rewrite')
      if (target.type === 'folder') {
        const folderPaths = new Set([target.path, ...virtualFolders.filter((folder) => folder.startsWith(`${target.path}/`))])
        visibleRows.filter((row) => row.type === 'folder' && row.path.startsWith(`${target.path}/`)).forEach((row) => folderPaths.add(row.path))
        const mapped = Array.from(folderPaths, (folder) => `${nextRoot}${folder.slice(target.path.length)}`)
        const nextFolders = Array.from(new Set([...(copy ? virtualFolders : virtualFolders.filter((folder) => !folderPaths.has(folder))), ...mapped])).sort()
        setVirtualFolders(nextFolders); saveVirtualFolders(repoKeyOf(githubConfig), nextFolders)
      }
      setGithubNotice(`${copy ? '已复制' : '已移动'}到本地暂存区${updatedReferenceCount ? `，并更新 ${updatedReferenceCount} 处笔记链接` : ''}`)
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '文件操作失败')
    } finally { setGithubBusyAction(null) }
  }

  const renameRepositoryTarget = async (target: RepositoryTarget, requestedName: string) => {
    if (target.type === 'root') return
    const name = requestedName.trim()
    if (!name || name === target.name) return
    const nextPath = joinPath(parentPath(target.path), name)
    if (!validRepositoryPath(nextPath) || (target.type === 'file' && !/\.(md|markdown|mmd|mermaid)$/i.test(nextPath))) { setGithubError('名称无效，文档文件必须以 .md、.markdown、.mmd 或 .mermaid 结尾'); return }
    await relocateRepositoryTarget(target, nextPath, false)
  }

  const startRepositoryRename = (target: RepositoryTarget) => {
    if (target.type === 'root') return
    setRenamingRepositoryTarget(target)
    setRepositoryRenameValue(target.name)
  }

  const finishRepositoryRename = () => {
    const target = renamingRepositoryTarget
    if (!target) return
    const name = repositoryRenameValue
    setRenamingRepositoryTarget(null)
    void renameRepositoryTarget(target, name)
  }

  const createRepositoryFolderAt = (folder: string, requestedName: string) => {
    if (!githubConfig) throw new Error('请先绑定 GitHub 仓库')
    const name = requestedName.trim()
    const path = joinPath(folder, name)
    const occupied = buildRepositoryRows(remoteFiles, cachedFilesRef.current, virtualFolders, new Set()).some((row) => row.path === path)
    if (!name || !validRepositoryPath(path) || /[\\/]/.test(name)) throw new Error('文件夹名称无效')
    if (occupied) throw new Error('文件夹或文件已存在')
    const next = [...virtualFolders, path].sort()
    setVirtualFolders(next); saveVirtualFolders(repoKeyOf(githubConfig), next)
    setCollapsedFolders((current) => { const value = new Set(current); value.delete(folder); return value })
    return path
  }

  const beginRepositoryCreation = (kind: RepositoryEntryKind, target: RepositoryTarget, repository?: DesktopLocalGitRepository) => {
    const folder = target.type === 'file' ? parentPath(target.path) : target.path
    const location = joinPath(repository?.name || githubConfig?.repo || t('仓库根目录'), folder)
    setLocalRepositoryMenu(null)
    setRepositoryMenu(null)
    setRepositoryCreation({ kind, folder, location, repositoryId: repository?.id })
  }

  const renderRepositoryCreationActions = (target: RepositoryTarget, toolbar: boolean, repository?: DesktopLocalGitRepository) => (
    <div className="repository-create-actions">
      {repositoryCreationActions.map(({ kind, label, shortLabel, icon }) => (
        <button key={kind} type="button" className={toolbar ? 'repository-icon-button repository-create-action' : undefined}
          title={toolbar ? t(label) : undefined} aria-label={t(label)}
          disabled={repository ? localGitBusy : githubBusy || Boolean(repositoryCommitRef)}
          onClick={() => beginRepositoryCreation(kind, target, repository)}>
          <Icon name={icon} />
          <span>{t(toolbar ? shortLabel : label)}</span>
        </button>
      ))}
    </div>
  )

  const createRepositoryEntry = async ({ kind, folder, repositoryId }: RepositoryCreation, requestedName: string) => {
    const isFile = kind !== 'folder'
    let name = requestedName
    if (kind === 'markdown' && !/\.(?:md|markdown)$/i.test(name)) name += '.md'
    if (kind === 'mermaid' && !/\.(?:mmd|mermaid)$/i.test(name)) name += '.mmd'
    const path = joinPath(folder, name)
    const content = kind === 'markdown' ? `# ${name.replace(/\.(?:md|markdown)$/i, '')}\n` : kind === 'mermaid' ? newMermaidSource : ''
    if (repositoryId) {
      const desktop = desktopApi()
      if (!desktop) throw new Error('请先打开本地文件夹')
      const repository = await desktop.localGit.create(repositoryId, path, isFile ? 'file' : 'folder', content)
      setLocalGitState((current) => ({ ...current, repositories: current.repositories.map((item) => item.id === repositoryId ? repository : item) }))
      setLocalCollapsedFolders((current) => { const next = new Set(current); next.delete(folder); return next })
      setLocalGitError('')
      setLocalGitNotice('')
      if (isFile) {
        openDocumentTab(path, content, `local-git:${repositoryId}:${path}`, null, repositoryId, path)
        setEditorView('markdown')
        setEditorCollapsed(false)
        setMobilePane('editor')
      }
      return
    }
    if (!isFile) {
      createRepositoryFolderAt(folder, name)
      setGithubError('')
      return
    }
    if (!githubConfig || !remoteHead || repositoryCommitRef) throw new Error('请先绑定并刷新 GitHub 仓库')
    const occupied = buildRepositoryRows(remoteFiles, cachedFilesRef.current, virtualFolders, new Set()).some((row) => row.path === path)
    if (occupied) throw new Error('文件夹或文件已存在')
    const repoKey = repoKeyOf(githubConfig)
    const file: CachedMarkdownFile = { id: `${repoKey}:${path}`, repoKey, path, originalPath: path, content, baseContent: '', baseSha: '', baseCommit: remoteHead, status: 'added', updatedAt: Date.now() }
    await putCachedFile(file)
    const next = [...cachedFilesRef.current, file].sort((a, b) => a.path.localeCompare(b.path))
    cachedFilesRef.current = next
    setCachedFiles(next)
    setCollapsedFolders((current) => { const next = new Set(current); next.delete(folder); return next })
    setGithubError('')
    activateCachedFile(file)
    setEditorView('markdown')
    setEditorCollapsed(false)
    setMobilePane('editor')
  }

  const beginRepositoryFolderCreation = () => {
    setGithubError('')
    setRepositoryNewFolderParent(repositorySaveFolder)
    setRepositoryNewFolderName('')
  }

  const finishRepositoryFolderCreation = () => {
    if (repositoryNewFolderParent === null) return
    try {
      const path = createRepositoryFolderAt(repositoryNewFolderParent, repositoryNewFolderName)
      setRepositorySaveCollapsedFolders((current) => { const next = new Set(current); next.delete(repositoryNewFolderParent); return next })
      setRepositorySaveFolder(path)
      setRepositoryNewFolderParent(null)
      setRepositoryNewFolderName('')
      setGithubError('')
    } catch (error) { setGithubError(error instanceof Error ? error.message : '新建失败，请重试') }
  }

  const deleteRepositoryTarget = async (target: RepositoryTarget) => {
    if (!githubConfig || target.type === 'root' || !window.confirm(t(`确定删除“${target.name}”吗？修改将在下次同步时推送。`))) return
    setGithubBusyAction('delete'); setGithubError(''); setGithubNotice('')
    try {
      const sources = await repositoryFilesForTarget(target)
      const removedIds: string[] = []
      const deleted: CachedMarkdownFile[] = []
      for (const { file } of sources) {
        if (file.status === 'added') { await removeCachedFile(file.id); removedIds.push(file.id) }
        else { const next = { ...file, status: 'deleted' as const, updatedAt: Date.now() }; await putCachedFile(next); deleted.push(next) }
      }
      setCachedFiles((current) => [...current.filter((file) => !removedIds.includes(file.id) && !deleted.some((item) => item.id === file.id)), ...deleted].sort((a, b) => a.path.localeCompare(b.path)))
      if (target.type === 'folder') {
        const next = virtualFolders.filter((folder) => folder !== target.path && !folder.startsWith(`${target.path}/`))
        setVirtualFolders(next); saveVirtualFolders(repoKeyOf(githubConfig), next)
      }
      if (activeRepoPath && (activeRepoPath === target.path || activeRepoPath.startsWith(`${target.path}/`))) { setActiveRepoPath(null); setEditorView('repository') }
      setGithubNotice('已标记删除，点击同步后写入仓库')
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '删除失败')
    } finally { setGithubBusyAction(null) }
  }

  const pasteRepositoryClipboard = async (folder: string) => {
    if (!repositoryClipboard) return
    const nextRoot = joinPath(folder, repositoryClipboard.target.name)
    await relocateRepositoryTarget(repositoryClipboard.target, nextRoot, repositoryClipboard.mode === 'copy')
    if (repositoryClipboard.mode === 'cut') setRepositoryClipboard(null)
  }

  const normalizeRepositoryDropFolder = (target: RepositoryTarget, folder: string) => {
    if (target.type === 'root' || folder === parentPath(target.path)) return null
    if (target.type === 'folder' && (folder === target.path || folder.startsWith(`${target.path}/`))) return null
    return folder
  }

  const repositoryDropFolderAt = (x: number, y: number) => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-repository-type]')
    if (!row) return null
    const path = row.dataset.repositoryPath || ''
    return row.dataset.repositoryType === 'file' ? parentPath(path) : path
  }

  const moveRepositoryTargetToFolder = async (target: RepositoryTarget, folder: string) => {
    const destination = normalizeRepositoryDropFolder(target, folder)
    if (destination === null) return
    await relocateRepositoryTarget(target, joinPath(destination, target.name), false)
  }

  const dropRepositoryTarget = async (folder: string) => {
    if (repositoryCommitRef) return
    const target = draggedRepositoryTarget
    setDraggedRepositoryTarget(null)
    setRepositoryDropFolder(null)
    if (!target) return
    await moveRepositoryTargetToFolder(target, folder)
  }

  const showRepositoryMenu = (x: number, y: number, target: RepositoryTarget) => {
    setRepositoryHistory(null)
    setRepositoryMenu({ x, y, target })
  }

  const openRepositoryMenu = (event: React.MouseEvent, target: RepositoryTarget) => {
    event.preventDefault(); event.stopPropagation()
    if (repositoryCommitRef || repositoryTouchGestureRef.current) return
    showRepositoryMenu(event.clientX, event.clientY, target)
  }

  const cancelRepositoryTouchGesture = () => {
    const gesture = repositoryTouchGestureRef.current
    if (!gesture) return
    window.clearTimeout(gesture.timer)
    gesture.element.draggable = gesture.originalDraggable
    repositoryTouchGestureRef.current = null
    setRepositoryTouchDrag(null)
  }

  const startRepositoryTouch = (event: React.TouchEvent<HTMLElement>, target: RepositoryTarget) => {
    if (repositoryCommitRef || event.touches.length !== 1 || (event.target as HTMLElement).closest('input')) return
    event.stopPropagation()
    cancelRepositoryTouchGesture()
    suppressRepositoryClickRef.current = false
    const touch = event.touches[0]
    const element = event.currentTarget
    const gesture = {
      target,
      element,
      originalDraggable: element.draggable,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastY: touch.clientY,
      longPressed: false,
      dragging: false,
      dropFolder: null as string | null,
      timer: 0,
    }
    element.draggable = false
    gesture.timer = window.setTimeout(() => {
      if (repositoryTouchGestureRef.current !== gesture) return
      gesture.longPressed = true
      setRepositoryTouchDrag({ target, dropFolder: null, dragging: false, x: gesture.lastX, y: gesture.lastY })
    }, 450)
    repositoryTouchGestureRef.current = gesture
  }

  const moveRepositoryTouch = (event: React.TouchEvent<HTMLElement>) => {
    const gesture = repositoryTouchGestureRef.current
    if (!gesture || event.touches.length !== 1) return
    const touch = event.touches[0]
    gesture.lastX = touch.clientX
    gesture.lastY = touch.clientY
    const distance = Math.hypot(touch.clientX - gesture.startX, touch.clientY - gesture.startY)
    if (!gesture.longPressed) {
      if (distance > 10) cancelRepositoryTouchGesture()
      return
    }
    event.preventDefault()
    if (distance > 12) gesture.dragging = true
    if (!gesture.dragging) return
    const hoveredFolder = repositoryDropFolderAt(touch.clientX, touch.clientY)
    gesture.dropFolder = hoveredFolder === null ? null : normalizeRepositoryDropFolder(gesture.target, hoveredFolder)
    setRepositoryTouchDrag({ target: gesture.target, dropFolder: gesture.dropFolder, dragging: true, x: touch.clientX, y: touch.clientY })
  }

  const endRepositoryTouch = (event: React.TouchEvent<HTMLElement>) => {
    const gesture = repositoryTouchGestureRef.current
    if (!gesture) return
    window.clearTimeout(gesture.timer)
    gesture.element.draggable = gesture.originalDraggable
    repositoryTouchGestureRef.current = null
    setRepositoryTouchDrag(null)
    if (!gesture.longPressed) return
    event.preventDefault(); event.stopPropagation()
    suppressRepositoryClickRef.current = true
    window.setTimeout(() => { suppressRepositoryClickRef.current = false }, 400)
    if (gesture.dragging && gesture.dropFolder !== null) void moveRepositoryTargetToFolder(gesture.target, gesture.dropFolder)
    else if (!gesture.dragging) showRepositoryMenu(gesture.lastX, gesture.lastY, gesture.target)
  }

  const consumeRepositoryLongPressClick = () => {
    if (!suppressRepositoryClickRef.current) return false
    suppressRepositoryClickRef.current = false
    return true
  }

  const pushRepositoryChanges = async (selection?: AgentCommitSelection[], branch?: string): Promise<AgentCommitResult> => {
    if (!githubConfig) return { ok: false, error: '请先绑定 Git 仓库' }
    const activeProviderCaps = getProviderCapabilities(githubConfig.provider || 'github')
    if (activeProviderCaps.readOnly) {
      const msg = activeProviderCaps.limitationNote || '当前平台处于只读模式，已禁用多文件推送以保护数据一致性。'
      setGithubError(msg)
      return { ok: false, error: msg }
    }
    if (selection && (branch !== githubConfig.branch || repositoryCommitRef)) return { ok: false, error: '目标分支已切换或正在查看历史版本。' }
    setGithubBusyAction('sync'); setGithubError(''); setGithubNotice('')
    try {
      const snapshot = cachedFilesRef.current
      const filesToPush = selection ? selection.map((approved) => {
        const file = snapshot.find((item) => item.path === approved.path)
        if (!file || file.content !== approved.content || (file.status !== 'modified' && file.status !== 'added') || file.originalPath !== file.path) {
          throw new Error(`待提交内容已变化：${approved.path}`)
        }
        return file
      }) : snapshot
      const result = await pushCachedChanges(githubConfig, filesToPush)
      const refreshed = await listRemoteMarkdown(githubConfig)
      setRemoteHead(refreshed.head); setRemoteFiles(refreshed.files)
      if (selection) {
        const sent = new Map(filesToPush.map((file) => [file.id, file]))
        const updated = cachedFilesRef.current.map((file) => {
          const pushed = sent.get(file.id)
          if (!pushed) {
            return refreshed.head === result.commitSha && file.baseCommit === filesToPush[0]?.baseCommit
              ? { ...file, baseCommit: result.commitSha } : file
          }
          const remote = refreshed.files.find((item) => item.path === pushed.path)
          if (refreshed.head !== result.commitSha || !remote) return file
          return { ...file, baseContent: pushed.content, baseSha: remote.sha, baseCommit: result.commitSha,
            status: file.content === pushed.content ? 'clean' as const : 'modified' as const }
        })
        await Promise.all(updated.filter((file, index) => file !== cachedFilesRef.current[index]).map(putCachedFile))
        cachedFilesRef.current = updated
        setCachedFiles(updated)
        setGithubNotice(`已推送：${result.message}`)
        return { ok: true, commitSha: result.commitSha, message: result.message }
      }
      const deletedFiles = filesToPush.filter((file) => file.status === 'deleted')
      await Promise.all(deletedFiles.map((file) => removeCachedFile(file.id)))
      const cleanFiles = filesToPush.filter((file) => file.status !== 'deleted').map((file) => {
        const remote = refreshed.files.find((item) => item.path === file.path)
        return { ...file, originalPath: file.path, baseContent: file.content, baseSha: remote?.sha || file.baseSha, baseCommit: result.commitSha, status: 'clean' as const, updatedAt: Date.now() }
      })
      await Promise.all(cleanFiles.map(putCachedFile))
      cachedFilesRef.current = cleanFiles
      setCachedFiles(cleanFiles)
      setVirtualFolders([])
      saveVirtualFolders(repoKeyOf(githubConfig), [])
      setGithubNotice(`已推送：${result.message}`)
      return { ok: true, commitSha: result.commitSha, message: result.message }
    } catch (error) {
      const message = error instanceof Error ? error.message : '推送失败'
      setGithubError(isAuthFailure(error) ? `${message}（可在仓库设置中点击“切换授权方式”重新授权，所有本地草稿已保留）` : message)
      return { ok: false, error: message }
    } finally { setGithubBusyAction(null) }
  }

  const discardRepositoryChanges = async () => {
    if (!githubConfig || !window.confirm(t('放弃当前仓库的全部本地修改，并恢复到远程最新 commit？'))) return
    setGithubBusyAction('discard'); setGithubError(''); setGithubNotice('')
    try {
      const refreshed = await listRemoteMarkdown(githubConfig)
      const activeFile = activeRepoPath ? cachedFiles.find((file) => file.path === activeRepoPath) : undefined
      const cachedRemotePaths = new Set(cachedFiles.filter((file) => file.status !== 'added').map((file) => file.originalPath))
      const filesToRestore = refreshed.files.filter((remote) => cachedRemotePaths.has(remote.path))
      await Promise.all(cachedFiles.map((file) => removeCachedFile(file.id)))
      const restored = await Promise.all(filesToRestore.map((remote) => downloadMarkdown(githubConfig, remote, refreshed.head)))
      await Promise.all(restored.map(putCachedFile))
      setRemoteHead(refreshed.head); setRemoteFiles(refreshed.files); setCachedFiles(restored.sort((a, b) => a.path.localeCompare(b.path)))
      setVirtualFolders([]); saveVirtualFolders(repoKeyOf(githubConfig), [])
      setRepositoryClipboard(null); setCollapsedFolders(new Set())
      const restoredActive = activeFile ? restored.find((file) => file.path === activeFile.originalPath) : undefined
      if (restoredActive) activateCachedFile(restoredActive)
      else if (activeRepoPath) { setActiveRepoPath(null); setEditorView('repository') }
      setGithubNotice('已放弃本地修改，并恢复到远程最新 commit')
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '放弃修改失败')
    } finally { setGithubBusyAction(null) }
  }

  const discardRepositoryFile = async (target: RepositoryTarget) => {
    if (!githubConfig || target.type !== 'file') return
    const row = buildRepositoryRows(remoteFiles, cachedFilesRef.current, virtualFolders, new Set()).find((item) => item.type === 'file' && item.path === target.path)
    const file = row?.cached
    if (!file || file.status === 'clean' || !window.confirm(t(`放弃“${target.name}”的本地修改？`))) return
    remoteCacheRevisionRef.current.set(file.path, (remoteCacheRevisionRef.current.get(file.path) || 0) + 1)
    setGithubBusyAction('discard'); setGithubError(''); setGithubNotice('')
    try {
      await remoteCacheQueueRef.current.get(file.path)?.catch(() => {})
      let nextFiles: CachedMarkdownFile[]
      let restored: CachedMarkdownFile | null = null
      if (file.status === 'added') {
        await removeCachedFile(file.id)
        nextFiles = cachedFilesRef.current.filter((item) => item.id !== file.id)
      } else {
        restored = {
          ...file,
          id: `${file.repoKey}:${file.originalPath}`,
          path: file.originalPath,
          content: file.baseContent,
          status: 'clean',
          updatedAt: Date.now(),
        }
        if (restored.id !== file.id) await removeCachedFile(file.id)
        await putCachedFile(restored)
        nextFiles = cachedFilesRef.current.filter((item) => item.id !== file.id && item.id !== restored!.id).concat(restored).sort((left, right) => left.path.localeCompare(right.path))
      }
      cachedFilesRef.current = nextFiles
      setCachedFiles(nextFiles)
      const affectedTabs = (tab: DocumentTab) => tab.repositoryPath === file.path
      const nextTabs = restored
        ? documentTabsRef.current.map((tab) => affectedTabs(tab) ? { ...tab, name: restored!.path, content: restored!.content, savedContent: restored!.content, repositoryPath: restored!.path, sourceKey: `repository:${file.repoKey}:${restored!.path}` } : tab)
        : documentTabsRef.current.filter((tab) => !affectedTabs(tab))
      documentTabsRef.current = nextTabs
      setDocumentTabs(nextTabs)
      const active = nextTabs.find((tab) => tab.id === activeTabId) || nextTabs[0]
      if (!active) {
        setActiveTabId('')
        displayNoOpenDocument()
      } else if (affectedTabs(activeDocumentTab || active) || !nextTabs.some((tab) => tab.id === activeTabId)) {
        setActiveTabId(active.id)
        displayDocumentTab(active)
      }
      setGithubNotice(`已放弃 ${target.name} 的修改`)
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '放弃文件修改失败')
    } finally { setGithubBusyAction(null) }
  }

  const openGitHubPanel = () => {
    setGithubError(''); setGithubNotice('')
    if (repositorySource === 'local') {
      if (!localGitState.activeId) { setRepositorySettingsTab('local'); setActivePanel('github'); return }
      setEditorView('repository')
      void refreshLocalGitState()
      return
    }
    if (!githubConfig) { setActivePanel('github'); return }
    setEditorView('repository')
    setGithubBusyAction('load-repository')
    void refreshRepository(githubConfig)
      .catch((error) => setGithubError(error instanceof Error ? error.message : '刷新仓库失败'))
      .finally(() => setGithubBusyAction(null))
  }

  const refreshRepositoryView = async () => {
    if (!githubConfig) return
    setGithubBusyAction('refresh'); setGithubError(''); setGithubNotice('')
    try {
      await refreshRepository(githubConfig)
      setRepositoryCommitRef(null)
      setActiveRepoPath(null)
      setGithubNotice('仓库文件列表已刷新')
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '刷新仓库失败')
    } finally { setGithubBusyAction(null) }
  }

  const revealMobileEditor = () => {
    if (desktopApi() || !touchSelectionMode) return
    setEditorView('markdown')
    setMobilePane('editor')
  }

  const openRepositoryRow = (row: RepositoryRow) => {
    if (row.remote) {
      const remote = row.remote
      void (async () => {
        await (repositoryCommitRef ? openRepositoryRevisionFile(remote, repositoryCommitRef) : openRepositoryFile(remote))
        revealMobileEditor()
      })()
    } else if (row.cached) {
      activateCachedFile(row.cached)
      revealMobileEditor()
    }
  }

  const openRepositoryHistory = async (target: RepositoryTarget, x: number, y: number) => {
    if (!githubConfig || target.type !== 'file') return
    const state: RepositoryHistoryState = {
      target,
      x: Math.max(8, Math.min(x, window.innerWidth - 428)),
      y: Math.max(8, Math.min(y, window.innerHeight - 568)),
      commits: [],
      loading: true,
      error: '',
    }
    setRepositoryMenu(null)
    setRepositoryHistory(state)
    try {
      const commits = await listFileCommits(githubConfig, target.path)
      setRepositoryHistory((current) => current?.target.path === target.path ? { ...current, commits, loading: false } : current)
    } catch (error) {
      setRepositoryHistory((current) => current?.target.path === target.path ? { ...current, loading: false, error: error instanceof Error ? error.message : '读取提交历史失败' } : current)
    }
  }

  const openRepositoryHistoryVersion = async (commit: GitHubFileCommit) => {
    const history = repositoryHistory
    if (!githubConfig || !history || history.target.type !== 'file') return
    setRepositoryHistory((current) => current ? { ...current, loading: true, error: '' } : current)
    try {
      const content = await downloadMarkdownAtCommit(githubConfig, history.target.path, commit.sha)
      activateHistoricalFile(content, history.target.path, commit.sha)
      setRepositoryHistory(null)
    } catch (error) {
      setRepositoryHistory((current) => current ? { ...current, loading: false, error: error instanceof Error ? error.message : '打开历史版本失败' } : current)
    }
  }

  const openRepositoryRevisionFile = async (remote: RemoteMarkdownFile, commitSha: string) => {
    if (!githubConfig) return
    setRepositoryLoadingPath(remote.path)
    setGithubBusyAction('open-history-file'); setGithubError(''); setGithubNotice('')
    try {
      const content = await downloadMarkdownAtCommit(githubConfig, remote.path, commitSha)
      activateHistoricalFile(content, remote.path, commitSha)
      setActivePanel(null)
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : '下载历史文件失败')
    } finally { setRepositoryLoadingPath(null); setGithubBusyAction(null) }
  }

  const openRepositoryGraph = async () => {
    if (!githubConfig) return
    setRepositoryGraph((current) => ({ branches: current?.branches || [], commits: current?.commits || [], loading: true, error: '' }))
    setRepositoryGraphBranchesOpen(false)
    try {
      const [branches, commits] = await Promise.all([listRepositoryBranches(githubConfig), listRepositoryCommits(githubConfig, githubConfig.branch)])
      setRepositoryGraph({ branches, commits, loading: false, error: '' })
    } catch (error) {
      setRepositoryGraph((current) => ({ branches: current?.branches || [], commits: current?.commits || [], loading: false, error: error instanceof Error ? error.message : '读取仓库提交历史失败' }))
    }
  }

  const switchRepositoryBranch = async (branch: GitHubBranch) => {
    if (!githubConfig || (branch.name === githubConfig.branch && !repositoryCommitRef)) {
      setRepositoryGraphBranchesOpen(false)
      return
    }
    const nextConfig = { ...githubConfig, branch: branch.name }
    setRepositoryGraphBranchesOpen(false)
    setGithubBusyAction('switch-branch'); setGithubError(''); setGithubNotice('')
    setRepositoryGraph((current) => current ? { ...current, commits: [], loading: true, error: '' } : current)
    try {
      const [refreshed, commits] = await Promise.all([refreshRepository(nextConfig), listRepositoryCommits(nextConfig, branch.name)])
      setRepositoryCommitRef(null)
      setActiveRepoPath(null)
      saveGitHubConfig(nextConfig)
      setGithubConfig(nextConfig)
      const nextProfiles = githubProfiles.map((profile) => profile.id === repositoryProfileId(nextConfig) ? { ...profile, config: nextConfig, updatedAt: Date.now() } : profile)
      setGithubProfiles(nextProfiles)
      void saveStoredGitHubProfiles(nextProfiles)
      setRepositoryGraph((current) => current ? { ...current, commits, loading: false, error: '' } : current)
      setGithubNotice(`已切换到分支 ${branch.name}`)
      setRemoteHead(refreshed.head)
    } catch (error) {
      setRepositoryGraph((current) => current ? { ...current, loading: false, error: error instanceof Error ? error.message : '切换分支失败' } : current)
      setGithubError(error instanceof Error ? error.message : '切换分支失败')
    } finally { setGithubBusyAction(null) }
  }

  const openRepositoryCommit = async (commit: GitHubRepositoryCommit) => {
    if (!githubConfig) return
    const branchHeadSha = repositoryGraph?.branches.find((branch) => branch.name === githubConfig.branch)?.sha
    const isLatestCommit = commit.sha === branchHeadSha || (!repositoryCommitRef && commit.sha === remoteHead)
    setGithubBusyAction('open-commit'); setGithubError(''); setGithubNotice('')
    if (!isLatestCommit) setRepositoryCommitRef(commit.sha)
    setRemoteHead('')
    setRemoteFiles([])
    setActiveRepoPath(null)
    setRepositoryMenu(null)
    setRepositoryHistory(null)
    setDraggedRepositoryTarget(null)
    setRepositoryDropFolder(null)
    setRepositoryGraph(null)
    try {
      const result = await (isLatestCommit ? refreshRepository(githubConfig) : listRemoteMarkdown(githubConfig, commit.sha))
      setRemoteHead(result.head)
      setRemoteFiles(result.files)
      setRepositoryCommitRef(isLatestCommit ? null : commit.sha)
      setEditorView('repository')
      setGithubNotice(isLatestCommit ? '已回到最新 commit，可继续编辑并查看 Git 状态' : `正在查看 commit ${commit.sha.slice(0, 7)} 的文件状态`)
    } catch (error) {
      setRepositoryCommitRef(isLatestCommit ? repositoryCommitRef : commit.sha)
      setGithubError(error instanceof Error ? error.message : '切换到 commit 失败')
    } finally { setGithubBusyAction(null) }
  }

  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!showMindmapCanvas || !svg) return
    const mm = Markmap.create(svg)
    mmRef.current = mm
    lastRenderedMarkmapTabIdRef.current = null
    let fitTimer = 0
    const observer = new ResizeObserver(() => {
      window.clearTimeout(fitTimer)
      fitTimer = window.setTimeout(() => {
        const { width, height } = svg.getBoundingClientRect()
        if (width > 0 && height > 0 && mm.getData()) void mm.fit()
      }, 160)
    })
    observer.observe(svg)
    return () => {
      observer.disconnect()
      window.clearTimeout(fitTimer)
      if (imageRelayoutTimerRef.current !== null) window.clearTimeout(imageRelayoutTimerRef.current)
      mm.destroy(); mmRef.current = null
    }
  }, [documentMode, showMindmapCanvas])

  useEffect(() => {
    const syncAfterDelete = (event: KeyboardEvent) => {
      if (!['Delete', 'Backspace'].includes(event.key)) return
      const active = document.activeElement as HTMLElement | null
      const isTextEditing = active?.tagName === 'INPUT' || active?.tagName === 'TEXTAREA' || active?.isContentEditable || active?.classList.contains('cm-content')
      if (!isTextEditing) window.setTimeout(syncFromMap, 0)
    }
    document.addEventListener('keydown', syncAfterDelete)
    return () => document.removeEventListener('keydown', syncAfterDelete)
  }, [syncFromMap])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setRenderedMarkdown(markdown)
      setSaveState('saved')
    }, 180)
    return () => window.clearTimeout(timer)
  }, [markdown])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get('markmapBench') !== '1') return
    const bridge = {
      isReady: () => Boolean(mmRef.current && svgRef.current),
      getMarkdown: () => markdownRef.current,
      setMarkdown: (next: string, opts?: { immediate?: boolean }) => {
        markdownRef.current = next
        setMarkdown(next)
        if (opts?.immediate) setRenderedMarkdown(next)
      },
      waitForRender: async (minSeq?: number) => {
        const deadline = performance.now() + 30000
        if (typeof minSeq === 'number') {
          while (markmapRenderSeqRef.current < minSeq && performance.now() < deadline) {
            await new Promise((r) => setTimeout(r, 16))
          }
        }
        const p = markmapRenderRef.current
        if (p) await p
      },
      getRenderSeq: () => markmapRenderSeqRef.current,
      getMarkmap: () => mmRef.current,
      getDiagnostics: () => mmRef.current ? { ...mmRef.current.diagnostics } : null,
      resetDiagnostics: () => {
        const mm = mmRef.current
        if (!mm) return
        mm.diagnostics.enabled = true
        mm.resetDiagnostics()
      },
      setSettings: (patch: Partial<AppSettings> & { markmapEnhancedTheme?: boolean }) => setSettings((current) => {
        const { markmapEnhancedTheme, ...rest } = patch
        const next: AppSettings = { ...current, ...rest }
        if (rest.markmapNodeStyle === undefined && typeof markmapEnhancedTheme === 'boolean') {
          next.markmapNodeStyle = markmapEnhancedTheme ? 'cards' : 'classic'
        }
        return next
      }),
      getSettings: () => settings,
      setTransform: (x: number, y: number, k: number) => {
        const mm = mmRef.current
        const svg = svgRef.current
        if (!mm || !svg) return
        mm.handleZoom({ transform: { x, y, k, toString: () => `translate(${x},${y}) scale(${k})` } })
      },
      toggleBranchByIndex: async (index = 0, recursive = false) => {
        const mm = mmRef.current
        const root = mm?.getData()
        if (!mm || !root) return false
        const branch = (root.children || []).filter((child) => child.children?.length)[index]
        if (!branch) return false
        await mm.toggleNode(branch, recursive)
        return true
      },
      exportTestArtifact: async (format: ExportFormat, opts?: { scale?: number; transparent?: boolean; mermaid?: boolean }) => {
        if (!benchExportRef.current) throw new Error('Export bridge not ready')
        return benchExportRef.current(format, opts)
      },
    };
    (window as unknown as Record<string, unknown>).__MARKMAP_BENCH__ = bridge
    return () => { delete (window as unknown as Record<string, unknown>).__MARKMAP_BENCH__ }
  }, [settings])

  useEffect(() => {
    if (activePanel !== 'help') return
    const moveWithKeyboard = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      setHelpTipIndex((current) => (current + (event.key === 'ArrowRight' ? 1 : -1) + HELP_TIP_COUNT) % HELP_TIP_COUNT)
    }
    window.addEventListener('keydown', moveWithKeyboard)
    return () => window.removeEventListener('keydown', moveWithKeyboard)
  }, [activePanel])

  useEffect(() => {
    if (activePanel !== 'about') return
    const api = desktopApi()
    if (!api) return
    let current = true
    void api.getAppInfo().then((info) => {
      if (current) setDesktopAppInfo(info)
    }).catch(() => undefined)
    return () => { current = false }
  }, [activePanel])

  useEffect(() => {
    if (!activePanel) return
    panelReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const frame = window.requestAnimationFrame(() => settingsPanelRef.current?.focus())
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (repositorySaveMode) cancelRepositorySave()
      setActivePanel(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('keydown', closeOnEscape)
      panelReturnFocusRef.current?.focus()
    }
  }, [activePanel, repositorySaveMode])

  useEffect(() => {
    if (!githubConfig) return
    const key = repoKeyOf(githubConfig)
    void listCachedFiles(key).then((files) => {
      setCachedFiles(files)
      setVirtualFolders(loadVirtualFolders(key))
      setCollapsedFolders(new Set())
    }).catch(() => setGithubError('无法读取本地仓库缓存'))
  }, [githubConfig])

  useEffect(() => {
    if (!repositoryMenu && !repositoryHistory && !localRepositoryMenu && !localRepositoryHistory) return
    const closePopovers = () => { setRepositoryMenu(null); setRepositoryHistory(null); setLocalRepositoryMenu(null); setLocalRepositoryHistory(null) }
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closePopovers() }
    window.addEventListener('pointerdown', closePopovers)
    window.addEventListener('keydown', closeOnEscape)
    return () => { window.removeEventListener('pointerdown', closePopovers); window.removeEventListener('keydown', closeOnEscape) }
  }, [repositoryMenu, repositoryHistory, localRepositoryMenu, localRepositoryHistory])

  useEffect(() => {
    if (!selectionMenu) return
    const closeMenu = (event?: PointerEvent) => {
      if (event?.target instanceof Element && event.target.closest('.selection-action-menu')) return
      setSelectionMenu(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeMenu() }
    window.addEventListener('pointerdown', closeMenu)
    window.addEventListener('keydown', closeOnEscape)
    return () => { window.removeEventListener('pointerdown', closeMenu); window.removeEventListener('keydown', closeOnEscape) }
  }, [selectionMenu])

  useEffect(() => {
    if (!linkNotice) return
    const timer = window.setTimeout(() => setLinkNotice(''), 4200)
    return () => window.clearTimeout(timer)
  }, [linkNotice])

  useEffect(() => {
    const currentPath = activeLocalFile?.path || activeRepoPath || fileName
    if (!pendingRepositoryNavigation || currentPath !== pendingRepositoryNavigation.path || activeLocalFile?.repositoryId !== pendingRepositoryNavigation.localRepositoryId) return
    let disposed = false
    const timer = window.setTimeout(() => {
      if (disposed) return
      const { fragment } = pendingRepositoryNavigation
      const heading = fragment ? resolveHeading(indexRepositoryNote(currentPath, markdown), fragment) : undefined
      if (fragment && !heading) {
        setLinkNotice(`${t('目标标题不存在')} · ${fragment}`)
        setPendingRepositoryNavigation(null)
        return
      }
      const line = pendingRepositoryNavigation.line || heading?.line || 1
      if (documentEditorMode === 'visual') visualMarkdownEditorRef.current?.revealLine(line, heading?.text)
      else markdownEditorRef.current?.revealLine(line)
      const mm = mmRef.current
      const root = mm?.getData()
      if (root) {
        let target: typeof root | undefined
        let targetAncestors: Array<typeof root> = []
        const sourceLine = line - 1
        const visit = (node: typeof root, ancestors: Array<typeof root>) => {
          if (node.content.includes(`data-lines="${sourceLine},`)) { target = node; targetAncestors = ancestors; return }
          for (const child of node.children || []) { if (!target) visit(child, [...ancestors, node]) }
        }
        visit(root, [])
        if (target) {
          targetAncestors.forEach((node) => { if (node.payload?.fold) node.payload.fold = 0 })
          void mm?.renderData().then(async () => {
            if (!target || mmRef.current !== mm || activeTabIdRef.current !== activeTabId) return
            await mm.setHighlight(target)
            await mm.centerNode(target, { left: 48, right: 48, top: 48, bottom: 48 })
          })
        }
      }
      setPendingRepositoryNavigation(null)
    }, 280)
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [activeLocalFile, activeRepoPath, activeTabId, documentEditorMode, fileName, markdown, pendingRepositoryNavigation, t])

  useEffect(() => {
    if (!activeRepoPath) return
    const revision = (remoteCacheRevisionRef.current.get(activeRepoPath) || 0) + 1
    remoteCacheRevisionRef.current.set(activeRepoPath, revision)
    const timer = window.setTimeout(() => {
      if (remoteCacheRevisionRef.current.get(activeRepoPath) !== revision) return
      setCachedFiles((current) => {
        const file = current.find((item) => item.path === activeRepoPath)
        if (!file || file.content === markdown) return current
        const next = {
          ...file,
          content: markdown,
          status: (file.status === 'added' ? 'added' : file.originalPath !== file.path ? 'renamed' : markdown === file.baseContent ? 'clean' : 'modified') as CachedMarkdownFile['status'],
          updatedAt: Date.now(),
        }
        const operation = putCachedFile(next).catch(() => setGithubError('本地缓存写入失败'))
        remoteCacheQueueRef.current.set(activeRepoPath, operation)
        return current.map((item) => item.id === next.id ? next : item)
      })
    }, 220)
    return () => window.clearTimeout(timer)
  }, [activeRepoPath, markdown])

  useLayoutEffect(() => {
    if (!showMindmapCanvas) return
    const mm = mmRef.current
    const svg = svgRef.current
    if (!mm || !svg) return
    let disposed = false
    const trackedImages: Array<{ image: HTMLImageElement; onLoad: () => void }> = []
    const relayoutedImageSources = new Set<string>()
    const scheduleRelayout = () => {
      if (disposed) return
      if (imageRelayoutTimerRef.current !== null) window.clearTimeout(imageRelayoutTimerRef.current)
      imageRelayoutTimerRef.current = window.setTimeout(() => {
        imageRelayoutTimerRef.current = null
        if (disposed || mmRef.current !== mm) return
        mm.invalidateMeasureCache()
        void mm.renderData()
      }, 40)
    }
    svg.style.setProperty('--markmap-font', effectiveMarkmapFont)
    const updateMode = lastRenderedMarkmapTabIdRef.current === activeTabId ? 'update' : 'replace'
    const render = async () => {
      if (updateMode === 'update') await waitForFontReady(effectiveMarkmapFont)
      if (disposed) return
      const options = viewOptions(effectiveMarkmapOptions, previewBackgroundColor, documentOwnsBranchColors)
      lastRenderedMarkmapTabIdRef.current = activeTabId
      markmapMermaidImagesRef.current.clear()
      await mm.setData(documentRenderConfig.root, { ...options, renderNodeContent: undefined }, { mode: updateMode, fit: updateMode === 'replace' })
      if (disposed) return
      const { width, height } = svg.getBoundingClientRect()
      svg.querySelectorAll('img').forEach((image) => {
        if (image.complete) return
        const source = image.currentSrc || image.src
        if (!source || relayoutedImageSources.has(source)) return
        const onLoad = () => {
          if (relayoutedImageSources.has(source)) return
          relayoutedImageSources.add(source)
          scheduleRelayout()
        }
        trackedImages.push({ image, onLoad })
        // A failed image must not trigger setData: the next render creates a
        // new failed image and would otherwise start an endless relayout loop.
        image.addEventListener('load', onLoad, { once: true })
      })
      if (settings.previewMermaid) {
        const theme = previewDarkMode ? 'dark' : 'default'
        const { previews, diagrams } = await renderMarkmapMermaidImages(documentRenderConfig.root, theme, mermaidPreviewRenderOptions, t('双击全屏查看 Mermaid 图表'))
        if (disposed || !previews.size) return
        markmapMermaidImagesRef.current = diagrams
        mm.setOptions({ renderNodeContent: (node) => previews.get(node.content) ?? node.content })
        await mm.setData()
        if (!disposed && updateMode === 'replace' && width > 0 && height > 0) void mm.fit(undefined, 0)
      }
    }
    markmapRenderSeqRef.current += 1
    markmapRenderRef.current = render()
    return () => {
      disposed = true
      markmapRenderRef.current = null
      trackedImages.forEach(({ image, onLoad }) => {
        image.removeEventListener('load', onLoad)
      })
      if (imageRelayoutTimerRef.current !== null) {
        window.clearTimeout(imageRelayoutTimerRef.current)
        imageRelayoutTimerRef.current = null
      }
    }
  }, [activeTabId, documentMode, documentOwnsBranchColors, documentRenderConfig, effectiveMarkmapFont, effectiveMarkmapOptions, mermaidPreviewRenderOptions, previewBackgroundColor, previewDarkMode, settings.previewMermaid, showMindmapCanvas, t, viewOptions])

  const openMarkmapMermaidImage = (event: React.MouseEvent<HTMLDivElement>) => {
    const image = event.target
    if (!(image instanceof HTMLImageElement) || !image.matches('.markmap-node img.markmap-mermaid-image')) return
    const diagram = markmapMermaidImagesRef.current.get(image.src)
    if (!diagram) return
    event.preventDefault()
    event.stopPropagation()
    setMermaidViewer(diagram)
  }

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.markdownTheme = activeThemePreset
    const svg = svgRef.current
    if (svg) {
      svg.style.setProperty('--markmap-text-color', previewTextColor)
      svg.style.setProperty('--markmap-circle-open-bg', previewCircleOpenBackground)
      svg.style.setProperty('--markmap-code-bg', previewCodeBackground)
      svg.style.setProperty('--markmap-code-color', previewCodeColor)
      svg.style.setProperty('--markmap-a-color', previewLinkColor)
    }
  }, [activeThemePreset, dark, documentRenderConfig.style, previewCircleOpenBackground, previewCodeBackground, previewCodeColor, previewLinkColor, previewTextColor])

  useEffect(() => {
    const desktop = desktopApi()
    if (!desktop) return
    let active = true
    void desktop.setNativeTheme(settings.themeMode).then(({ shouldUseDarkColors }) => {
      if (!active) return
      setDark(settings.themeMode === 'system' ? shouldUseDarkColors : settings.themeMode === 'dark')
    }).catch(() => {})
    return () => { active = false }
  }, [settings.themeMode])

  useEffect(() => {
    const desktop = desktopApi()
    if (!desktop) {
      delete document.documentElement.dataset.titlebarMaterial
      return
    }
    document.documentElement.dataset.titlebarMaterial = settings.titleBarMaterial ? 'on' : 'off'
    void desktop.setTitleBarMaterial(settings.titleBarMaterial).catch(() => {})
  }, [settings.titleBarMaterial])

  useEffect(() => {
    const desktop = desktopApi()
    if (!desktop || settings.themeMode !== 'system') return
    return desktop.onNativeThemeChanged(({ shouldUseDarkColors, themeSource }) => {
      if (themeSource !== 'system') return
      setDark(shouldUseDarkColors)
    })
  }, [settings.themeMode])

  useEffect(() => {
    if (settings.themeMode !== 'system' || typeof window === 'undefined' || !window.matchMedia) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = () => setDark(media.matches)
    media.addEventListener?.('change', handleChange)
    return () => media.removeEventListener?.('change', handleChange)
  }, [settings.themeMode])

  useEffect(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)) } catch { /* storage may be disabled */ }
  }, [settings])

  useEffect(() => {
    if (!desktopApi() || !desktopWorkspaceRestoredRef.current) return
    const session: DesktopWorkspaceSession = {
      repositorySource,
      editorView,
      localRepositoryId: activeLocalFile?.repositoryId || localGitState.activeId,
      localPath: activeLocalFile?.path || null,
      remotePath: activeRepoPath,
    }
    try { localStorage.setItem(DESKTOP_WORKSPACE_KEY, JSON.stringify(session)) } catch { /* storage may be disabled */ }
  }, [activeLocalFile, activeRepoPath, editorView, localGitState.activeId, repositorySource])

  useEffect(() => {
    const handleFullscreen = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', handleFullscreen)
    return () => document.removeEventListener('fullscreenchange', handleFullscreen)
  }, [])

  useEffect(() => {
    if (!actionMenuOpen) return
    const closeMenu = (event: PointerEvent) => {
      if (!actionsRef.current?.contains(event.target as Node)) setActionMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActionMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [actionMenuOpen])

  useEffect(() => {
    if (!desktopMenuOpen) return
    const closeMenu = (event: PointerEvent) => {
      if (!desktopMenuRef.current?.contains(event.target as Node)) {
        setDesktopMenuOpen(false)
        setDesktopMenuLanguageOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDesktopMenuOpen(false)
        setDesktopMenuLanguageOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', closeOnEscape)
    return () => { document.removeEventListener('pointerdown', closeMenu); document.removeEventListener('keydown', closeOnEscape) }
  }, [desktopMenuOpen])

  const openFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => applyOpenedMarkdown(file.name, String(reader.result || ''), `upload:${file.name}:${file.size}:${file.lastModified}`)
    reader.readAsText(file)
    event.target.value = ''
  }

  const chooseMarkdownFile = useCallback(async () => {
    const desktop = desktopApi()
    if (!desktop) {
      fileInputRef.current?.click()
      return
    }
    const file = await desktop.openMarkdown()
    if (file) applyOpenedMarkdown(file.name, file.content, `desktop:${file.id}`, { desktopFileId: file.id, desktopPath: file.path, savedContent: file.content })
  }, [applyOpenedMarkdown])

  const toggleFullscreen = useCallback(async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }, [])

  useEffect(() => {
    if (activePanel === 'preferences' && preferenceSection === 'shortcuts') return
    setShortcutEditing(null)
    setShortcutNotice('')
    setShortcutConflictId(null)
  }, [activePanel, preferenceSection])

  useEffect(() => {
    if (!shortcutEditing || activePanel !== 'preferences' || preferenceSection !== 'shortcuts') return
    const handleShortcutCapture = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === 'Escape') {
        setShortcutEditing(null)
        setShortcutNotice('')
        return
      }
      const binding = shortcutBindingFromEvent(event)
      if (!binding) return
      const conflict = shortcutDefinitions.find((definition) => definition.id !== shortcutEditing && shortcutBinding(definition.id) === binding)
      if (conflict) {
        setShortcutConflictId(shortcutEditing)
        setShortcutNotice(`${t('快捷键冲突')}：${t(conflict.label)}`)
        return
      }
      setSettings((current) => ({ ...current, shortcuts: { ...current.shortcuts, [shortcutEditing]: binding } }))
      setShortcutEditing(null)
      setShortcutConflictId(null)
      setShortcutNotice(t('快捷键已更新'))
    }
    window.addEventListener('keydown', handleShortcutCapture, true)
    return () => window.removeEventListener('keydown', handleShortcutCapture, true)
  }, [activePanel, preferenceSection, shortcutBinding, shortcutEditing, t])

  useEffect(() => {
    const handleApplicationShortcut = (event: KeyboardEvent) => {
      if (repositoryCreation) return
      if (shortcutEditing && activePanel === 'preferences' && preferenceSection === 'shortcuts') return
      const binding = shortcutBindingFromEvent(event)
      if (!binding) return
      const definition = shortcutDefinitions.find((item) => shortcutBinding(item.id) === binding)
      const activeElement = document.activeElement
      const isTextEditing = isTextEditingElement(activeElement)
      const isDocumentEditor = isDocumentEditorElement(activeElement)
      const visualBlockShortcut = definition ? visualBlockShortcutMap[definition.id] : undefined
      const isVisualDocument = editorView === 'markdown' && documentEditorMode === 'visual' && Boolean(activeElement?.closest('.visual-markdown-editor'))
      const editorOnlyAction = definition && ['undo', 'redo'].includes(definition.id)
      const textAction = definition && ['copy', 'cut', 'paste', 'delete', 'selectAll'].includes(definition.id)
      if (!definition) {
        const changedDefault = shortcutDefinitions.find((item) => hasShortcutOverride(item.id) && defaultShortcutBinding(item.id) === binding)
        if (!changedDefault) return
        if (['undo', 'redo'].includes(changedDefault.id) && isDocumentEditor) { event.preventDefault(); event.stopPropagation() }
        else if (['copy', 'cut', 'paste', 'delete', 'selectAll'].includes(changedDefault.id) && isTextEditing) { event.preventDefault(); event.stopPropagation() }
        return
      }
      if (visualBlockShortcut && !isVisualDocument) return
      if (editorOnlyAction && !isDocumentEditor) return
      if (textAction && !isTextEditing) return
      event.preventDefault()
      event.stopPropagation()
      if (definition.id === 'newTab') createBlankDocumentTab()
      else if (definition.id === 'openFile') void chooseMarkdownFile()
      else if (definition.id === 'save') {
        if (activeLocalFile) void saveActiveLocalDocument()
        else if (!activeRepoPath) void saveStandaloneDocument()
      } else if (definition.id === 'closeTab') closeDocumentTab(activeTabId)
      else if (definition.id === 'undo') undoLastChange()
      else if (definition.id === 'redo') redoLastChange()
      else if (definition.id === 'openPreferences') openPreferencesPanel()
      else if (definition.id === 'toggleFullscreen') void toggleFullscreen()
      else if (visualBlockShortcut) visualMarkdownEditorRef.current?.executeBlockShortcut(visualBlockShortcut)
      else if (['copy', 'cut', 'paste', 'delete', 'selectAll'].includes(definition.id)) void runEditorCommand(definition.id as EditorCommand)
    }
    window.addEventListener('keydown', handleApplicationShortcut, true)
    return () => window.removeEventListener('keydown', handleApplicationShortcut, true)
  }, [activeLocalFile, activePanel, activeRepoPath, activeTabId, chooseMarkdownFile, closeDocumentTab, createBlankDocumentTab, defaultShortcutBinding, documentEditorMode, editorView, hasShortcutOverride, openPreferencesPanel, preferenceSection, redoLastChange, repositoryCreation, runEditorCommand, saveActiveLocalDocument, saveStandaloneDocument, shortcutBinding, shortcutEditing, toggleFullscreen, undoLastChange])

  const startResize = (event: React.PointerEvent) => {
    if (editorHidden || event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const pointerId = event.pointerId
    const controller = new AbortController()
    resizeWidthRef.current = editorWidth
    handle.setPointerCapture(pointerId)
    workspaceRef.current?.classList.add('resizing')
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return
      const rect = workspaceRef.current?.getBoundingClientRect()
      if (!rect) return
      const width = Math.max(24, Math.min(76, ((pointer.clientX - rect.left) / rect.width) * 100))
      resizeWidthRef.current = width
      workspaceRef.current?.style.setProperty('--editor-share', `${width}%`)
    }
    const stop = (pointer?: PointerEvent) => {
      if (controller.signal.aborted) return
      if (pointer && pointer.pointerId !== pointerId) return
      controller.abort()
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
      setEditorWidth(resizeWidthRef.current)
      workspaceRef.current?.classList.remove('resizing')
    }
    document.addEventListener('pointermove', move, { signal: controller.signal })
    document.addEventListener('pointerup', stop, { signal: controller.signal })
    document.addEventListener('pointercancel', stop, { signal: controller.signal })
    window.addEventListener('blur', () => stop(), { signal: controller.signal })
  }

  const resizeWithKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const sizes: Record<string, number> = { ArrowLeft: editorWidth - 4, ArrowRight: editorWidth + 4, Home: 24, End: 76 }
    const width = sizes[event.key]
    if (width === undefined) return
    event.preventDefault()
    setEditorWidth(Math.max(24, Math.min(76, width)))
  }

  const toggleEditor = () => {
    setEditorCollapsed((value) => !value)
  }

  const createExportSvg = (backgroundColor: string, darkMode: boolean, transparentBackground: boolean, renderScale = exportScale) => {
    const svg = svgRef.current
    const mm = mmRef.current
    if (!svg || !mm) throw new Error('思维导图尚未准备好')
    const { x1, y1, x2, y2 } = mm.state.rect
    const padding = 48
    const width = Math.max(1, Math.ceil(x2 - x1 + padding * 2))
    const height = Math.max(1, Math.ceil(y2 - y1 + padding * 2))
    const clone = svg.cloneNode(true) as SVGSVGElement
    clone.querySelectorAll('.markmap-transition-outgoing').forEach((scene) => scene.remove())
    const sceneGroup = Array.from(clone.children).find((element) => element.tagName.toLowerCase() === 'g') as SVGGElement | undefined
    // Export only settled geometry. A user may click export during the short
    // document-reveal window, where opacity and path-dash values are transient.
    clone.style.removeProperty('filter')
    clone.style.removeProperty('transform')
    clone.style.removeProperty('opacity')
    clone.querySelectorAll<SVGGElement>('g.markmap-node').forEach((node) => {
      node.style.removeProperty('opacity')
      node.style.removeProperty('filter')
      node.style.removeProperty('pointer-events')
      node.removeAttribute('visibility')
    })
    clone.querySelectorAll<SVGPathElement>('path.markmap-link').forEach((link) => {
      link.style.removeProperty('opacity')
      link.removeAttribute('visibility')
      link.removeAttribute('stroke-dasharray')
      link.removeAttribute('stroke-dashoffset')
    })
    const tablePadding = clone.querySelectorAll('foreignObject table').length * 20
    const outputHeight = height + tablePadding
    const exportThemePalette = exportPaletteForBackground(previewThemePreset, settings.exportThemePreset)
    const textColor = extractCssColor(cssDeclaration(documentRenderConfig.style, '--markmap-text-color')) || accessibleColor(backgroundColor, exportThemePalette.foreground || (darkMode ? previewLightText : previewDarkText), 4.5)
    const exportCodeBackground = extractCssColor(cssDeclaration(documentRenderConfig.style, '--markmap-code-bg')) || exportThemePalette.codeBackground || codeBackgroundColor(backgroundColor, darkMode)
    const codeColor = extractCssColor(cssDeclaration(documentRenderConfig.style, '--markmap-code-color')) || accessibleColor(exportCodeBackground, exportThemePalette.code || textColor, 4.5)
    const linkColor = extractCssColor(cssDeclaration(documentRenderConfig.style, '--markmap-a-color')) || accessibleLinkColor(backgroundColor, exportThemePalette.link || defaultLinkColor)
    const taskColor = accessibleColor(backgroundColor, exportThemePalette.heading || exportThemePalette.link || defaultLinkColor, 3)
    const taskForeground = accessibleColor(taskColor, '#ffffff', 4.5)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.style.setProperty('--markmap-font', effectiveMarkmapFont)
    clone.style.setProperty('--markmap-text-color', textColor)
    clone.style.setProperty('--markmap-code-bg', exportCodeBackground)
    clone.style.setProperty('--markmap-code-color', codeColor)
    clone.style.setProperty('--markmap-circle-open-bg', darkMode ? '#191c22' : '#ffffff')
    clone.style.setProperty('--markmap-a-color', linkColor)
    if (effectiveMarkmapNodeStyle !== 'classic') postprocessNodeStyleSvg(clone, {
      nodeStyle: effectiveMarkmapNodeStyle,
      themeKey: exportMermaidThemeKey,
      backgroundColor,
      textColor,
      preserveDocumentColors: documentOwnsBranchColors,
    })
    clone.querySelectorAll<SVGTextElement>('text, tspan').forEach((element) => element.style.setProperty('fill', textColor, 'important'))
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
    style.textContent = `${katexStyles}
.markmap-foreign { color: ${textColor} !important; font: ${effectiveMarkmapFont}; }
.markmap-foreign, .markmap-foreign * { color: ${textColor} !important; }
.markmap-foreign a, .markmap-foreign a * { color: ${linkColor} !important; -webkit-text-fill-color: ${linkColor} !important; }
.markmap-foreign table { border-spacing: 0; font-size: .9em; }
.markmap-foreign th, .markmap-foreign td { padding: .3em .55em; }
.markmap-foreign table, .markmap-foreign th, .markmap-foreign td { background: transparent !important; }
.markmap-foreign th { font-weight: 650; }
.markmap-foreign img { display: block; width: auto; max-width: min(28em, 420px); height: auto; max-height: 280px; object-fit: contain; border-radius: 8px; }
.markmap-foreign img[alt$='图标'], .markmap-foreign img[alt$='icon'] { width: 44px; height: 44px; max-width: 44px; max-height: 44px; border-radius: 6px; }
.markmap-foreign pre { max-width: 100%; white-space: pre-wrap !important; overflow-wrap: anywhere !important; word-break: break-word !important; }
.markmap-foreign pre > code { display: block; width: 100%; max-width: 100%; box-sizing: border-box; white-space: inherit !important; overflow-wrap: inherit !important; word-break: inherit !important; }
.markmap-foreign pre, .markmap-foreign code { color: ${codeColor} !important; background: ${exportCodeBackground} !important; }
.markmap-foreign .markmap-task-box { display: inline-block; width: 1em; height: 1em; margin: 0 .35em -.15em 0; border: 1.5px solid ${taskColor}; border-radius: .25em; color: ${taskColor} !important; vertical-align: baseline; }
.markmap-foreign .markmap-task-box[data-checked='true'] { color: ${taskForeground} !important; background: ${taskColor} !important; border-color: ${taskColor} !important; }
.markmap-foreign .markmap-task-box[data-checked='true']::after { content: '✓'; display: block; font-size: .75em; line-height: 1.25em; text-align: center; }
.markmap-collapse-control, .markmap-collapse-hit { cursor: pointer; pointer-events: all; }
${documentRenderConfig.style}
.markmap-node text { fill: ${textColor} !important; }`
    clone.prepend(style)
    clone.setAttribute('viewBox', `${x1 - padding} ${y1 - padding} ${width} ${outputHeight}`)
    clone.setAttribute('width', String(width * renderScale))
    clone.setAttribute('height', String(outputHeight * renderScale))
    clone.querySelectorAll('g.markmap-node[data-path]').forEach((node) => {
      const circle = node.querySelector(':scope > circle')
      if (!circle) return
      circle.classList.add('markmap-collapse-control')
      circle.setAttribute('pointer-events', 'all')
      node.append(circle)
      const hitArea = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      hitArea.setAttribute('class', 'markmap-collapse-hit')
      hitArea.setAttribute('cx', circle.getAttribute('cx') || '0')
      hitArea.setAttribute('cy', circle.getAttribute('cy') || '0')
      hitArea.setAttribute('r', '12')
      hitArea.setAttribute('fill', 'transparent')
      hitArea.setAttribute('stroke', 'none')
      hitArea.setAttribute('pointer-events', 'all')
      node.append(hitArea)
    })
    sceneGroup?.removeAttribute('transform')
    const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    background.setAttribute('x', String(x1 - padding)); background.setAttribute('y', String(y1 - padding))
    background.setAttribute('width', String(width)); background.setAttribute('height', String(outputHeight))
    background.setAttribute('fill', transparentBackground ? 'none' : backgroundColor)
    if (sceneGroup) clone.insertBefore(background, sceneGroup)
    return { source: new XMLSerializer().serializeToString(clone), width, height: outputHeight }
  }

  const prepareExportSvg = async (source: string, darkMode: boolean, backgroundColor: string, transparentBackground = false) => {
    const liveSvg = svgRef.current
    const liveScene = liveSvg
      ? Array.from(liveSvg.children).find((element) => element.tagName.toLowerCase() === 'g' && !element.classList.contains('markmap-transition-outgoing'))
      : null
    const liveForeignObjects = Array.from(liveScene?.querySelectorAll<SVGForeignObjectElement>('foreignObject') || [])
    const documentNode = new DOMParser().parseFromString(source, 'image/svg+xml')
    documentNode.querySelectorAll('style').forEach((style) => { style.textContent = removeExternalFontFaces(style.textContent || '') })
    if (!transparentBackground && !documentOwnsBranchColors) adjustMarkmapLineColors(documentNode, backgroundColor)
    const foreignObjects = Array.from(documentNode.querySelectorAll('foreignObject'))
    foreignObjects.forEach((foreignObject, index) => {
      const liveForeignObject = liveForeignObjects[index]
      const liveContent = liveForeignObject ? getForeignContentElement(liveForeignObject) : null
      const targetContent = foreignObject.firstElementChild?.firstElementChild
      if (liveContent && targetContent) inlineComputedStyles(liveContent, targetContent)
    })
    const exportThemePalette = exportPaletteForBackground(previewThemePreset, settings.exportThemePreset)
    const textColor = extractCssColor(cssDeclaration(documentRenderConfig.style, '--markmap-text-color')) || accessibleColor(backgroundColor, exportThemePalette.foreground || (darkMode ? previewLightText : previewDarkText), 4.5)
    const exportCodeBackground = extractCssColor(cssDeclaration(documentRenderConfig.style, '--markmap-code-bg')) || exportThemePalette.codeBackground || codeBackgroundColor(backgroundColor, darkMode)
    const codeColor = extractCssColor(cssDeclaration(documentRenderConfig.style, '--markmap-code-color')) || accessibleColor(exportCodeBackground, exportThemePalette.code || textColor, 4.5)
    const linkColor = extractCssColor(cssDeclaration(documentRenderConfig.style, '--markmap-a-color')) || accessibleLinkColor(backgroundColor, exportThemePalette.link || defaultLinkColor)
    const appendInlineStyle = (element: Element, declarations: string) => {
      const existing = element.getAttribute('style') || ''
      element.setAttribute('style', `${existing}${existing ? ';' : ''}${declarations}`)
    }
    foreignObjects.forEach((foreignObject) => {
      const content = foreignObject.querySelector('.markmap-foreign') || foreignObject.firstElementChild?.firstElementChild
      if (!content) return
      appendInlineStyle(content, `color:${textColor} !important;-webkit-text-fill-color:${textColor} !important`)
      content.querySelectorAll('a, a *').forEach((element) => appendInlineStyle(element, `color:${linkColor} !important;-webkit-text-fill-color:${linkColor} !important`))
      content.querySelectorAll('pre, code').forEach((element) => appendInlineStyle(element, `color:${codeColor} !important;background-color:${exportCodeBackground} !important`))
      content.querySelectorAll('table, th, td').forEach((element) => appendInlineStyle(element, `background-color:transparent !important`))
      content.querySelectorAll('th').forEach((element) => appendInlineStyle(element, `color:${textColor} !important`))
    })
    const isOrgChart = documentNode.documentElement.getAttribute('data-layout') === 'org-chart'
    const nodeStyleAttr = documentNode.documentElement.getAttribute('data-node-style') || ''
    const isClassic = nodeStyleAttr === 'classic'
    const exportNodes = Array.from(documentNode.querySelectorAll('g.markmap-node[data-path]')).map((element) => {
      const transform = element.getAttribute('transform') || 'translate(0, 0)'
      const match = transform.match(/translate\(\s*(-?[\d.]+)[,\s]+(-?[\d.]+)/)
      const foreignObject = element.querySelector(':scope > foreignObject')
      const extraHeight = foreignObject?.querySelector('table') ? 20 : 0
      const height = Number(foreignObject?.getAttribute('height') || 30) + extraHeight
      if (foreignObject && extraHeight) foreignObject.setAttribute('height', String(height))
      const line = element.querySelector(':scope > line')
      const card = element.querySelector<SVGRectElement>(':scope > .markmap-node-card')
      const nodeCenterAnchor = nodeStyleAttr === 'cards' || nodeStyleAttr === 'minimal' || Boolean(card) || !line
      if (line && extraHeight) {
        line.setAttribute('y1', String(height + .6875))
        line.setAttribute('y2', String(height + .6875))
      }
      if (card && extraHeight) card.setAttribute('height', String(height))
      if (extraHeight) {
        element.querySelectorAll(':scope > circle').forEach((circle) => {
          const nextCy = isOrgChart
            ? height + (isClassic ? .6875 : 0) + 4
            : nodeCenterAnchor
              ? height / 2
              : height + .6875
          circle.setAttribute('cy', String(nextCy))
        })
      }
      return { element, path: element.getAttribute('data-path') || '', x: match ? Number(match[1]) : 0, baseY: match ? Number(match[2]) : 0, height, extraHeight }
    })
    const exportNodeByPath = new Map(exportNodes.map((node) => [node.path, node]))
    const exportPositions = new Map<string, number>()
    if (isOrgChart) {
      // Shift org-chart nodes row-by-row by the tallest table expansion in prior rows
      // so siblings remain horizontally aligned.
      const rows = new Map<number, typeof exportNodes>()
      exportNodes.forEach((node) => {
        const rowKey = Math.round(node.baseY)
        const list = rows.get(rowKey) || []
        list.push(node)
        rows.set(rowKey, list)
      })
      let rowOffset = 0
      Array.from(rows.entries()).sort((a, b) => a[0] - b[0]).forEach(([, rowNodes]) => {
        rowNodes.forEach((node) => {
          const nextY = node.baseY + rowOffset
          exportPositions.set(node.path, nextY)
          node.element.setAttribute('transform', `translate(${node.x}, ${nextY})`)
        })
        rowOffset += Math.max(0, ...rowNodes.map((node) => node.extraHeight))
      })
    } else {
      let exportVerticalOffset = 0
      exportNodes.slice().sort((a, b) => a.baseY - b.baseY).forEach((node) => {
        const nextY = node.baseY + exportVerticalOffset
        exportPositions.set(node.path, nextY)
        node.element.setAttribute('transform', `translate(${node.x}, ${nextY})`)
        exportVerticalOffset += node.extraHeight
      })
    }
    documentNode.querySelectorAll<SVGPathElement>('.markmap-link[data-path]').forEach((link) => {
      const path = link.getAttribute('data-path') || ''
      const node = exportNodeByPath.get(path)
      const parent = exportNodeByPath.get(path.split('.').slice(0, -1).join('.'))
      const numbers = link.getAttribute('d')?.match(/-?[\d.]+/g)?.map(Number) || []
      if (!node || !parent || numbers.length < 8) return
      if (isOrgChart) {
        const sx = numbers[0]
        const sy = (exportPositions.get(parent.path) ?? parent.baseY) + parent.height + (isClassic ? .6875 : 0)
        const tx = numbers[6]
        const ty = exportPositions.get(node.path) ?? node.baseY
        const midY = (sy + ty) / 2
        link.setAttribute('d', `M${sx},${sy}C${sx},${midY},${tx},${midY},${tx},${ty}`)
        return
      }
      const centerAnchor = nodeStyleAttr === 'cards' || nodeStyleAttr === 'minimal' || Boolean(parent.element.querySelector(':scope > .markmap-node-card')) || !parent.element.querySelector(':scope > line')
      const startY = (exportPositions.get(parent.path) ?? parent.baseY) + (centerAnchor ? parent.height / 2 : parent.height + .6875)
      const endY = (exportPositions.get(node.path) ?? node.baseY) + (centerAnchor ? node.height / 2 : node.height + .6875)
      link.setAttribute('d', `M${numbers[0]},${startY}C${numbers[2]},${startY},${numbers[4]},${endY},${numbers[6]},${endY}`)
    })
    const liveInputs = Array.from(svgRef.current?.querySelectorAll<HTMLInputElement>('foreignObject input[type="checkbox"]') || [])
    const inputs = Array.from(documentNode.querySelectorAll('foreignObject input[type="checkbox"]'))
    inputs.forEach((input, index) => {
      const liveInput = liveInputs[index]
      const checked = liveInput?.checked ?? input.hasAttribute('checked')
      const box = documentNode.createElementNS('http://www.w3.org/1999/xhtml', 'span')
      box.setAttribute('class', 'markmap-task-box')
      box.setAttribute('data-checked', String(checked))
      input.replaceWith(box)
    })
    const liveImages = Array.from(svgRef.current?.querySelectorAll<HTMLImageElement>('foreignObject img') || [])
    const images = Array.from(documentNode.querySelectorAll('foreignObject img'))
    await Promise.all(images.map(async (image, index) => {
      const liveImage = liveImages[index]
      const sourceUrl = liveImage?.currentSrc || liveImage?.getAttribute('src') || image.getAttribute('src') || ''
      const resolvedSource = await resolveExportImageSource(sourceUrl)
      if (resolvedSource && resolvedSource !== sourceUrl) image.setAttribute('src', resolvedSource)
    }))
    return new XMLSerializer().serializeToString(documentNode.documentElement)
  }

  const createInteractiveHtml = (source: string, baseName: string, backgroundColor: string, darkMode: boolean) => {
    const safeSource = source.replace(/<\/script/gi, '<\\/script')
  const script = `
<script>
(() => {
  const svg = document.querySelector('svg.markmap');
  if (!svg) return;
  const view = (svg.getAttribute('viewBox') || '0 0 100 100').split(/\\s+/).map(Number);
  const state = { x: view[0], y: view[1], width: view[2], height: view[3], base: view.slice() };
  const isOrgChart = svg.getAttribute('data-layout') === 'org-chart';
  const nodeStyleAttr = svg.getAttribute('data-node-style') || '';
  const isClassic = nodeStyleAttr === 'classic';
  const nodes = Array.from(svg.querySelectorAll('g.markmap-node[data-path]')).map((element) => {
    const transform = element.getAttribute('transform') || 'translate(0, 0)';
    const match = transform.match(/translate\\(\\s*(-?[\\d.]+)[,\\s]+(-?[\\d.]+)/);
    const foreignObject = element.querySelector('foreignObject');
    const card = element.querySelector(':scope > .markmap-node-card');
    const line = element.querySelector(':scope > line');
    const foX = Number(foreignObject?.getAttribute('x') || 0);
    const foW = Number(foreignObject?.getAttribute('width') || 80);
    return {
      element,
      path: element.getAttribute('data-path'),
      x: match ? Number(match[1]) : 0,
      baseY: match ? Number(match[2]) : 0,
      width: Number(card?.getAttribute('width') || (foW + foX * 2)),
      height: Number(card?.getAttribute('height') || foreignObject?.getAttribute('height') || 30),
      card: Boolean(card),
      centerAnchor: nodeStyleAttr === 'cards' || nodeStyleAttr === 'minimal' || Boolean(card) || !line,
      side: element.getAttribute('data-side') || 'right',
      parent: null,
      children: [],
    };
  });
  const nodeByPath = new Map(nodes.map((node) => [node.path, node]));
  nodes.forEach((node) => {
    const parentPath = node.path?.split('.').slice(0, -1).join('.') || '';
    const parent = parentPath ? nodeByPath.get(parentPath) : null;
    if (parent) {
      node.parent = parent;
      parent.children.push(node);
    }
  });
  nodes.forEach((node) => node.children.sort((a, b) => isOrgChart ? a.x - b.x : a.baseY - b.baseY));
  const root = nodeByPath.get('1') || nodes.find((node) => !node.parent) || null;
  let orgLevelGap = 44;
  if (isOrgChart) {
    const sample = nodes.find((node) => node.parent);
    if (sample && sample.parent) {
      const measured = sample.baseY - (sample.parent.baseY + sample.parent.height);
      if (Number.isFinite(measured) && measured > 12) orgLevelGap = measured;
    }
  }
  const links = Array.from(svg.querySelectorAll('.markmap-link[data-path]')).map((element) => ({
    element,
    path: element.getAttribute('data-path'),
    numbers: (element.getAttribute('d') || '').match(/-?[\\d.]+/g)?.map(Number) || [],
  }));
  const render = () => svg.setAttribute('viewBox', state.x + ' ' + state.y + ' ' + state.width + ' ' + state.height);
  const zoom = (factor, clientX, clientY) => {
    const rect = svg.getBoundingClientRect();
    const px = clientX == null ? .5 : (clientX - rect.left) / rect.width;
    const py = clientY == null ? .5 : (clientY - rect.top) / rect.height;
    const worldX = state.x + state.width * px;
    const worldY = state.y + state.height * py;
    state.width = Math.max(state.base[2] * .08, Math.min(state.base[2] * 20, state.width * factor));
    state.height = Math.max(state.base[3] * .08, Math.min(state.base[3] * 20, state.height * factor));
    state.x = worldX - state.width * px;
    state.y = worldY - state.height * py;
    render();
  };
  const fit = () => {
    const visible = nodes.filter((node) => node.element.getAttribute('visibility') !== 'hidden' && Number.parseFloat(node.element.style.opacity || '1') > .01);
    if (!visible.length) {
      state.x = state.base[0]; state.y = state.base[1]; state.width = state.base[2]; state.height = state.base[3]; render(); return;
    }
    const bounds = visible.map((node) => ({ node, point: readTransform(node.element, node.x, node.baseY) }));
    const padding = 48;
    const left = Math.min(...bounds.map(({ point }) => point.x));
    const top = Math.min(...bounds.map(({ point }) => point.y));
    const right = Math.max(...bounds.map(({ node, point }) => point.x + node.width));
    const bottom = Math.max(...bounds.map(({ node, point }) => point.y + node.height));
    state.x = left - padding; state.y = top - padding;
    state.width = Math.max(1, right - left + padding * 2);
    state.height = Math.max(1, bottom - top + padding * 2);
    render();
  };
  const isCollapsed = (node) => node?.element.getAttribute('data-collapsed') === 'true';
  const isHidden = (node) => {
    let current = node?.parent;
    while (current) {
      if (isCollapsed(current)) return true;
      current = current.parent;
    }
    return false;
  };
  const visibleChildren = (node) => (isCollapsed(node) ? [] : node.children);
  const calculateLayout = () => {
    const positions = new Map();
    if (isOrgChart) {
      const siblingGap = nodeStyleAttr === 'cards' ? 26 : 20;
      const subtreeWidth = new Map();
      const measure = (node) => {
        const children = visibleChildren(node);
        if (!children.length) {
          subtreeWidth.set(node.path, node.width);
          return node.width;
        }
        const totalChildren = children.reduce((sum, child) => sum + measure(child), 0) + siblingGap * (children.length - 1);
        const w = Math.max(node.width, totalChildren);
        subtreeWidth.set(node.path, w);
        return w;
      };
      const place = (node, centerX, topY) => {
        positions.set(node.path, { x: centerX - node.width / 2, y: topY });
        const children = visibleChildren(node);
        if (!children.length) return;
        const totalChildren = children.reduce((sum, child) => sum + subtreeWidth.get(child.path), 0) + siblingGap * (children.length - 1);
        let cursorX = centerX - totalChildren / 2;
        const childY = topY + node.height + orgLevelGap;
        children.forEach((child) => {
          const cw = subtreeWidth.get(child.path);
          place(child, cursorX + cw / 2, childY);
          cursorX += cw + siblingGap;
        });
      };
      if (root) {
        measure(root);
        place(root, root.x + root.width / 2, root.baseY);
      } else {
        const topNodes = nodes.filter((node) => !node.parent);
        let cursorX = 0;
        topNodes.forEach((node) => {
          const w = measure(node);
          place(node, cursorX + w / 2, node.baseY);
          cursorX += w + siblingGap;
        });
      }
      return positions;
    }
    const yPositions = new Map();
    const verticalGap = nodes.some((node) => node.card) ? 10 : 6;
    const layoutSide = (branchRoots) => {
      const leaves = [];
      const cursor = { value: 0 };
      const place = (node) => {
        const children = visibleChildren(node);
        if (!children.length) {
          yPositions.set(node.path, cursor.value);
          leaves.push(node);
          cursor.value += node.height + verticalGap;
          return;
        }
        children.forEach(place);
        const first = children[0];
        const last = children[children.length - 1];
        const firstCenter = yPositions.get(first.path) + first.height / 2;
        const lastCenter = yPositions.get(last.path) + last.height / 2;
        yPositions.set(node.path, (firstCenter + lastCenter) / 2 - node.height / 2);
      };
      branchRoots.forEach(place);
      if (root && leaves.length) {
        const contentTop = Math.min(...leaves.map((node) => yPositions.get(node.path)));
        const contentBottom = Math.max(...leaves.map((node) => yPositions.get(node.path) + node.height));
        const offset = root.baseY + root.height / 2 - (contentTop + contentBottom) / 2;
        const visit = (n) => { yPositions.set(n.path, yPositions.get(n.path) + offset); visibleChildren(n).forEach(visit); };
        branchRoots.forEach(visit);
      }
    };
    if (root) {
      if (!isCollapsed(root)) {
        const rightBranches = root.children.filter((c) => c.side !== 'left');
        const leftBranches = root.children.filter((c) => c.side === 'left');
        if (rightBranches.length) layoutSide(rightBranches);
        if (leftBranches.length) layoutSide(leftBranches);
      }
      yPositions.set(root.path, root.baseY);
    } else {
      layoutSide(nodes.filter((node) => !node.parent));
    }
    yPositions.forEach((y, path) => {
      const node = nodeByPath.get(path);
      if (node) positions.set(path, { x: node.x, y });
    });
    return positions;
  };
  const transitionDuration = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 260;
  let animationFrame = 0;
  const easeOut = (value) => 1 - Math.pow(1 - value, 4);
  const readTransform = (element, fallbackX, fallbackY) => {
    const match = (element.getAttribute('transform') || '').match(/translate\\(\\s*(-?[\\d.]+)[,\\s]+(-?[\\d.]+)/);
    return { x: match ? Number(match[1]) : fallbackX, y: match ? Number(match[2]) : fallbackY };
  };
  const readOpacity = (element) => {
    const value = Number.parseFloat(element.style.opacity);
    return Number.isFinite(value) ? value : 1;
  };
  const pathForLink = (link, positions) => {
    const node = nodeByPath.get(link.path);
    const parent = node?.parent;
    if (!node || !parent) return null;
    const parentPos = positions.get(parent.path);
    const nodePos = positions.get(node.path);
    if (!parentPos || !nodePos || !Number.isFinite(parentPos.y) || !Number.isFinite(nodePos.y)) return null;
    if (isOrgChart) {
      const sx = parentPos.x + parent.width / 2;
      const sy = parentPos.y + parent.height + (isClassic ? .6875 : 0);
      const tx = nodePos.x + node.width / 2;
      const ty = nodePos.y;
      const midY = (sy + ty) / 2;
      return [sx, sy, sx, midY, tx, midY, tx, ty];
    }
    const startY = parentPos.y + (parent.centerAnchor ? parent.height / 2 : parent.height + .6875);
    const endY = nodePos.y + (node.centerAnchor ? node.height / 2 : node.height + .6875);
    const numbers = link.numbers;
    return [numbers[0], startY, numbers[2], startY, numbers[4], endY, numbers[6], endY];
  };
  const pathString = (numbers) => 'M' + numbers[0] + ',' + numbers[1] + 'C' + numbers[2] + ',' + numbers[3] + ',' + numbers[4] + ',' + numbers[5] + ',' + numbers[6] + ',' + numbers[7];
  const applyLayout = (animate = false) => {
    const positions = calculateLayout();
    const nodeAnimations = nodes.map((node) => {
      const targetPos = positions.get(node.path);
      const hidden = isHidden(node) || !targetPos;
      const current = readTransform(node.element, node.x, node.baseY);
      const opacity = readOpacity(node.element);
      const slideDir = node.side === 'left' ? -1 : 1;
      const targetX = hidden ? (isOrgChart ? current.x : (opacity > .01 ? current.x - 10 * slideDir : current.x)) : targetPos.x;
      const targetY = hidden ? (isOrgChart && opacity > .01 ? current.y - 10 : current.y) : targetPos.y;
      return { node, hidden, from: { ...current, opacity }, to: { x: targetX, y: targetY, opacity: hidden ? 0 : 1 } };
    });
    const linkAnimations = links.map((link) => {
      const node = nodeByPath.get(link.path);
      const parent = node?.parent;
      const target = pathForLink(link, positions);
      const hidden = !node || !parent || isHidden(node) || isHidden(parent) || !target;
      const current = link.element.getAttribute('d')?.match(/-?[\\d.]+/g)?.map(Number) || [];
      const source = current.length >= 8 ? current.slice(0, 8) : (target || [0, 0, 0, 0, 0, 0, 0, 0]);
      return { link, hidden, from: source, to: hidden ? source : target, fromOpacity: readOpacity(link.element), toOpacity: hidden ? 0 : 1 };
    });
    if (!animate) {
      nodeAnimations.forEach(({ node, hidden, to }) => {
        node.element.setAttribute('transform', 'translate(' + to.x + ', ' + to.y + ')');
        node.element.style.opacity = String(to.opacity);
        node.element.style.pointerEvents = hidden ? 'none' : '';
        node.element.setAttribute('visibility', hidden ? 'hidden' : 'visible');
      });
      linkAnimations.forEach(({ link, hidden, from, to, toOpacity }) => {
        link.element.setAttribute('d', pathString(to || from));
        link.element.style.opacity = String(toOpacity);
        link.element.setAttribute('visibility', hidden ? 'hidden' : 'visible');
      });
      return;
    }
    cancelAnimationFrame(animationFrame);
    nodeAnimations.forEach(({ node, hidden }) => {
      node.element.style.pointerEvents = hidden ? 'none' : '';
      node.element.setAttribute('visibility', 'visible');
    });
    linkAnimations.forEach(({ link }) => link.element.setAttribute('visibility', 'visible'));
    const startedAt = performance.now();
    const tick = (now) => {
      const progress = Math.min(1, (now - startedAt) / transitionDuration);
      const eased = easeOut(progress);
      nodeAnimations.forEach(({ node, from, to }) => {
        const x = from.x + (to.x - from.x) * eased;
        const y = from.y + (to.y - from.y) * eased;
        node.element.setAttribute('transform', 'translate(' + x + ', ' + y + ')');
        node.element.style.opacity = String(from.opacity + (to.opacity - from.opacity) * eased);
      });
      linkAnimations.forEach(({ link, from, to, fromOpacity, toOpacity }) => {
        const numbers = from.map((value, index) => value + (to[index] - value) * eased);
        link.element.setAttribute('d', pathString(numbers));
        link.element.style.opacity = String(fromOpacity + (toOpacity - fromOpacity) * eased);
      });
      if (progress < 1) {
        animationFrame = requestAnimationFrame(tick);
        return;
      }
      nodeAnimations.forEach(({ node, hidden, to }) => {
        node.element.setAttribute('transform', 'translate(' + to.x + ', ' + to.y + ')');
        node.element.style.opacity = String(to.opacity);
        node.element.style.pointerEvents = hidden ? 'none' : '';
        node.element.setAttribute('visibility', hidden ? 'hidden' : 'visible');
      });
      linkAnimations.forEach(({ link, hidden, to, toOpacity }) => {
        link.element.setAttribute('d', pathString(to));
        link.element.style.opacity = String(toOpacity);
        link.element.setAttribute('visibility', hidden ? 'hidden' : 'visible');
      });
      animationFrame = 0;
    };
    animationFrame = requestAnimationFrame(tick);
  };
  svg.addEventListener('wheel', (event) => { event.preventDefault(); zoom(event.deltaY > 0 ? 1.1 : .9, event.clientX, event.clientY); }, { passive: false });
  const toggleNode = (node) => {
    const collapsed = node.getAttribute('data-collapsed') !== 'true';
    node.setAttribute('data-collapsed', String(collapsed));
    applyLayout(true);
  };
  svg.querySelectorAll('circle.markmap-collapse-control, circle.markmap-collapse-hit').forEach((control) => {
    control.addEventListener('pointerup', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const node = control.closest('g.markmap-node[data-path]');
      if (node) toggleNode(node);
    });
  });
  let drag = null;
  svg.addEventListener('pointerdown', (event) => {
    if (event.target.closest && event.target.closest('foreignObject, g.markmap-node')) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    drag = { x: event.clientX, y: event.clientY, viewX: state.x, viewY: state.y };
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const rect = svg.getBoundingClientRect();
    state.x = drag.viewX - (event.clientX - drag.x) * state.width / rect.width;
    state.y = drag.viewY - (event.clientY - drag.y) * state.height / rect.height;
    render();
  });
  svg.addEventListener('pointerup', () => { drag = null; });
  document.querySelector('[data-action="fit"]').addEventListener('click', fit);
  document.querySelector('[data-action="zoom-in"]').addEventListener('click', () => zoom(.8));
  document.querySelector('[data-action="zoom-out"]').addEventListener('click', () => zoom(1.25));
  // The exported SVG already contains the renderer's exact, font-measured
  // layout. Preserve it on load; only recompute after a collapse interaction.
  nodes.forEach((node) => {
    node.element.style.opacity = '1';
    node.element.style.pointerEvents = '';
    node.element.removeAttribute('visibility');
  });
  links.forEach(({ element }) => {
    element.style.opacity = '1';
    element.removeAttribute('visibility');
    element.removeAttribute('stroke-dasharray');
    element.removeAttribute('stroke-dashoffset');
  });
  render();
})();
</script>`
  const toolbarAccent = (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() : '') || '#7056e8';
  const toolbarBackground = darkMode ? 'rgba(24,27,33,0.84)' : 'rgba(255,255,255,0.86)';
  const toolbarColor = darkMode ? '#d5d9e2' : '#4f5664';
  const toolbarBorder = darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(17,24,39,0.12)';
  const toolbarHighlight = darkMode ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.60)';
  const toolbarShadow = darkMode ? '0 10px 28px rgba(0,0,0,0.38),0 2px 6px rgba(0,0,0,0.22)' : '0 8px 24px rgba(10,14,24,0.12),0 1px 4px rgba(10,14,24,0.06)';
  const toolbarAccentBorder = toolbarAccent;
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${baseName}</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:${backgroundColor}}body{font-family:system-ui,sans-serif;user-select:none}svg.markmap{display:block;width:100%;height:100%;touch-action:none}svg.markmap .markmap-node,svg.markmap .markmap-link{transition:none}.markmap-foreign,.markmap-foreign *{user-select:text}.markmap-export-toolbar{position:fixed;z-index:2;top:14px;right:14px;display:flex;flex-direction:column;gap:8px;padding:0;border:0;background:transparent}.markmap-export-toolbar button{display:grid;place-items:center;width:36px;height:36px;padding:0;border:1px solid ${toolbarBorder};border-radius:999px;background:${toolbarBackground};color:${toolbarColor};-webkit-backdrop-filter:blur(16px) saturate(1.32);backdrop-filter:blur(16px) saturate(1.32);box-shadow:${toolbarShadow},inset 0 1px 0 ${toolbarHighlight};cursor:pointer;user-select:none;transition:color 140ms ease,border-color 140ms ease,background-color 140ms ease,transform 200ms cubic-bezier(0.22,1,0.36,1),box-shadow 140ms ease}.markmap-export-toolbar button svg{display:block;width:16px;height:16px}.markmap-export-toolbar button:hover{border-color:${toolbarAccentBorder};color:${toolbarAccent};transform:translateY(-1px) scale(1.06)}.markmap-export-toolbar button:active{transform:scale(0.94)}@media (prefers-reduced-motion:reduce){.markmap-export-toolbar button{transition:none}}</style></head><body><div class="markmap-export-toolbar" aria-label="${locale === 'en-US' ? 'Mind map tools' : '思维导图工具'}"><button type="button" data-action="zoom-in" aria-label="${locale === 'en-US' ? 'Zoom in' : '放大'}" title="${locale === 'en-US' ? 'Zoom in' : '放大'}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button><button type="button" data-action="zoom-out" aria-label="${locale === 'en-US' ? 'Zoom out' : '缩小'}" title="${locale === 'en-US' ? 'Zoom out' : '缩小'}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg></button><button type="button" data-action="fit" aria-label="${locale === 'en-US' ? 'Fit to screen' : '适应画布'}" title="${locale === 'en-US' ? 'Fit to screen' : '适应画布'}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/></svg></button></div>${safeSource}${script}</body></html>`
  }

  const createStandaloneMermaidExportSvg = (source: string, backgroundColor: string, darkMode: boolean, transparentBackground: boolean, renderScale = exportScale) => {
    const documentNode = new DOMParser().parseFromString(source, 'image/svg+xml')
    const root = documentNode.documentElement
    if (root.tagName.toLowerCase() !== 'svg') throw new Error('Mermaid SVG 尚未准备好')
    const viewBox = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number)
    const viewBoxX = Number.isFinite(viewBox[0]) ? viewBox[0] : 0
    const viewBoxY = Number.isFinite(viewBox[1]) ? viewBox[1] : 0
    const size = mermaidViewBoxSize(source)
    const logicalWidth = Math.max(1, Math.ceil(size.w))
    const logicalHeight = Math.max(1, Math.ceil(size.h))
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    root.setAttribute('width', String(Math.max(1, Math.ceil(logicalWidth * renderScale))))
    root.setAttribute('height', String(Math.max(1, Math.ceil(logicalHeight * renderScale))))
    root.setAttribute('viewBox', `${viewBoxX} ${viewBoxY} ${size.w} ${size.h}`)
    const style = documentNode.createElementNS('http://www.w3.org/2000/svg', 'style')
    style.textContent = `text, tspan, .label, .nodeLabel { color: ${darkMode ? previewLightText : previewDarkText}; font-family: ${previewFonts[settings.previewFont].family} !important; font-size: ${settings.previewFontSize}px !important; font-weight: ${settings.previewWeight} !important; }`
    root.prepend(style)
    if (!transparentBackground) {
      const background = documentNode.createElementNS('http://www.w3.org/2000/svg', 'rect')
      background.setAttribute('x', String(viewBoxX)); background.setAttribute('y', String(viewBoxY))
      background.setAttribute('width', String(size.w)); background.setAttribute('height', String(size.h))
      background.setAttribute('fill', backgroundColor)
      root.insertBefore(background, root.firstChild)
    }
    return { source: new XMLSerializer().serializeToString(root), width: logicalWidth, height: logicalHeight }
  }

  const exportPureDocument = async () => {
    setExporting(true)
    setExportError('')
    const baseName = documentStem(fileName) || 'document'
    const desktop = desktopApi()
    const printWindow = documentExportFormat === 'pdf' && !desktop ? openPdfPrintWindow() : null
    try {
      if (documentExportFormat === 'md') {
        await saveBlob(new Blob([markdown], { type: documentMimeType('markdown') }), `${baseName}.md`)
      } else {
        const themeKey: MarkdownThemeKey = documentExportTheme === 'follow' ? activeThemePreset : documentExportTheme
        const html = await renderDocumentHtml({
          markdown,
          title: baseName,
          themeKey,
          fontFamily: previewFonts[settings.visualFont].family,
          fontSize: settings.visualFontSize,
          fontWeight: settings.visualWeight,
          forPrint: documentExportFormat === 'pdf',
          mermaidEnhancedTheme: settings.mermaidEnhancedTheme,
          mermaidVerticalTimeline: settings.mermaidVerticalTimeline,
          mermaidTimelineWidth: settings.mermaidTimelineWidth,
        })
        if (documentExportFormat === 'html') {
          await saveBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `${baseName}.html`)
        } else if (desktop) {
          await desktop.savePdf({ suggestedName: `${baseName}.pdf`, html, width: 794, height: 1123, pageSize: 'A4' })
        } else {
          await printStaticPdf(printWindow, html, t('浏览器阻止了打印窗口，请允许弹出窗口后重试'))
        }
      }
      setActivePanel(null)
    } catch (error) {
      if (printWindow && !printWindow.closed) printWindow.close()
      setExportError(error instanceof Error ? error.message : '导出失败，请重试')
    } finally {
      setExporting(false)
    }
  }

  const formatBitmapDownscaleNotice = (requestedScale: number, effectiveScale: number, pixelWidth: number, pixelHeight: number) => {
    const scaleText = effectiveScale.toFixed(2).replace(/\.?0+$/, '')
    return locale === 'en-US'
      ? `${t('位图导出已自动降档')}: ${requestedScale}× → ${scaleText}× (${pixelWidth}×${pixelHeight} px) to stay within safe canvas limits.`
      : `${t('位图导出已自动降档')}：${requestedScale}× → ${scaleText}×（${pixelWidth}×${pixelHeight} px），以符合浏览器画布安全上限。`
  }

  const bitmapExportMessages = () => ({
    INVALID_DIMENSIONS: t('导出尺寸无效，无法生成图片。'),
    CONTEXT_UNAVAILABLE: t('浏览器无法创建画布上下文，请降低渲染倍率或关闭其他标签页后重试。'),
    IMAGE_DECODE_FAILED: t('SVG 图像解码失败，请检查文档中的图片资源或降低渲染倍率后重试。'),
    CANVAS_TAINTED: t('图像包含跨域受限资源，浏览器阻止导出像素；请使用本地/同源图片或导出为 SVG。'),
    BLOB_GENERATION_FAILED: t('导出文件生成失败，可能是尺寸过大或内存不足。'),
    MEMORY_LIMIT: t('导出图片超出浏览器内存限制，请降低渲染倍率后重试。'),
  })

  const exportDocument = async () => {
    setExporting(true)
    setExportError('')
    setExportNotice('')
    let keepPanelOpenForNotice = false
    const baseName = documentStem(fileName) || (documentMode === 'mermaid' ? 'mermaid' : 'markmap')
    const desktop = desktopApi()
    const printWindow = exportFormat === 'pdf' && !desktop ? openPdfPrintWindow() : null
    try {
      if (documentMode === 'mermaid') {
        if (exportFormat === 'md') {
          await saveBlob(new Blob([markdown], { type: documentMimeType('mermaid') }), `${baseName}.mmd`)
        } else {
          const rendered = await renderMermaidSvg(markdown, mermaidRenderId(`export:${markdown}:${exportDarkMode ? 'dark' : 'default'}`), exportDarkMode ? 'dark' : 'default', {
            enhancedTheme: settings.mermaidEnhancedTheme,
            verticalTimeline: settings.mermaidVerticalTimeline,
            themeKey: exportMermaidThemeKey,
            backgroundColor: exportBackgroundColor,
            width: standaloneMermaidViewer?.source === markdown ? mermaidViewBoxSize(standaloneMermaidViewer.svg).w : 720,
            fontFamily: previewFonts[settings.previewFont].family,
            fontSize: settings.previewFontSize,
            fontWeight: settings.previewWeight,
            timelineWidth: settings.mermaidTimelineWidth,
          })
          const { source, width, height } = createStandaloneMermaidExportSvg(rendered, exportBackgroundColor, exportDarkMode, exportFormat === 'png' && exportTransparentBackground, exportFormat === 'svg' ? exportScale : 1)
          if (exportFormat === 'svg') await saveBlob(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }), `${baseName}.svg`)
          else if (exportFormat === 'pdf') {
            const pdfHtml = createStaticPdfHtml(source, width, height, exportBackgroundColor)
            if (desktop) await desktop.savePdf({ suggestedName: `${baseName}.pdf`, html: pdfHtml, width, height })
            else await printStaticPdf(printWindow, pdfHtml, t('浏览器阻止了打印窗口，请允许弹出窗口后重试'))
          } else {
            const bitmapFormat = exportFormat === 'jpeg' ? 'jpeg' : 'png'
            const { blob, sizing } = await renderSvgToBitmapBlob({
              svgSource: source,
              logicalWidth: width,
              logicalHeight: height,
              requestedScale: exportScale,
              format: bitmapFormat,
              backgroundColor: exportBackgroundColor,
              transparentBackground: bitmapFormat === 'png' && exportTransparentBackground,
              messages: bitmapExportMessages(),
            })
            if (sizing.downscaled) {
              setExportNotice(formatBitmapDownscaleNotice(sizing.requestedScale, sizing.effectiveScale, sizing.pixelWidth, sizing.pixelHeight))
              keepPanelOpenForNotice = true
            }
            await saveBlob(blob, `${baseName}.${bitmapFormat === 'jpeg' ? 'jpg' : 'png'}`)
          }
        }
      } else if (exportFormat === 'md') {
        await saveBlob(new Blob([markdown], { type: documentMimeType('markdown') }), `${baseName}.md`)
      } else {
        const svg = svgRef.current
        const mm = mmRef.current
        if (!svg || !mm) throw new Error('思维导图尚未准备好')
        svg.style.setProperty('--markmap-font', effectiveMarkmapFont)
        await waitForFontReady(effectiveMarkmapFont)
        const render = markmapRenderRef.current
        await render
        if (mmRef.current !== mm || activeTabIdRef.current !== activeTabId || markmapRenderRef.current !== render) throw new Error(t('导出期间文档已切换或更新，请重试'))
        await renderStableMarkmap(mm)
        if (mmRef.current !== mm || activeTabIdRef.current !== activeTabId || markmapRenderRef.current !== render) throw new Error(t('导出期间文档已切换或更新，请重试'))
        const { source, width, height } = createExportSvg(exportBackgroundColor, exportDarkMode, exportUsesTransparentBackground, exportFormat === 'svg' ? exportScale : 1)
        const exportSource = await prepareExportSvg(source, exportDarkMode, exportBackgroundColor, exportUsesTransparentBackground)
        if (exportFormat === 'svg') await saveBlob(new Blob([exportSource], { type: 'image/svg+xml;charset=utf-8' }), `${baseName}.svg`)
        else if (exportFormat === 'pdf') {
          const pdfHtml = createStaticPdfHtml(exportSource, width, height, exportBackgroundColor)
          if (desktop) await desktop.savePdf({ suggestedName: `${baseName}.pdf`, html: pdfHtml, width, height })
          else await printStaticPdf(printWindow, pdfHtml, t('浏览器阻止了打印窗口，请允许弹出窗口后重试'))
        }
        else if (exportFormat === 'html') {
          await saveBlob(new Blob([createInteractiveHtml(exportSource, baseName, exportBackgroundColor, exportDarkMode)], { type: 'text/html;charset=utf-8' }), `${baseName}.html`)
        } else {
          const { blob, sizing } = await renderSvgToBitmapBlob({
            svgSource: exportSource,
            logicalWidth: width,
            logicalHeight: height,
            requestedScale: exportScale,
            format: exportFormat,
            backgroundColor: exportBackgroundColor,
            transparentBackground: exportUsesTransparentBackground,
            messages: bitmapExportMessages(),
          })
          if (sizing.downscaled) {
            setExportNotice(formatBitmapDownscaleNotice(sizing.requestedScale, sizing.effectiveScale, sizing.pixelWidth, sizing.pixelHeight))
            keepPanelOpenForNotice = true
          }
          await saveBlob(blob, `${baseName}.${exportFormat === 'jpeg' ? 'jpg' : 'png'}`)
        }
      }
      if (!keepPanelOpenForNotice) setActivePanel(null)
    } catch (error) {
      if (printWindow && !printWindow.closed) printWindow.close()
      setExportError(error instanceof Error ? error.message : '导出失败，请重试')
    } finally {
      setExporting(false)
    }
  }

  benchExportRef.current = async (format: ExportFormat, opts?: { scale?: number; transparent?: boolean; mermaid?: boolean }) => {
    const scale = opts?.scale ?? exportScale
    const transparent = Boolean(opts?.transparent) && format === 'png'
    if (opts?.mermaid) {
      const rendered = await renderMermaidSvg(markdown, mermaidRenderId(`bench-export:${markdown}`), exportDarkMode ? 'dark' : 'default', {
        enhancedTheme: settings.mermaidEnhancedTheme,
        verticalTimeline: settings.mermaidVerticalTimeline,
        themeKey: exportMermaidThemeKey,
        backgroundColor: exportBackgroundColor,
        width: 720,
        fontFamily: previewFonts[settings.previewFont].family,
        fontSize: settings.previewFontSize,
        fontWeight: settings.previewWeight,
        timelineWidth: settings.mermaidTimelineWidth,
      })
      const { source, width, height } = createStandaloneMermaidExportSvg(rendered, exportBackgroundColor, exportDarkMode, transparent, format === 'svg' ? scale : 1)
      if (format === 'svg') return { format, logicalWidth: width, logicalHeight: height, source }
      if (format === 'pdf') return { format, logicalWidth: width, logicalHeight: height, html: createStaticPdfHtml(source, width, height, exportBackgroundColor) }
      if (format === 'png' || format === 'jpeg') {
        const { blob, sizing } = await renderSvgToBitmapBlob({
          svgSource: source,
          logicalWidth: width,
          logicalHeight: height,
          requestedScale: scale,
          format,
          backgroundColor: exportBackgroundColor,
          transparentBackground: transparent,
          messages: bitmapExportMessages(),
        })
        const bmp = await createImageBitmap(blob)
        const decodedWidth = bmp.width
        const decodedHeight = bmp.height
        const canvas = document.createElement('canvas')
        canvas.width = Math.min(decodedWidth, 64)
        canvas.height = Math.min(decodedHeight, 64)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bmp, 0, 0)
        const sample = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        let nonZero = 0
        let hasTransparent = false
        for (let i = 0; i < sample.length; i += 4) {
          if (sample[i + 3] < 250) hasTransparent = true
          if (sample[i] || sample[i + 1] || sample[i + 2] || sample[i + 3]) nonZero += 1
        }
        const cornerAlpha = ctx.getImageData(0, 0, 1, 1).data[3]
        bmp.close()
        return { format, blobSize: blob.size, bitmapWidth: decodedWidth, bitmapHeight: decodedHeight, sizing, nonZero, hasTransparent, cornerAlpha }
      }
    }
    const svg = svgRef.current
    const mm = mmRef.current
    if (!svg || !mm) throw new Error('Markmap not ready')
    svg.style.setProperty('--markmap-font', effectiveMarkmapFont)
    await waitForFontReady(effectiveMarkmapFont)
    await renderStableMarkmap(mm)
    const { source, width, height } = createExportSvg(exportBackgroundColor, exportDarkMode, transparent, format === 'svg' ? scale : 1)
    const exportSource = await prepareExportSvg(source, exportDarkMode, exportBackgroundColor, transparent)
    if (format === 'svg') return { format, logicalWidth: width, logicalHeight: height, source: exportSource }
    if (format === 'html') return { format, logicalWidth: width, logicalHeight: height, html: createInteractiveHtml(exportSource, 'bench', exportBackgroundColor, exportDarkMode) }
    if (format === 'pdf') return { format, logicalWidth: width, logicalHeight: height, html: createStaticPdfHtml(exportSource, width, height, exportBackgroundColor) }
    const { blob, sizing } = await renderSvgToBitmapBlob({
      svgSource: exportSource,
      logicalWidth: width,
      logicalHeight: height,
      requestedScale: scale,
      format: format === 'jpeg' ? 'jpeg' : 'png',
      backgroundColor: exportBackgroundColor,
      transparentBackground: transparent,
      messages: bitmapExportMessages(),
    })
    const bmp = await createImageBitmap(blob)
    const decodedWidth = bmp.width
    const decodedHeight = bmp.height
    const probeCanvas = document.createElement('canvas')
    probeCanvas.width = Math.min(decodedWidth, 128)
    probeCanvas.height = Math.min(decodedHeight, 128)
    const ctx = probeCanvas.getContext('2d')!
    ctx.drawImage(bmp, 0, 0, probeCanvas.width, probeCanvas.height)
    const sample = ctx.getImageData(0, 0, probeCanvas.width, probeCanvas.height).data
    let nonZero = 0
    let hasTransparent = false
    for (let i = 0; i < sample.length; i += 4) {
      if (sample[i + 3] < 250) hasTransparent = true
      if (sample[i] || sample[i + 1] || sample[i + 2] || sample[i + 3]) nonZero += 1
    }
    const cornerAlpha = ctx.getImageData(0, 0, 1, 1).data[3]
    bmp.close()
    return { format, blobSize: blob.size, decodedWidth, decodedHeight, sizing, nonZero, hasTransparent, cornerAlpha }
  }

  const hasOpenDocument = Boolean(activeDocumentTab)
  const lineCount = hasOpenDocument ? markdown.split('\n').length : 0
  const activeCachedFile = activeRepoPath ? cachedFiles.find((file) => file.path === activeRepoPath) : undefined
  const activeTabSnapshot = activeDocumentTab ? { ...activeDocumentTab, name: fileName, content: markdown } : null
  const activeTabUnsaved = activeTabSnapshot ? tabHasUnsavedChanges(activeTabSnapshot) : false
  const pendingCloseTab = pendingCloseTabId ? documentTabs.find((tab) => tab.id === pendingCloseTabId) : null
  const windowUnsavedCount = documentTabs.filter((tab) => tabHasUnsavedChanges(tab.id === activeTabId ? { ...tab, content: markdown } : tab)).length
  const activeLocalRepository = localGitState.repositories.find((repository) => repository.id === localGitState.activeId)
  const localRepositoryAction = !activeLocalRepository
    ? 'clean'
    : !activeLocalRepository.isGitRepository
      ? 'clean'
    : activeLocalRepository.behindCount > 0
      ? 'sync'
      : activeLocalRepository.markdownChangedCount > 0
        ? 'commit'
        : activeLocalRepository.aheadCount > 0 || Boolean(activeLocalRepository.remoteName && !activeLocalRepository.upstream)
          ? 'push'
          : 'clean'
  const localRepositoryActionTitle = !activeLocalRepository
    ? 'Git 工作区干净'
    : localRepositoryAction === 'sync'
      ? `远端领先 ${activeLocalRepository.behindCount} 个提交，先同步后才能提交`
      : localRepositoryAction === 'commit'
        ? `自动生成说明并提交 ${activeLocalRepository.markdownChangedCount} 个 Markdown 变更`
        : localRepositoryAction === 'push'
          ? activeLocalRepository.upstream ? `推送 ${activeLocalRepository.aheadCount} 个本地提交` : '发布当前分支到远程'
          : 'Git 工作区干净'
  const agentLocalRepository = repositorySource === 'local' ? localGitState.repositories.find((repository) => repository.id === (activeLocalFile?.repositoryId || localGitState.activeId)) : undefined
  const agentUsesLocalRepository = repositorySource === 'local' && Boolean(agentLocalRepository)
  const agentUsesStandaloneFile = repositorySource !== 'local' && hasOpenDocument && !activeLocalFile && !activeRepoPath
  const agentLocalFiles = agentLocalRepository && localAgentContext.repositoryId === agentLocalRepository.id ? localAgentContext.files : []
  const agentWorkspaceKind: AgentWorkspaceRef['kind'] = agentUsesStandaloneFile ? 'file' : repositorySource === 'local' ? 'local' : 'remote'
  const agentWorkspaceLocator = agentWorkspaceKind === 'file' ? (activeDocumentTab?.sourceKey || activeTabId) : agentWorkspaceKind === 'local' ? agentLocalRepository?.root || 'unbound' : githubConfig ? `${githubConfig.owner}/${githubConfig.repo}` : 'unbound'
  const agentWorkspaceKey = workspaceKeyFor(agentWorkspaceKind, agentWorkspaceLocator)
  const agentWorkspaceLabel = agentWorkspaceKind === 'file' ? fileName : agentWorkspaceKind === 'local' ? agentLocalRepository?.name || '未绑定本地文件夹' : githubConfig ? `${githubConfig.owner}/${githubConfig.repo}` : '未绑定远程仓库'
  const agentWorkspace = useMemo<AgentWorkspaceRef>(() => ({ key: agentWorkspaceKey, kind: agentWorkspaceKind, label: agentWorkspaceLabel, locator: agentWorkspaceLocator }), [agentWorkspaceKey, agentWorkspaceKind, agentWorkspaceLabel, agentWorkspaceLocator])
  const selectAgentWorkspace = useCallback(async (target: AgentWorkspaceRef): Promise<AgentWorkspaceSelectionResult> => {
    if (target.key === agentWorkspace.key) {
      setEditorView('agent')
      return { matched: true }
    }
    if (target.kind === 'remote') {
      const locator = normalizeWorkspaceLocator('remote', target.locator || target.key.replace(/^remote:/, ''))
      const profile = githubProfiles.find((item) => normalizeWorkspaceLocator('remote', `${item.config.owner}/${item.config.repo}`) === locator)
      if (!profile) return { matched: false, message: '继续使用该工作区对话可能出现问题。当前设备没有找到对应的远程仓库配置。' }
      await switchRemoteRepository(profile.id, 'agent')
      return { matched: true }
    }
    if (target.kind === 'local') {
      const locator = normalizeWorkspaceLocator('local', target.locator || '')
      const repository = localGitState.repositories.find((item) => normalizeWorkspaceLocator('local', item.root) === locator)
      if (!repository) return { matched: false, message: '继续使用该工作区对话可能出现问题。当前设备没有找到根目录完全匹配的本地文件夹。' }
      setActiveLocalFile(null)
      setActiveRepoPath(null)
      await selectLocalRepository(repository.id, 'agent')
      return { matched: true }
    }
    return { matched: false, message: '继续使用该工作区对话可能出现问题。独立文件在当前设备上没有找到完全匹配的来源。' }
  }, [agentWorkspace.key, githubProfiles, localGitState.repositories, selectLocalRepository, switchRemoteRepository])
  const standaloneAgentFiles: AgentSourceFile[] = agentUsesStandaloneFile ? [{ path: fileName, content: markdown, status: activeTabUnsaved ? 'modified' : 'clean' }] : []
  const agentFiles = agentUsesStandaloneFile ? standaloneAgentFiles : agentUsesLocalRepository ? agentLocalFiles : cachedFiles.filter((file) => file.status !== 'deleted')
  const agentActivePath = agentUsesStandaloneFile ? fileName : agentUsesLocalRepository ? activeLocalFile?.path || null : activeRepoPath
  const agentApplyChange = agentUsesStandaloneFile ? applyStandaloneAgentChange : agentUsesLocalRepository ? applyLocalAgentChange : applyAgentChange
  const agentCreateFile = agentUsesStandaloneFile ? rejectStandaloneAgentCreate : agentUsesLocalRepository ? createLocalAgentFile : createAgentFile
  const agentCommit = agentUsesStandaloneFile ? rejectStandaloneAgentCommit : agentUsesLocalRepository ? commitLocalAgentChanges : pushRepositoryChanges
  const agentGitContext = agentUsesStandaloneFile ? emptyAgentGitContext : agentUsesLocalRepository ? getLocalAgentGitContext : getAgentGitContext
  const agentFileCount = agentUsesStandaloneFile ? 1 : agentUsesLocalRepository ? agentLocalRepository?.files.length || 0 : remoteFiles.length
  const agentPaths = agentUsesStandaloneFile ? [fileName] : agentUsesLocalRepository ? agentLocalRepository?.files.map((file) => file.path) || [] : remoteFiles.map((file) => file.path)
  const loadAgentFiles = agentUsesStandaloneFile ? noopLoadAgentFiles : agentUsesLocalRepository ? loadAllLocalAgentNotes : loadAllRepositoryNotes
  const changedFiles = cachedFiles.filter((file) => file.status !== 'clean')
  const hasRepositoryDrafts = changedFiles.length > 0 || virtualFolders.length > 0
  const repositoryDisplayCachedFiles = repositoryCommitRef ? [] : cachedFiles
  const repositoryDisplayVirtualFolders = repositoryCommitRef ? [] : virtualFolders
  const repositoryRows = buildRepositoryRows(remoteFiles, repositoryDisplayCachedFiles, repositoryDisplayVirtualFolders, collapsedFolders, settings.repositorySort, settings.repositorySortDirection)
  const localRepositoryRows = buildLocalRepositoryRows(activeLocalRepository?.files || [], activeLocalRepository?.folders || [], localCollapsedFolders, settings.repositorySort, settings.repositorySortDirection)
  const repositorySaveRows = buildRepositoryRows(remoteFiles, cachedFiles, virtualFolders, repositorySaveCollapsedFolders, settings.repositorySort, settings.repositorySortDirection)
  const repositoryMenuFile = repositoryMenu?.target.type === 'file' ? repositoryRows.find((row) => row.type === 'file' && row.path === repositoryMenu.target.path) : undefined
  const repositoryRefreshLoading = githubBusyAction === 'load-repository' || githubBusyAction === 'refresh' || githubBusyAction === 'switch-branch' || githubBusyAction === 'open-commit'
  const repositoryDiscardLoading = githubBusyAction === 'discard'
  const repositorySyncLoading = githubBusyAction === 'sync'
  const titleSyncState = activeTabUnsaved ? 'dirty' : activeCachedFile ? githubBusy ? 'syncing' : activeCachedFile.status === 'clean' ? 'synced' : 'dirty' : saveState
  const titleSyncText = activeTabUnsaved ? '未保存' : activeCachedFile ? githubBusy ? '同步中' : activeCachedFile.status === 'clean' ? '已同步' : '已暂存但未推送' : activeDocumentTab?.desktopFileId || activeLocalFile ? '已保存到磁盘' : saveState === 'saved' ? '当前内容已更新' : '正在更新预览…'
  const helpTips = [
    {
      kicker: 'TIP 01 · START',
      title: t('快速上手'),
      description: t('把 Markdown 当作内容，把思维导图当作结构预览。'),
      content: <>
        <div className="help-tip-callout"><Icon name="map" /><span><strong>{t('左侧写内容，右侧看结构。')}</strong> {t('输入 Markdown 后，预览会即时生成；本页用于快速了解编辑器和思维导图的主要功能。')}</span></div>
        <div className="help-tip-steps"><div><b>01</b><span><strong>{t('编写')}</strong>{t('在左侧编辑器中输入标题、列表或正文。')}</span></div><div><b>02</b><span><strong>{t('观察')}</strong>{t('右侧会同步更新节点、层级和连接关系。')}</span></div><div><b>03</b><span><strong>{t('保存')}</strong>{t('使用顶部导出保存副本，或绑定 GitHub 管理文档。')}</span></div></div>
        <p className="help-tip-note">{t('刷新页面会恢复默认操作指南；重要内容请及时导出或保存到仓库。')}</p>
      </>,
    },
    {
      kicker: 'TIP 02 · CANVAS',
      title: t('节点与画布操作'),
      description: t('先选中，再编辑；画布本身可以自由移动和缩放。'),
      content: <div className="help-tip-actions"><div><b>{t('单击节点')}</b><span>{t('选中节点，Enter 新增同级节点。')}</span></div><div><b>{t('双击节点')}</b><span>{t('进入文字编辑，Enter 保存当前文字。')}</span></div><div><b>Tab</b><span>{t('为当前节点新增一个子节点。')}</span></div><div><b>Delete / Backspace</b><span>{t('删除选中的整个节点；需要时可点击顶部“撤回”。')}</span></div><div><b>{t('拖动画布')}</b><span>{t('按住空白区域拖动，浏览超出视口的内容。')}</span></div><div><b>{t('滚轮 / 触控板')}</b><span>{t('缩放画布；点击节点圆点折叠或展开分支。')}</span></div><div><b>{t('适应画布')}</b><span>{t('点击预览右上角的适应按钮，让完整导图回到视口。')}</span></div><div><b>{t('分割线')}</b><span>{t('拖动中间分割线调整编辑器和预览的宽度。')}</span></div></div>,
    },
    {
      kicker: 'TIP 03 · MARKDOWN',
      title: t('Markdown 丰富语法'),
      description: t('用轻量语法表达层级、重点和更完整的资料。'),
      content: <>
        <div className="help-tip-section"><strong>{t('文字与结构')}</strong><div className="help-tip-chip-row"><code># {t('标题')}</code><code>**{t('粗体')}**</code><code>*{t('斜体')}*</code><code>~~{t('删除线')}~~</code><code>=={t('高亮')}==</code><code>`{t('行内代码')}`</code></div></div>
        <div className="help-tip-section"><strong>{t('适合思维导图的内容')}</strong><ul><li>{t('使用标题和缩进列表组织层级，标题越深，分支层级越深。')}</li><li>{t('有序列表、无序列表和任务清单适合拆解步骤与待办事项。')}</li><li>{t('表格、LaTeX 公式、代码块和在线图片可以保留在 Markdown 中。')}</li></ul></div>
        <div className="help-tip-callout subtle"><Icon name="check" /><span>{t('较长文字会按节点最大宽度自动换行；需要更清晰的结构时，可以拆成多个子节点。')}</span></div>
      </>,
    },
    {
      kicker: 'TIP 04 · EDIT & EXPORT',
      title: t('编辑、显示与导出'),
      description: t('把阅读体验调到合适状态，再选择适合用途的输出格式。'),
      content: <div className="help-tip-grid"><div><strong>{t('编辑器设置')}</strong><span>{t('调整 Markdown 字号；语法高亮跟随社区主题。')}</span></div><div><strong>{t('预览设置')}</strong><span>{t('调整节点字号、字体、字重、配色冻结层级和点阵背景。')}</span></div><div><strong>{t('主题切换')}</strong><span>{t('顶部月亮/太阳按钮切换深色与浅色模式。')}</span></div><div><strong>{t('导出 Markdown')}</strong><span>{t('保留可继续编辑的源文件。')}</span></div><div><strong>{t('导出 SVG / HTML')}</strong><span>{t('适合网页、分享和无限缩放。')}</span></div><div><strong>{t('导出静态矢量 PDF')}</strong><span>{t('适合打印；网页端会打开打印对话框，桌面端可直接保存。')}</span></div><div><strong>{t('导出 PNG / JPEG')}</strong><span>{t('适合图片分享，可选择渲染倍率。')}</span></div></div>,
    },
    {
      kicker: 'TIP 05 · GITHUB',
      title: t('GitHub 文档同步'),
      description: t('文件先保存在浏览器本地缓存，确认后再推送到远程仓库。'),
      content: <>
        <div className="help-tip-steps"><div><b>01</b><span><strong>绑定</strong>在仓库设置中填写仓库、分支和具有 Contents 权限的令牌。</span></div><div><b>02</b><span><strong>编辑</strong>打开文件后修改内容，状态会显示为 M；新文件显示为 A。</span></div><div><b>03</b><span><strong>同步</strong>点击仓库页同步按钮，一次性创建 commit 并推送。</span></div></div>
        <div className="help-tip-statuses"><span><i className="clean" />已同步</span><span><i className="dirty" />已修改</span><span><i className="added" />新文件</span><span><i className="remote" />尚未拉取</span></div>
        <p className="help-tip-note">仓库底部的分支按钮可以查看 Git Graph、切换分支，或打开某个 commit 阶段的文件树。历史文件打开后是独立缓存，不会改变当前分支的编辑状态。</p>
      </>,
    },
  ]
  const currentHelpTip = helpTips[helpTipIndex]
  const showTitleBarIcon = settings.titleBarBrand === 'both' || settings.titleBarBrand === 'icon'
  const showTitleBarName = settings.titleBarBrand === 'both' || settings.titleBarBrand === 'name'

  const renderMarkdownEditorSurface = (inPureMode: boolean) => (
    <div className={inPureMode ? 'pure-editor-surface' : 'editor-surface'}>
      {!hasOpenDocument && <div className="document-empty-state editor-empty-state"><Icon name="map" /><strong>当前没有打开文件</strong><span>{t('打开现有 Markdown，或新建一个空白标签页。')}</span><div><button type="button" onClick={() => void chooseMarkdownFile()}><Icon name="folder" />打开文件</button><button type="button" className="primary" onClick={createBlankDocumentTab}><Icon name="plus" />{t('新建标签页')}</button></div></div>}
      {documentEditorMode === 'visual' ? <VisualMarkdownEditor key={activeTabId} ref={visualMarkdownEditorRef} mermaidOptions={mermaidPreviewRenderOptions} onOpenMermaid={setMermaidViewer} theme={editorHighlightTheme} value={markdown} onChange={updateMarkdown} dark={dark} fontSize={settings.visualFontSize} fontFamily={previewFonts[settings.visualFont].family} fontWeight={settings.visualWeight} spellCheck={settings.editorSpellCheck} spellCheckLanguage={settings.spellCheckLanguage} userDictionary={settings.userDictionary} blockShortcutLabels={visualBlockShortcutLabels} nativeSelectionMode={touchSelectionMode} onSelectionChange={(selection) => { if (touchSelectionMode) setMobileSelection(selection) }} onSelectionContextMenu={(selection) => setSelectionMenu(selection)} onOpenLink={(href) => void openRepositoryLink(href)} /> : <MarkdownEditor ref={markdownEditorRef} value={markdown} onChange={updateMarkdown} dark={dark} fontSize={settings.editorFontSize} fontFamily={previewFonts[settings.editorFont].family} fontWeight={settings.editorWeight} spellCheck={settings.editorSpellCheck} spellCheckLanguage={settings.spellCheckLanguage} userDictionary={settings.userDictionary} theme={editorHighlightTheme} locale={locale} mode={documentMode} nativeSelectionMode={touchSelectionMode} onSelectionChange={(selection) => { if (touchSelectionMode) setMobileSelection(selection ? { source: 'editor', ...selection } : null) }} onSelectionContextMenu={(selection) => setSelectionMenu({ source: 'editor', ...selection })} onOpenLink={(href) => void openRepositoryLink(href)} />}
      <footer className="editor-status">
        <button type="button" className={`lint-status ${diagnostics.length ? 'has-issues' : ''}`} onClick={() => setShowDiagnostics((value) => !value)} aria-label={diagnostics.length ? `${t('语法问题')} ${diagnostics.length}` : t('没有发现语法错误')} title={diagnostics.length ? `${t('语法问题')} ${diagnostics.length}` : t('没有发现语法错误')}><span className="lint-status-mark"><Icon name={diagnostics.length ? 'warning' : 'check'} /></span><span className="lint-status-count">{diagnostics.length}</span></button>
        <span title={t('行数')}>{locale === 'en-US' ? `L ${lineCount}` : `${lineCount} 行`}</span>
        <span title={t('字符数')}>{locale === 'en-US' ? `C ${markdown.length}` : `${markdown.length} 字符`}</span>
        {activeTabUnsaved && <span className="editor-unsaved"><i />{activeLocalFile && settings.autoSave ? '自动保存中' : '未保存'}</span>}
        <span className="editor-status-actions">
          {agentUsesStandaloneFile && activeTabUnsaved && activeDocumentTab?.sourceKey !== 'starter' && (!desktopApi() || Boolean(activeDocumentTab?.desktopFileId)) && <button type="button" className="editor-local-save" onClick={() => void saveStandaloneDocument()} title={activeDocumentTab?.desktopFileId ? '保存到原文件' : documentMode === 'mermaid' ? '下载 Mermaid 副本' : '下载 Markdown 副本'}><Icon name="download" /><span>{activeDocumentTab?.desktopFileId ? '保存' : '下载副本'}</span></button>}
          {activeRepoPath && <button type="button" className="editor-status-settings" onClick={() => setActivePanel('links')} title={`笔记链接 · ${backlinks.length} 个反向链接`} aria-label={`打开笔记链接面板，${backlinks.length} 个反向链接`}><Icon name="link" /></button>}
          {documentMode === 'markdown' ? (
            <button type="button" className="editor-status-settings editor-status-mode" onClick={() => changeDocumentEditorMode(documentEditorMode === 'visual' ? 'source' : 'visual')} title={t(documentEditorMode === 'visual' ? '切换到源码模式' : '切换到视觉模式')} aria-label={t(documentEditorMode === 'visual' ? '切换到源码模式' : '切换到视觉模式')}><Icon name={documentEditorMode === 'visual' ? 'eye' : 'code'} /></button>
          ) : <span className="editor-status-language">Mermaid</span>}
          <button type="button" className="editor-status-settings" onClick={() => openPreferencesPanel('editor')} title={t('编辑器设置')} aria-label={t('编辑器设置')}><Icon name="settings" /></button>
        </span>
      </footer>
      {showDiagnostics && <div className="diagnostics-popover"><header><strong>{t('语法检查')}</strong><button className="header-icon" onClick={() => setShowDiagnostics(false)} aria-label={t('关闭问题列表')}><Icon name="x" /></button></header>{diagnostics.length ? diagnostics.map((item, index) => { const line = markdown.slice(0, item.from).split('\n').length; const lineLabel = locale === 'en-US' ? `Line ${line}` : `第 ${line} 行`; const jumpLabel = locale === 'en-US' ? `Jump to line ${line}` : `跳转到第 ${line} 行`; return <button key={`${item.from}-${index}`} onClick={() => { if (documentEditorMode !== 'source') changeDocumentEditorMode('source'); window.setTimeout(() => markdownEditorRef.current?.revealLine(line), 0); setShowDiagnostics(false) }} title={jumpLabel}><Icon name="warning" /><span><strong>{lineLabel}</strong><small>{item.message}</small></span></button> }) : <div className="diagnostics-empty"><Icon name="check" /><span>{t('没有发现语法错误')}</span></div>}</div>}
    </div>
  )

  const effectiveDocumentTheme: MarkdownThemeKey = documentExportTheme === 'follow' ? activeThemePreset : documentExportTheme
  const allThemeOptions = [...Object.entries(lightThemePresets), ...Object.entries(darkThemePresets)]
  const activeThemeLabel = dark ? darkThemePresets[settings.darkThemePreset].label : lightThemePresets[settings.lightThemePreset].label
  const effectiveImageExportFormat: ExportFormat = documentMode === 'markdown' && exportFormat === 'md' ? 'png' : exportFormat

  return (
    <main className="app-shell">
      {documentRenderConfig.style && <style>{documentRenderConfig.style}</style>}
      <header className="topbar">
        <div className="brand-area" ref={desktopMenuRef}>
          <button type="button" className="desktop-menu-trigger" aria-label={t('应用菜单')} title={t('应用菜单')} aria-expanded={desktopMenuOpen} onMouseDown={(event) => event.preventDefault()} onClick={toggleDesktopMenu}><Icon name="menu" /></button>
          {(showTitleBarIcon || showTitleBarName) && <div className="brand" aria-label="markmap++">{showTitleBarIcon && <span className="brand-mark"><img src={brandIconUrl} alt="" /></span>}{showTitleBarName && <span className="brand-name">markmap<span>++</span></span>}</div>}
          {desktopMenuOpen && <div className="desktop-app-menu" role="menu" aria-label={t('markmap++ 应用菜单')}>
            <nav>
              <button className={desktopMenuSection === 'file' ? 'active' : ''} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => { setDesktopMenuSection('file'); setDesktopMenuLanguageOpen(false) }} onClick={() => { setDesktopMenuSection('file'); setDesktopMenuLanguageOpen(false) }}>{t('文件')}<span className="desktop-menu-arrow" aria-hidden="true">›</span></button>
              <button className={desktopMenuSection === 'edit' ? 'active' : ''} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => { setDesktopMenuSection('edit'); setDesktopMenuLanguageOpen(false) }} onClick={() => { setDesktopMenuSection('edit'); setDesktopMenuLanguageOpen(false) }}>{t('编辑')}<span className="desktop-menu-arrow" aria-hidden="true">›</span></button>
              <button className={desktopMenuSection === 'view' ? 'active' : ''} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => { setDesktopMenuSection('view'); setDesktopMenuLanguageOpen(false) }} onClick={() => { setDesktopMenuSection('view'); setDesktopMenuLanguageOpen(false) }}>{t('视图')}<span className="desktop-menu-arrow" aria-hidden="true">›</span></button>
              <button className={desktopMenuSection === 'help' ? 'active' : ''} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setDesktopMenuSection('help')} onClick={() => setDesktopMenuSection('help')}>{t('帮助')}<span className="desktop-menu-arrow" aria-hidden="true">›</span></button>
            </nav>
            <section>
              {desktopMenuLanguageOpen ? <>
                <div className="desktop-menu-submenu-header">
                  <button type="button" className="desktop-menu-back" onClick={() => setDesktopMenuLanguageOpen(false)} aria-label={t('返回')}>
                    <span aria-hidden="true">‹</span>
                    <span>{t('返回')}</span>
                  </button>
                  <strong>{t('语言')}</strong>
                </div>
                <div className="desktop-menu-language-options" role="group" aria-label={t('语言')}>
                  <button className={locale === 'zh-CN' ? 'active' : ''} onClick={() => { setLocale('zh-CN'); setDesktopMenuOpen(false); setDesktopMenuLanguageOpen(false) }} aria-pressed={locale === 'zh-CN'}><span>{t('简体中文')}</span></button>
                  <button className={locale === 'en-US' ? 'active' : ''} onClick={() => { setLocale('en-US'); setDesktopMenuOpen(false); setDesktopMenuLanguageOpen(false) }} aria-pressed={locale === 'en-US'}><span>{t('English')}</span></button>
                </div>
              </> : desktopMenuSection === 'file' ? <>
                <button onClick={() => { setDesktopMenuOpen(false); createBlankDocumentTab() }}><span>{t('新建 Markdown 文件')}</span><kbd>{shortcutLabel('newTab')}</kbd></button>
                <button onClick={() => { setDesktopMenuOpen(false); createMermaidDocumentTab() }}><span>{t('新建 Mermaid 文档')}</span></button>
                <button onClick={() => { setDesktopMenuOpen(false); void chooseMarkdownFile() }}><span>{t('打开文件…')}</span><kbd>{shortcutLabel('openFile')}</kbd></button>
                {desktopApi() && <button onClick={() => { setDesktopMenuOpen(false); void openLocalGitFolder() }}><span>{t('打开本地文件夹…')}</span></button>}
                <hr />
                <button disabled={Boolean(activeRepoPath) || !activeTabUnsaved} onClick={() => { setDesktopMenuOpen(false); if (activeLocalFile) void saveActiveLocalDocument(); else void saveStandaloneDocument() }}><span>{t('保存')}</span><kbd>{shortcutLabel('save')}</kbd></button>
                <button onClick={() => { setDesktopMenuOpen(false); setDocumentExportFormat('md'); openExportPanel(documentMode === 'mermaid' ? 'image' : 'document') }}><span>{t('另存 / 导出…')}</span></button>
                <hr />
                <button onClick={() => { setDesktopMenuOpen(false); closeDocumentTab(activeTabId) }}><span>{t('关闭标签页')}</span><kbd>{shortcutLabel('closeTab')}</kbd></button>
              </> : desktopMenuSection === 'edit' ? <>
                <button disabled={!canUndo} onClick={() => { setDesktopMenuOpen(false); undoLastChange() }}><span>{t('撤回上一次修改')}</span><kbd>{shortcutLabel('undo')}</kbd></button>
                <button disabled={!canRedo} onClick={() => { setDesktopMenuOpen(false); redoLastChange() }}><span>{t('重做')}</span><kbd>{shortcutLabel('redo')}</kbd></button>
                <hr />
                <button onMouseDown={(event) => event.preventDefault()} onClick={() => { setDesktopMenuOpen(false); void runEditorCommand('copy') }}><span>{t('复制')}</span><kbd>{shortcutLabel('copy')}</kbd></button>
                <button onMouseDown={(event) => event.preventDefault()} onClick={() => { setDesktopMenuOpen(false); void runEditorCommand('cut') }}><span>{t('剪切')}</span><kbd>{shortcutLabel('cut')}</kbd></button>
                <button onMouseDown={(event) => event.preventDefault()} onClick={() => { setDesktopMenuOpen(false); void runEditorCommand('paste') }}><span>{t('粘贴')}</span><kbd>{shortcutLabel('paste')}</kbd></button>
                <button onMouseDown={(event) => event.preventDefault()} onClick={() => { setDesktopMenuOpen(false); void runEditorCommand('delete') }}><span>{t('删除')}</span><kbd>{shortcutLabel('delete')}</kbd></button>
                <button onMouseDown={(event) => event.preventDefault()} onClick={() => { setDesktopMenuOpen(false); void runEditorCommand('selectAll') }}><span>{t('全选')}</span><kbd>{shortcutLabel('selectAll')}</kbd></button>
                <hr />
                <button onClick={() => { setDesktopMenuOpen(false); openPreferencesPanel('editor') }}><span>{t('编辑器偏好设置')}</span></button>
              </> : desktopMenuSection === 'view' ? <>
                <button onClick={() => { setDesktopMenuOpen(false); if (pureEditorActive) changeWorkspaceMode('mindmap'); else setEditorView('markdown') }}><span>编辑器</span></button>
                <button onClick={() => { setDesktopMenuOpen(false); openGitHubPanel() }}><span>{t('仓库')}</span></button>
                <button onClick={() => { setDesktopMenuOpen(false); setEditorView('agent') }}><span>{t('Agent')}</span></button>
                <hr />
                <button onClick={() => { setDesktopMenuOpen(false); openPreferencesPanel('preview') }}><span>{t('预览设置')}</span></button>
                <button onClick={() => { setDesktopMenuOpen(false); void toggleFullscreen() }}><span>{fullscreen ? t('退出全屏') : t('进入全屏')}</span></button>
              </> : <>
                <button onClick={() => { setDesktopMenuOpen(false); openHelpPanel() }}><span>{t('使用说明')}</span></button>
                <button onClick={() => { setDesktopMenuOpen(false); openPreferencesPanel() }}><span>{t('偏好设置')}</span></button>
                <button className={desktopMenuLanguageOpen ? 'active' : ''} onClick={() => setDesktopMenuLanguageOpen((value) => !value)}><span>{t('语言')}</span><span className="desktop-menu-arrow" aria-hidden="true">›</span></button>
                {desktopApi() && <button onClick={() => { setDesktopMenuOpen(false); openAboutPanel() }}><span>{t('关于 markmap++')}</span></button>}
                <hr />
                <button onClick={() => { setDesktopMenuOpen(false); openExternalLink('https://github.com/Jeoitim/markmap-pp') }}><span>{t('GitHub 项目')}</span></button>
              </>}
            </section>
          </div>}
        </div>
        <div className="document-name" title={fileName || '当前没有打开文件'}>{hasOpenDocument && <span className={`save-dot ${titleSyncState}`} />}<span>{fileName || '当前没有打开文件'}</span><small>{hasOpenDocument ? titleSyncText : '打开或新建 Markdown'}</small></div>
        <nav ref={actionsRef} className="actions" aria-label="文档操作">
          <input ref={fileInputRef} className="visually-hidden" type="file" accept=".md,.markdown,.mmd,.mermaid,text/markdown,text/plain" onChange={openFile} />
          <button type="button" className="button secondary collapsible-action" onClick={() => void chooseMarkdownFile()}><Icon name="folder" /><span>打开</span></button>
          <button type="button" className="button secondary collapsible-action" onClick={undoLastChange} disabled={!canUndo} title="撤回上一次修改"><Icon name="undo" /><span>撤回</span></button>
          <button type="button" className="button primary" aria-label={t('导出')} title={t('导出')} disabled={!hasOpenDocument} onClick={() => openExportPanel()}><Icon name="download" /><span>导出</span></button>
          <button type="button" className="icon-button" aria-label={fullscreen ? t('退出全屏') : t('进入全屏')} title={fullscreen ? t('退出全屏') : t('全屏')} onClick={() => void toggleFullscreen()}><Icon name={fullscreen ? 'collapse' : 'expand'} /></button>
          <button type="button" className="icon-button" aria-label={dark ? t('切换浅色模式') : t('切换深色模式')} title={dark ? t('切换浅色模式') : t('切换深色模式')} onClick={toggleThemeMode}><Icon name={dark ? 'sun' : 'moon'} /></button>
          <button type="button" className="icon-button mobile-tabs-trigger" aria-label={`打开文档标签页，共 ${documentTabs.length} 个`} title={t('文档标签页')} aria-expanded={mobileTabsOpen} onClick={() => setMobileTabsOpen(true)}><Icon name="tabs" /><b>{documentTabs.length}</b></button>
          <button type="button" className="icon-button more-action" aria-label={t('更多操作')} title={t('更多操作')} aria-expanded={actionMenuOpen} onClick={() => setActionMenuOpen((value) => !value)}><Icon name="more" /></button>
          {actionMenuOpen && <div className="action-overflow-menu">
            <button type="button" onClick={() => { setActionMenuOpen(false); void chooseMarkdownFile() }}><Icon name="folder" /><span>{t('打开 Markdown')}</span></button>
            <button type="button" onClick={() => { setActionMenuOpen(false); openHelpPanel() }}><Icon name="help" /><span>{t('使用说明')}</span></button>
            <button type="button" onClick={() => { setActionMenuOpen(false); undoLastChange() }} disabled={!canUndo}><Icon name="undo" /><span>{t('撤回修改')}</span></button>
            <button type="button" onClick={() => { setActionMenuOpen(false); void toggleFullscreen() }}><Icon name={fullscreen ? 'collapse' : 'expand'} /><span>{fullscreen ? t('退出全屏') : t('进入全屏')}</span></button>
            <button type="button" onClick={() => { setActionMenuOpen(false); toggleThemeMode() }}><Icon name={dark ? 'sun' : 'moon'} /><span>{dark ? t('切换浅色模式') : t('切换深色模式')}</span></button>
          </div>}
          {isWindowsDesktop && <div className="desktop-window-controls" aria-label="窗口控制"><button type="button" aria-label="最小化" title="最小化" onClick={() => void desktopApi()?.windowControl.minimize()}><Icon name="window-minimize" /></button><button type="button" aria-label={desktopWindowMaximized ? '还原' : '最大化'} title={desktopWindowMaximized ? '还原' : '最大化'} onClick={() => void desktopApi()?.windowControl.toggleMaximize()}><Icon name={desktopWindowMaximized ? 'window-restore' : 'window-maximize'} /></button><button type="button" className="window-close-button" aria-label="关闭" title="关闭" onClick={() => void desktopApi()?.windowControl.requestClose()}><Icon name="x" /></button></div>}
        </nav>
      </header>

      <section ref={workspaceRef} className={`workspace mobile-${mobilePane}${editorHidden ? ' editor-hidden' : ''}${pureEditorActive ? ' pure-editor-mode' : ''}`} style={{ '--editor-share': `${editorWidth}%` } as CSSProperties}>
        <section id="workspace-editor" className={`editor-pane ${editorHidden ? 'collapsed' : ''} ${effectiveLeftView === 'repository' || effectiveLeftView === 'agent' ? 'repository-view' : ''}`} aria-label={pureEditorActive ? '仓库与 Agent' : '编辑器'}>
          {!editorHidden && <>
            <div className="pane-header">
              <div className="editor-view-tabs">{!pureEditorActive && <button className={effectiveLeftView === 'markdown' ? 'active' : ''} onClick={() => setEditorView('markdown')}><Icon name="svg-editor" />{t('编辑器')}</button>}<button className={effectiveLeftView === 'repository' ? 'active' : ''} onClick={openGitHubPanel}>{repositorySource === 'local' && activeLocalRepository ? <ProviderIcon provider="local-git" size={14} /> : repositorySource === 'remote' && githubConfig ? <ProviderIcon provider={githubConfig.provider || 'github'} size={14} /> : <Icon name="github" />}仓库{changedFiles.length > 0 && <b>{changedFiles.length}</b>}</button><button className={effectiveLeftView === 'agent' ? 'active' : ''} onClick={() => setEditorView('agent')} title="Agent"><Icon name="bot" />Agent</button></div>
              <button type="button" className="mobile-pane-switch" onClick={() => setMobilePane('preview')} title={t(documentMode === 'mermaid' ? '切换到 Mermaid SVG 预览' : '切换到预览')}><Icon name={documentMode === 'mermaid' ? 'mermaid-svg' : 'map'} /><span>{t('预览')}</span></button>
            </div>
              {effectiveLeftView === 'markdown' ? renderMarkdownEditorSurface(false) : effectiveLeftView === 'agent' ? <Suspense fallback={<div className="agent-cold-loading" role="status" aria-label={t('正在加载 Agent…')}><span className="loading-spinner" aria-hidden="true" /></div>}><AgentPanel workspaceKey={agentWorkspaceKey} workspaceLabel={agentWorkspaceLabel} workspaceKind={agentWorkspaceKind} workspaceLocator={agentWorkspace.locator} onSelectWorkspace={selectAgentWorkspace} repositoryScopeEnabled={!agentUsesStandaloneFile} canCreateFiles={!agentUsesStandaloneFile} canCommit={!agentUsesStandaloneFile && (agentUsesLocalRepository ? Boolean(agentLocalRepository?.isGitRepository) && agentLocalRepository?.branch !== 'HEAD' : Boolean(githubConfig) && !repositoryCommitRef)} files={agentFiles} activePath={agentActivePath} onApplyChange={agentApplyChange} onCreateFile={agentCreateFile} onOpenFile={(path) => { if (agentUsesLocalRepository && agentLocalRepository) void openLocalRepositoryFile(agentLocalRepository.id, path); else if (!agentUsesStandaloneFile) { const file = cachedFilesRef.current.find((item) => item.path === path); if (file) activateCachedFile(file) } }} onCommit={agentCommit} getGitContext={agentGitContext} remoteFileCount={agentFileCount} remotePaths={agentPaths} repositoryBranch={agentUsesLocalRepository && agentLocalRepository?.isGitRepository ? agentLocalRepository.branch : agentUsesStandaloneFile ? undefined : githubConfig?.branch} onLoadAllFiles={loadAgentFiles} loadingFiles={agentUsesStandaloneFile ? false : agentUsesLocalRepository ? localGitBusy : githubBusyAction === 'load-repository'} fontSize={settings.agentFontSize} fontFamily={previewFonts[settings.agentFont].family} fontWeight={settings.agentWeight} /></Suspense> : <div className="repository-workspace" style={{ '--repository-tree-font-size': `${settings.repositoryFontSize}px`, '--repository-tree-font-family': previewFonts[settings.repositoryFont].family, '--repository-tree-font-weight': settings.repositoryWeight, '--repository-tree-folder-weight': Math.min(700, settings.repositoryWeight + 150) } as CSSProperties}>
              {repositorySource === 'local' ? !activeLocalRepository ? <div className="repository-unbound"><Icon name="folder" /><strong>{t('尚未打开本地文件夹')}</strong><span>{desktopApi() ? t('打开文件夹以浏览和编辑文档。') : t('网页端不能直接访问本地文件夹，请使用桌面应用。')}</span><button onClick={() => { setRepositorySettingsTab('local'); setActivePanel('github') }}>{t('管理本地文件夹')}</button></div> : <>
                <div className="repository-toolbar local-repository-toolbar"><div><span className="repository-toolbar-title">{activeLocalRepository.isGitRepository ? <ProviderIcon provider="local-git" size={15} className="repository-toolbar-provider" /> : <Icon name="folder" className="repository-toolbar-provider" />}<strong>{activeLocalRepository.name}</strong></span><small title={activeLocalRepository.root}>{activeLocalRepository.isGitRepository ? `${activeLocalRepository.branch} · ${activeLocalRepository.remoteLabel || t('仅本地')} · ${activeLocalRepository.head || t('暂无提交')}` : activeLocalRepository.root}</small></div>{activeLocalRepository.isGitRepository && <button className="discard-button" title="放弃所有未提交的 Markdown 修改" onClick={() => void discardLocalRepositoryChanges()} disabled={localGitBusy || !activeLocalRepository.markdownChangedCount}><Icon name="undo" busy={localGitActivity === 'discard'} /><span>放弃</span></button>}{renderRepositoryCreationActions(repositoryRoot, true, activeLocalRepository)}<button className="repository-icon-button" title="文件夹设置" aria-label="文件夹设置" onClick={() => { setRepositorySettingsTab('local'); setActivePanel('github') }}><i><Icon name="settings" /></i></button><button className="repository-icon-button" title={activeLocalRepository.isGitRepository ? '检查本地与远端状态' : '刷新文件树'} aria-label={activeLocalRepository.isGitRepository ? '检查本地与远端状态' : '刷新文件树'} onClick={() => void refreshLocalGitState()} disabled={localGitBusy}><i><Icon name="refresh" busy={localGitActivity === 'refresh'} /></i></button>{activeLocalRepository.isGitRepository && <button className={`repository-icon-button local-source-action ${localRepositoryAction}`} title={localRepositoryActionTitle} aria-label={localRepositoryActionTitle} onClick={() => { if (localRepositoryAction === 'sync') void syncLocalRepository(); else if (localRepositoryAction === 'push') void pushLocalRepository(); else if (localRepositoryAction === 'commit') void commitLocalRepository() }} disabled={localGitBusy || localRepositoryAction === 'clean' || (localRepositoryAction === 'sync' && activeTabUnsaved)}><i><Icon name={localRepositoryAction === 'sync' ? 'download' : localRepositoryAction === 'push' ? 'sync' : 'check'} busy={localGitActivity === localRepositoryAction} /></i>{localRepositoryAction === 'sync' && <b>{activeLocalRepository.behindCount}</b>}{localRepositoryAction === 'push' && activeLocalRepository.aheadCount > 0 && <b>{activeLocalRepository.aheadCount}</b>}</button>}</div>
                {localGitError && <div className="repository-error"><Icon name="warning" />{localGitError}</div>}
                {localGitNotice && <div className="repository-notice"><Icon name="check" />{localGitNotice}</div>}
                <div className={`repository-tree ${localRepositoryDropFolder === '' ? 'drop-root' : ''}`} role="tree" aria-label="本地 Markdown 文件树" data-repository-type="root" data-repository-path="" onContextMenu={(event) => openLocalRepositoryMenu(event, repositoryRoot)} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; const target = draggedLocalRepositoryTarget; setLocalRepositoryDropFolder(target ? normalizeRepositoryDropFolder(target, '') : null) }} onDrop={(event) => { event.preventDefault(); void dropLocalRepositoryTarget('') }}>
                  {localRepositoryRows.length ? localRepositoryRows.map((row) => {
                    const isRenaming = renamingLocalRepositoryTarget?.type === row.type && renamingLocalRepositoryTarget.path === row.path
                    const isDropZone = localRepositoryDropFolder !== null && localRepositoryDropFolder !== '' && (row.path === localRepositoryDropFolder || row.path.startsWith(`${localRepositoryDropFolder}/`))
                    if (row.type === 'folder') return <div className={`tree-folder ${isDropZone ? 'drop-zone' : ''}`} role="treeitem" aria-expanded={!localCollapsedFolders.has(row.path)} data-repository-type="folder" data-repository-path={row.path} draggable={!isRenaming && !localGitBusy} key={`local-folder:${row.path}`} style={{ paddingLeft: 8 + row.depth * 16 }} onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', row.path); event.dataTransfer.setData('application/x-markmap-local-path', row.path); setDraggedLocalRepositoryTarget(row); setLocalRepositoryDropFolder(null) }} onDragEnd={() => { setDraggedLocalRepositoryTarget(null); setLocalRepositoryDropFolder(null) }} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; const target = draggedLocalRepositoryTarget; setLocalRepositoryDropFolder(target ? normalizeRepositoryDropFolder(target, row.path) : null) }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); void dropLocalRepositoryTarget(row.path) }} onContextMenu={(event) => openLocalRepositoryMenu(event, row)}><span className="tree-indent-guides" aria-hidden="true" style={{ width: row.depth * 16 }} />{isRenaming ? <div className="tree-inline-edit"><Icon name="folder" /><input autoFocus value={localRepositoryRenameValue} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setLocalRepositoryRenameValue(event.target.value)} onBlur={() => void finishLocalRepositoryRename()} onContextMenu={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setRenamingLocalRepositoryTarget(null) }} /></div> : <button onClick={() => setLocalCollapsedFolders((current) => { const next = new Set(current); if (next.has(row.path)) next.delete(row.path); else next.add(row.path); return next })}><Icon name={localCollapsedFolders.has(row.path) ? 'chevron-right' : 'chevron-down'} /><Icon name="folder" /><span>{row.name}</span></button>}</div>
                    const destination = parentPath(row.path)
                    const status = row.local?.gitStatus
                    return <div className={`tree-file ${activeLocalFile?.repositoryId === activeLocalRepository.id && activeLocalFile.path === row.path ? 'active' : ''} ${status === 'D' ? 'deleted' : ''} ${isDropZone ? 'drop-zone' : ''}`} role="treeitem" data-repository-type="file" data-repository-path={row.path} draggable={!isRenaming && !localGitBusy && status !== 'D'} key={`local-file:${row.path}`} style={{ paddingLeft: 12 + row.depth * 16 }} onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', row.path); event.dataTransfer.setData('application/x-markmap-local-path', row.path); setDraggedLocalRepositoryTarget(row); setLocalRepositoryDropFolder(null) }} onDragEnd={() => { setDraggedLocalRepositoryTarget(null); setLocalRepositoryDropFolder(null) }} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; const target = draggedLocalRepositoryTarget; setLocalRepositoryDropFolder(target ? normalizeRepositoryDropFolder(target, destination) : null) }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); void dropLocalRepositoryTarget(destination) }} onContextMenu={(event) => openLocalRepositoryMenu(event, row)}><span className="tree-indent-guides" aria-hidden="true" style={{ width: row.depth * 16 }} />{isRenaming ? <div className="tree-open tree-inline-edit"><Icon name="map" /><input autoFocus value={localRepositoryRenameValue} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setLocalRepositoryRenameValue(event.target.value)} onBlur={() => void finishLocalRepositoryRename()} onContextMenu={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setRenamingLocalRepositoryTarget(null) }} /></div> : <button className="tree-open" disabled={status === 'D'} onClick={() => void openLocalRepositoryFile(activeLocalRepository.id, row.path)}><Icon name={documentModeForName(row.name) === 'mermaid' ? 'mermaid-svg' : 'map'} /><span>{row.name}</span></button>}{activeLocalRepository.isGitRepository ? status ? <b title={status === '?' ? '未跟踪' : status === 'M' ? '已修改' : status === 'A' ? '已添加' : status === 'D' ? '已删除' : status === 'R' ? '已重命名' : '存在冲突'}>{status === '?' ? 'U' : status}</b> : <i className="cached" title="Git 工作区干净" /> : null}</div>
                  }) : <div className="github-empty">{t('此文件夹为空')}<button className="button" onClick={() => beginRepositoryCreation('markdown', repositoryRoot, activeLocalRepository)}><Icon name="plus" />{t('新建 Markdown 文件')}</button></div>}
                </div>
                <footer className="repository-status">{activeLocalRepository.isGitRepository && <span className={activeLocalRepository.changedCount || activeLocalRepository.aheadCount || activeLocalRepository.behindCount ? 'dirty' : 'clean'} />}<span className="repository-status-label">{!activeLocalRepository.isGitRepository ? t(`${activeLocalRepository.files.length} 个文档`) : activeLocalRepository.behindCount ? `远端有 ${activeLocalRepository.behindCount} 个新提交 · 请先同步` : activeLocalRepository.markdownChangedCount ? `${activeLocalRepository.markdownChangedCount} 个 Markdown 变更 · 已自动保存` : activeLocalRepository.changedCount ? `${activeLocalRepository.changedCount} 个非 Markdown 变更 · 不会由应用提交` : activeLocalRepository.aheadCount ? `${activeLocalRepository.aheadCount} 个本地提交待推送` : 'Git 工作区干净 · 文档自动保存'}</span>{activeLocalRepository.isGitRepository && <button className="repository-branch-button" title={`查看分支与提交历史${activeLocalRepository.aheadCount || activeLocalRepository.behindCount ? ` · 本地 ↑${activeLocalRepository.aheadCount} ↓${activeLocalRepository.behindCount}` : ''}`} aria-label="查看本地仓库分支与提交历史" aria-expanded={localRepositoryGraph?.repositoryId === activeLocalRepository.id} onClick={() => { if (localRepositoryGraph?.repositoryId === activeLocalRepository.id) closeLocalRepositoryGraph(); else void openLocalRepositoryGraph() }}><Icon name="branch" /><span>{activeLocalRepository.branch}{activeLocalRepository.aheadCount || activeLocalRepository.behindCount ? ` ↑${activeLocalRepository.aheadCount} ↓${activeLocalRepository.behindCount}` : ''}</span></button>}</footer>
                {localRepositoryGraph?.repositoryId === activeLocalRepository.id && <div className={`repository-graph-popover local-repository-graph ${localRepositoryGraphBranchesOpen ? 'is-picking-branch' : ''}`} onMouseDown={(event) => event.stopPropagation()}>
                  <header><div><strong>本地提交历史</strong><small>{activeLocalRepository.name} · {activeLocalRepository.branch}{activeLocalRepository.upstream ? ` ↔ ${activeLocalRepository.upstream}` : ''}</small></div><button className="header-icon" aria-label="关闭本地提交历史" onClick={closeLocalRepositoryGraph}><Icon name="x" /></button></header>
                  {localRepositoryGraph.error && <div className="repository-graph-error"><Icon name="warning" /><span>{localRepositoryGraph.error}</span></div>}
                  <button className="repository-graph-branch-toggle" aria-expanded={localRepositoryGraphBranchesOpen} onClick={() => setLocalRepositoryGraphBranchesOpen((value) => !value)}><Icon name="branch" /><span>{t(localRepositoryGraphBranchesOpen ? '返回提交历史' : '切换分支')}</span><strong title={activeLocalRepository.branch}>{activeLocalRepository.branch}</strong><Icon name={localRepositoryGraphBranchesOpen ? 'chevron-down' : 'chevron-right'} /></button>
                  {localRepositoryGraphBranchesOpen ? <RepositoryGraphBranches branches={localRepositoryGraph.branches} current={activeLocalRepository.branch} busy={localGitBusy || localRepositoryGraph.loading} onSelect={(branch) => { if (branch.current) setLocalRepositoryGraphBranchesOpen(false); else void switchLocalRepositoryBranch(branch.name, Boolean(branch.remote)) }} />
                  : localRepositoryGraph.loading && !localRepositoryGraph.commits.length ? <div className="repository-graph-state"><Icon name="spinner" /><span>正在读取本地提交历史…</span></div> : localRepositoryGraph.commits.length ? <div className="repository-graph-list">{localRepositoryGraph.commits.map((commit) => <article className="repository-graph-commit local-graph-commit" key={commit.sha}><span className="repository-graph-rail"><i /></span><span className="repository-graph-commit-info"><strong title={commit.message}>{commit.message.split('\n')[0]}</strong>{commit.refs.length > 0 && <span className="local-commit-refs">{commit.refs.map((ref) => <b className={ref.includes('/') ? 'remote' : ''} key={ref}>{ref}</b>)}</span>}<small><code title={commit.sha}>{commit.sha.slice(0, 7)}</code><em> · {commit.author} · {formatCommitDate(commit.date)}</em></small></span></article>)}</div> : <div className="repository-graph-state"><Icon name="clock" /><span>没有找到提交记录</span></div>}
                </div>}
                {localRepositoryMenu && <RepositoryContextMenuPortal x={localRepositoryMenu.x} y={localRepositoryMenu.y}>
                  <strong>{t(localRepositoryMenu.target.name)}</strong>
                  {renderRepositoryCreationActions(localRepositoryMenu.target, false, activeLocalRepository)}
                  <hr />
                  {localRepositoryMenu.target.type === 'file' && <button disabled={localRepositoryMenu.target.path.endsWith('/') || activeLocalRepository.files.find((file) => file.path === localRepositoryMenu.target.path)?.gitStatus === 'D'} onClick={() => { const target = localRepositoryMenu.target; setLocalRepositoryMenu(null); void openLocalRepositoryFile(activeLocalRepository.id, target.path) }}>{t('打开')}</button>}
                  {activeLocalRepository.isGitRepository && localRepositoryMenu.target.type === 'file' && <button disabled={['?', 'A'].includes(activeLocalRepository.files.find((file) => file.path === localRepositoryMenu.target.path)?.gitStatus || '')} title={['?', 'A'].includes(activeLocalRepository.files.find((file) => file.path === localRepositoryMenu.target.path)?.gitStatus || '') ? t('新增文件还没有提交历史') : t('查看该文件的历史提交')} onClick={() => { const menu = localRepositoryMenu; if (menu) void openLocalRepositoryHistory(menu.target, menu.x, menu.y) }}>{t('查看历史提交')}</button>}
                  {activeLocalRepository.isGitRepository && localRepositoryMenu.target.type === 'file' && <button disabled={!activeLocalRepository.files.find((file) => file.path === localRepositoryMenu.target.path)?.gitStatus} onClick={() => { const target = localRepositoryMenu.target; setLocalRepositoryMenu(null); void discardLocalRepositoryFile(target) }}>{t('放弃该文件修改')}</button>}
                  {localRepositoryMenu.target.type !== 'root' && <><button onClick={() => { const target = localRepositoryMenu.target; setLocalRepositoryMenu(null); startLocalRepositoryRename(target) }}>{t('重命名')}</button><button onClick={() => { setLocalRepositoryClipboard({ mode: 'copy', target: localRepositoryMenu.target }); setLocalRepositoryMenu(null); setLocalGitNotice(`${t('已复制')} ${localRepositoryMenu.target.name}，${t('请在目标文件夹右键粘贴')}`) }}>{t('复制')}</button><button onClick={() => { setLocalRepositoryClipboard({ mode: 'cut', target: localRepositoryMenu.target }); setLocalRepositoryMenu(null); setLocalGitNotice(`${t('已剪切')} ${localRepositoryMenu.target.name}，${t('请在目标文件夹右键粘贴')}`) }}>{t('剪切')}</button><button onClick={() => { void navigator.clipboard.writeText(localRepositoryMenu.target.path); setLocalRepositoryMenu(null); setLocalGitNotice(t('已复制相对路径')) }}>{t('复制相对路径')}</button></>}
                  {(localRepositoryMenu.target.type === 'folder' || localRepositoryMenu.target.type === 'root') && <><button disabled={!localRepositoryClipboard} onClick={() => { const folder = localRepositoryMenu.target.path; setLocalRepositoryMenu(null); void pasteLocalRepositoryClipboard(folder) }}>{t('粘贴')}{localRepositoryClipboard ? `“${localRepositoryClipboard.target.name}”` : ''}</button></>}
                  {localRepositoryMenu.target.type !== 'root' && <><hr/><button className="danger" onClick={() => { const target = localRepositoryMenu.target; setLocalRepositoryMenu(null); void removeLocalRepositoryTarget(target) }}>{t('删除')}</button></>}
                  {localRepositoryMenu.target.type === 'root' && <button onClick={() => { void navigator.clipboard.writeText(activeLocalRepository.root); setLocalRepositoryMenu(null); setLocalGitNotice(t('已复制文件夹路径')) }}>{t('复制文件夹路径')}</button>}
                </RepositoryContextMenuPortal>}
                {localRepositoryHistory && <div className="repository-history-popover" style={{ left: localRepositoryHistory.x, top: localRepositoryHistory.y }} onPointerDown={(event) => event.stopPropagation()}>
                  <header><div><strong>文件历史</strong><small title={localRepositoryHistory.target.path}>{localRepositoryHistory.target.path}</small></div><button className="header-icon" aria-label="关闭历史记录" onClick={() => setLocalRepositoryHistory(null)}><Icon name="x" /></button></header>
                  {localRepositoryHistory.error && <div className="repository-history-error"><Icon name="warning" /><span>{localRepositoryHistory.error}</span></div>}
                  {localRepositoryHistory.loading && !localRepositoryHistory.commits.length ? <div className="repository-history-state"><Icon name="spinner" /><span>正在读取提交历史…</span></div> : localRepositoryHistory.commits.length ? <div className="repository-history-list" role="list">{localRepositoryHistory.commits.map((commit) => <button className="repository-history-item" key={commit.sha} disabled={localRepositoryHistory.loading} onClick={() => void openLocalRepositoryHistoryVersion(commit)}><Icon name="clock" /><span><strong>{formatCommitDate(commit.date)}</strong><small><code title={commit.sha}>{commit.sha.slice(0, 7)}</code><em> · {activeLocalRepository.branch} · {commit.author}</em></small><b title={commit.message}>{commit.message.split('\n')[0]}</b></span><Icon name="chevron-right" /></button>)}</div> : <div className="repository-history-state"><Icon name="clock" /><span>没有找到该文件的提交记录</span></div>}
                </div>}
              </> : !githubConfig ? <div className="repository-unbound"><Icon name="github" /><strong>尚未绑定 GitHub 仓库</strong><span>绑定后可浏览 Markdown 文件并在本地暂存修改。</span><button onClick={() => { setRepositorySettingsTab('remote'); setActivePanel('github') }}>绑定仓库</button></div> : <>
                <div className="repository-toolbar"><div><span className="repository-toolbar-title"><ProviderIcon provider={githubConfig.provider || 'github'} size={15} className="repository-toolbar-provider" /><strong>{githubConfig.owner}/{githubConfig.repo}</strong></span><small>{getProviderCapabilities(githubConfig.provider || 'github').label} · {repositoryCommitRef ? `commit ${repositoryCommitRef.slice(0, 7)}` : githubConfig.branch}</small></div><button className="discard-button" title={repositoryCommitRef ? '查看 commit 阶段时不能放弃当前分支修改' : '放弃所有本地修改'} onClick={() => void discardRepositoryChanges()} disabled={githubBusy || Boolean(repositoryCommitRef) || !hasRepositoryDrafts}><Icon name="undo" busy={repositoryDiscardLoading} /><span>放弃</span></button>{renderRepositoryCreationActions(repositoryRoot, true)}<button className="repository-icon-button" title="仓库设置" aria-label="仓库设置" onClick={() => setActivePanel('github')}><i><Icon name="settings" /></i></button><button className="repository-icon-button" title="刷新当前分支" aria-label="刷新当前分支" onClick={() => void refreshRepositoryView()} disabled={githubBusy}><i><Icon name="refresh" busy={repositoryRefreshLoading} /></i></button><button className="repository-icon-button sync-button" title={repositoryCommitRef ? '查看 commit 阶段时不能同步' : changedFiles.length ? `同步 ${changedFiles.length} 个修改` : '没有待同步修改'} aria-label={repositoryCommitRef ? '查看 commit 阶段时不能同步' : changedFiles.length ? `同步 ${changedFiles.length} 个修改` : '没有待同步修改'} onClick={() => void pushRepositoryChanges()} disabled={githubBusy || Boolean(repositoryCommitRef) || !changedFiles.length}><i><Icon name="sync" busy={repositorySyncLoading} /></i></button></div>
                {githubError && <div className="repository-error"><Icon name="warning" />{githubError}</div>}
                {githubNotice && <div className="repository-notice"><Icon name="check" />{githubNotice}</div>}
                <div className={`repository-tree ${(repositoryTouchDrag ? repositoryTouchDrag.dropFolder : repositoryDropFolder) === '' ? 'drop-root' : ''} ${repositoryTouchDrag?.dragging ? 'touch-dragging' : ''}`} role="tree" aria-label="GitHub Markdown 文件树" data-repository-type="root" data-repository-path="" onContextMenu={(event) => openRepositoryMenu(event, repositoryRoot)} onTouchStart={(event) => startRepositoryTouch(event, { type: 'root', path: '', name: '仓库根目录' })} onTouchMove={moveRepositoryTouch} onTouchEnd={endRepositoryTouch} onTouchCancel={cancelRepositoryTouchGesture} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; const target = draggedRepositoryTarget; setRepositoryDropFolder(target ? normalizeRepositoryDropFolder(target, '') : null) }} onDrop={(event) => { event.preventDefault(); void dropRepositoryTarget('') }}>
                  {repositoryRows.length ? repositoryRows.map((row) => {
                    const isRenaming = renamingRepositoryTarget?.type === row.type && renamingRepositoryTarget.path === row.path
                    const activeDropFolder = repositoryTouchDrag ? repositoryTouchDrag.dropFolder : repositoryDropFolder
                    const isDropZone = activeDropFolder !== null && activeDropFolder !== '' && (row.path === activeDropFolder || row.path.startsWith(`${activeDropFolder}/`))
                    const isTouchSource = repositoryTouchDrag?.target.path === row.path
                    const isLoading = repositoryLoadingPath === row.path
                    if (row.type === 'folder') return <div className={`tree-folder ${isDropZone ? 'drop-zone' : ''} ${isTouchSource ? 'touch-source' : ''}`} role="treeitem" aria-expanded={!collapsedFolders.has(row.path)} data-repository-type="folder" data-repository-path={row.path} draggable={!repositoryCommitRef && !isRenaming} key={`folder:${row.path}`} style={{ paddingLeft: 8 + row.depth * 16 }} onTouchStart={(event) => startRepositoryTouch(event, row)} onTouchMove={moveRepositoryTouch} onTouchEnd={endRepositoryTouch} onTouchCancel={cancelRepositoryTouchGesture} onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', row.path); event.dataTransfer.setData('application/x-markmap-repository-path', row.path); setDraggedRepositoryTarget(row); setRepositoryDropFolder(null) }} onDragEnd={() => { setDraggedRepositoryTarget(null); setRepositoryDropFolder(null) }} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; const target = draggedRepositoryTarget; setRepositoryDropFolder(target ? normalizeRepositoryDropFolder(target, row.path) : null) }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); void dropRepositoryTarget(row.path) }} onContextMenu={(event) => openRepositoryMenu(event, row)}><span className="tree-indent-guides" aria-hidden="true" style={{ width: row.depth * 16 }} />{isRenaming ? <div className="tree-inline-edit"><Icon name="folder" /><input autoFocus value={repositoryRenameValue} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setRepositoryRenameValue(event.target.value)} onBlur={finishRepositoryRename} onContextMenu={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Enter') finishRepositoryRename(); if (event.key === 'Escape') setRenamingRepositoryTarget(null) }} /></div> : <button onClick={() => { if (consumeRepositoryLongPressClick()) return; setCollapsedFolders((current) => { const next = new Set(current); if (next.has(row.path)) next.delete(row.path); else next.add(row.path); return next }) }}><Icon name={collapsedFolders.has(row.path) ? 'chevron-right' : 'chevron-down'} /><Icon name="folder" /><span>{row.name}</span></button>}</div>
                    const destination = parentPath(row.path)
                    return <div className={`tree-file ${activeRepoPath === row.path ? 'active' : ''} ${row.cached?.status === 'deleted' ? 'deleted' : ''} ${isDropZone ? 'drop-zone' : ''} ${isTouchSource ? 'touch-source' : ''}`} role="treeitem" data-repository-type="file" data-repository-path={row.path} draggable={!repositoryCommitRef && !isRenaming && row.cached?.status !== 'deleted'} key={`file:${row.path}`} style={{ paddingLeft: 12 + row.depth * 16 }} onTouchStart={(event) => startRepositoryTouch(event, row)} onTouchMove={moveRepositoryTouch} onTouchEnd={endRepositoryTouch} onTouchCancel={cancelRepositoryTouchGesture} onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', row.path); event.dataTransfer.setData('application/x-markmap-repository-path', row.path); setDraggedRepositoryTarget(row); setRepositoryDropFolder(null) }} onDragEnd={() => { setDraggedRepositoryTarget(null); setRepositoryDropFolder(null) }} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; const target = draggedRepositoryTarget; setRepositoryDropFolder(target ? normalizeRepositoryDropFolder(target, destination) : null) }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); void dropRepositoryTarget(destination) }} onContextMenu={(event) => openRepositoryMenu(event, row)}><span className="tree-indent-guides" aria-hidden="true" style={{ width: row.depth * 16 }} />{isRenaming ? <div className="tree-open tree-inline-edit"><Icon name="map" /><input autoFocus value={repositoryRenameValue} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setRepositoryRenameValue(event.target.value)} onBlur={finishRepositoryRename} onContextMenu={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Enter') finishRepositoryRename(); if (event.key === 'Escape') setRenamingRepositoryTarget(null) }} /></div> : <button className="tree-open" disabled={row.cached?.status === 'deleted'} onClick={() => { if (!consumeRepositoryLongPressClick()) openRepositoryRow(row) }}><Icon name={documentModeForName(row.name) === 'mermaid' ? 'mermaid-svg' : 'map'} busy={isLoading} /><span>{repositoryCommitRef ? historicalFileName(row.name, repositoryCommitRef) : row.name}</span></button>}{row.cached ? row.cached.status !== 'clean' ? <b>{row.cached.status === 'renamed' ? 'R' : row.cached.status === 'added' ? 'A' : row.cached.status === 'deleted' ? 'D' : 'M'}</b> : <i className="cached" title="已拉取并同步" /> : <i className="remote" title="尚未拉取" />}</div>
                  }) : <div className="github-empty">{githubBusy ? '正在读取仓库…' : '仓库中没有 Markdown 文件'}</div>}
                </div>
                <footer className="repository-status"><span className={changedFiles.length && !repositoryCommitRef ? 'dirty' : 'clean'} /><span className="repository-status-label">{repositoryCommitRef ? `查看 commit ${repositoryCommitRef.slice(0, 7)} · 文件打开后为独立缓存` : changedFiles.length ? `${changedFiles.length} 个文件已暂存但未推送` : '所有缓存文件均已同步'}</span><button className="repository-branch-button" title="查看仓库 Git Graph 与切换分支" aria-label="查看仓库 Git Graph 与切换分支" aria-expanded={Boolean(repositoryGraph)} onClick={() => { if (repositoryGraph) setRepositoryGraph(null); else void openRepositoryGraph() }}><Icon name="branch" /><span>{githubConfig.branch}</span></button></footer>
                {repositoryGraph && <div className={`repository-graph-popover ${repositoryGraphBranchesOpen ? 'is-picking-branch' : ''}`} onMouseDown={(event) => event.stopPropagation()}>
                  <header><div><strong>仓库提交历史</strong><small>{githubConfig.owner}/{githubConfig.repo} · {githubConfig.branch}</small></div><button className="header-icon" aria-label="关闭仓库提交历史" onClick={() => setRepositoryGraph(null)}><Icon name="x" /></button></header>
                  {repositoryGraph.error && <div className="repository-graph-error"><Icon name="warning" /><span>{repositoryGraph.error}</span></div>}
                  <button className="repository-graph-branch-toggle" aria-expanded={repositoryGraphBranchesOpen} onClick={() => setRepositoryGraphBranchesOpen((value) => !value)}><Icon name="branch" /><span>{t(repositoryGraphBranchesOpen ? '返回提交历史' : '切换分支')}</span><strong title={githubConfig.branch}>{githubConfig.branch}</strong><Icon name={repositoryGraphBranchesOpen ? 'chevron-down' : 'chevron-right'} /></button>
                  {repositoryGraphBranchesOpen ? <RepositoryGraphBranches branches={repositoryGraph.branches} current={githubConfig.branch} busy={githubBusy || repositoryGraph.loading} onSelect={(branch) => { if (branch.name === githubConfig.branch) setRepositoryGraphBranchesOpen(false); else void switchRepositoryBranch(branch) }} />
                  : repositoryGraph.loading && !repositoryGraph.commits.length ? <div className="repository-graph-state"><Icon name="spinner" /><span>正在读取仓库提交历史…</span></div> : repositoryGraph.commits.length ? <div className="repository-graph-list">{repositoryGraph.commits.map((commit) => <button className={`repository-graph-commit ${repositoryCommitRef === commit.sha ? 'active' : ''}`} key={commit.sha} disabled={repositoryGraph.loading || githubBusy} onClick={() => void openRepositoryCommit(commit)}><span className="repository-graph-rail"><i /></span><span className="repository-graph-commit-info"><strong title={commit.message}>{commit.message.split('\n')[0]}</strong><small><code title={commit.sha}>{commit.sha.slice(0, 7)}</code><em> · {githubConfig.branch} · {commit.author} · {formatCommitDate(commit.date)}</em></small></span><Icon name="chevron-right" /></button>)}</div> : <div className="repository-graph-state"><Icon name="clock" /><span>没有找到仓库提交记录</span></div>}
                </div>}
                {repositoryMenu && <RepositoryContextMenuPortal x={repositoryMenu.x} y={repositoryMenu.y}>
                  <strong>{t(repositoryMenu.target.name)}</strong>
                  {renderRepositoryCreationActions(repositoryMenu.target, false)}
                  <hr />
                  {repositoryMenu.target.type !== 'root' && <><button onClick={() => { const target = repositoryMenu.target; setRepositoryMenu(null); startRepositoryRename(target) }}>{t('重命名')}</button><button onClick={() => { setRepositoryClipboard({ mode: 'copy', target: repositoryMenu.target }); setRepositoryMenu(null) }}>{t('复制')}</button><button onClick={() => { setRepositoryClipboard({ mode: 'cut', target: repositoryMenu.target }); setRepositoryMenu(null) }}>{t('剪切')}</button></>}
                  {repositoryMenu.target.type === 'file' && <button disabled={!repositoryMenuFile?.remote} title={repositoryMenuFile?.remote ? t('查看该文件的历史提交') : t('本地新增文件还没有远程提交记录')} onClick={() => { const menu = repositoryMenu; if (menu) void openRepositoryHistory(menu.target, menu.x, menu.y) }}>{t('查看历史提交')}</button>}
                  {repositoryMenu.target.type === 'file' && <button disabled={!repositoryMenuFile?.cached || repositoryMenuFile.cached.status === 'clean'} onClick={() => { const target = repositoryMenu.target; setRepositoryMenu(null); void discardRepositoryFile(target) }}>{t('放弃该文件修改')}</button>}
                  {(repositoryMenu.target.type === 'folder' || repositoryMenu.target.type === 'root') && <><button disabled={!repositoryClipboard} onClick={() => { const folder = repositoryMenu.target.path; setRepositoryMenu(null); void pasteRepositoryClipboard(folder) }}>{t('粘贴')}{repositoryClipboard ? `“${repositoryClipboard.target.name}”` : ''}</button></>}
                  {repositoryMenu.target.type !== 'root' && <><hr/><button className="danger" onClick={() => { const target = repositoryMenu.target; setRepositoryMenu(null); void deleteRepositoryTarget(target) }}>{t('删除')}</button></>}
                </RepositoryContextMenuPortal>}
                {repositoryHistory && <div className="repository-history-popover" style={{ left: repositoryHistory.x, top: repositoryHistory.y }} onPointerDown={(event) => event.stopPropagation()}>
                  <header><div><strong>文件历史</strong><small title={repositoryHistory.target.path}>{repositoryHistory.target.path}</small></div><button className="header-icon" aria-label="关闭历史记录" onClick={() => setRepositoryHistory(null)}><Icon name="x" /></button></header>
                  {repositoryHistory.error && <div className="repository-history-error"><Icon name="warning" /><span>{repositoryHistory.error}</span></div>}
                  {repositoryHistory.loading && !repositoryHistory.commits.length ? <div className="repository-history-state"><Icon name="spinner" /><span>正在读取提交历史…</span></div> : repositoryHistory.commits.length ? <div className="repository-history-list" role="list">{repositoryHistory.commits.map((commit) => <button className="repository-history-item" key={commit.sha} disabled={repositoryHistory.loading} onClick={() => void openRepositoryHistoryVersion(commit)}><Icon name="clock" /><span><strong>{formatCommitDate(commit.date)}</strong><small><code title={commit.sha}>{commit.sha.slice(0, 7)}</code><em> · {githubConfig?.branch || '当前分支'} · {commit.author}</em></small><b title={commit.message}>{commit.message.split('\n')[0]}</b></span><Icon name="chevron-right" /></button>)}</div> : <div className="repository-history-state"><Icon name="clock" /><span>没有找到该文件的提交记录</span></div>}
                </div>}
                {repositoryTouchDrag?.dragging && <div className={`repository-touch-drag-ghost ${repositoryTouchDrag.dropFolder === null ? 'invalid' : ''}`} style={{ left: Math.min(repositoryTouchDrag.x + 14, window.innerWidth - 190), top: Math.min(repositoryTouchDrag.y + 14, window.innerHeight - 48) }}><Icon name={repositoryTouchDrag.target.type === 'folder' ? 'folder' : 'map'} /><span>{repositoryTouchDrag.target.name}</span></div>}
                {repositoryTouchDrag && <div className="repository-touch-drag-indicator"><Icon name={repositoryTouchDrag.dragging ? 'folder' : 'more'} /><span>{repositoryTouchDrag.dragging ? repositoryTouchDrag.dropFolder !== null ? `移动到 ${repositoryTouchDrag.dropFolder || '仓库根目录'}` : '这里不能放置' : '松开打开菜单，移动手指可拖拽'}</span></div>}
              </>}
            </div>}
          </>}
        </section>

        <div className="split-handle">{!editorHidden && <div className="grab-zone" onPointerDown={startResize} onKeyDown={resizeWithKeyboard} role="separator" aria-orientation="vertical" aria-controls="workspace-editor" tabIndex={0} aria-valuemin={24} aria-valuemax={76} aria-valuenow={Math.round(editorWidth)} aria-label={t('调整编辑器与预览宽度')}><span /></div>}<button className="split-toggle" aria-controls="workspace-editor" aria-expanded={!editorHidden} onClick={toggleEditor} title={t(editorCollapsed ? '展开侧栏' : '收起侧栏')} aria-label={t(editorCollapsed ? '展开侧栏' : '收起侧栏')}><Icon name="chevron-left" /></button></div>

        <section className="preview-pane" aria-label="思维导图预览" style={{ '--preview-background': previewBackgroundColor, '--preview-foreground': previewTextColor } as CSSProperties}>
          <>
            <nav className="document-tabs-bar" aria-label="打开的文档">
              {tabScrollState.overflow && <button type="button" className="document-tab-scroll-button" disabled={!tabScrollState.canBack} aria-label="向前滚动标签页" title="向前滚动标签页" onClick={() => scrollDocumentTabs(-1)}><Icon name="chevron-left" /></button>}
              <div
                ref={documentTabsScrollRef}
                className={`document-tabs-scroll${tabScrollState.canBack ? ' can-back' : ''}${tabScrollState.canForward ? ' can-forward' : ''}`}
                role="tablist"
                onWheel={(event) => {
                  const scroller = documentTabsScrollRef.current
                  if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 2) return
                  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
                    event.preventDefault()
                    scroller.scrollLeft += event.deltaY
                  }
                }}
              >
                {documentTabs.map((tab) => <div
                  className={`document-tab ${tab.id === activeTabId ? 'active' : ''} ${tab.id === draggingTabId ? 'dragging' : ''} ${closingTabIds.includes(tab.id) ? 'closing' : ''}`}
                  data-tab-id={tab.id}
                  key={tab.id}
                  onMouseDown={(event) => { if (event.button === 1) event.preventDefault() }}
                  onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); closeDocumentTab(tab.id) } }}
                >
                  <button type="button" className="document-tab-select" role="tab" aria-selected={tab.id === activeTabId} title={tab.localPath ?? tab.name} onPointerDown={(event) => { startDocumentTabDrag(event, tab.id); if (tab.id !== activeTabId) activateDocumentTab(tab.id) }} onClick={() => { if (suppressTabClickRef.current !== tab.id) activateDocumentTab(tab.id) }}><Icon name={documentModeForName(tab.id === activeTabId ? fileName : tab.name) === 'mermaid' ? 'mermaid-svg' : 'map'} /><span>{tab.name}</span>{tabHasUnsavedChanges(tab.id === activeTabId ? { ...tab, content: markdown } : tab) ? <i className="dirty" title="有未保存的修改" /> : (tab.repositoryPath || tab.localPath || tab.desktopFileId) && <i title={tab.repositoryPath ? t('Git 仓库文档') : t('已保存到磁盘')} />}</button>
                   <button type="button" className="document-tab-close" aria-label={`关闭 ${tab.name}`} title={t('关闭标签页')} onClick={() => closeDocumentTab(tab.id)}><Icon name="x" /></button>
                </div>)}
              </div>
              {tabScrollState.overflow && <button type="button" className="document-tab-scroll-button" disabled={!tabScrollState.canForward} aria-label="向后滚动标签页" title="向后滚动标签页" onClick={() => scrollDocumentTabs(1)}><Icon name="chevron-right" /></button>}
               <button type="button" className="document-tab-new" aria-label={t('新建 Markdown 文件')} title={t('新建 Markdown 文件')} onClick={createBlankDocumentTab}><Icon name="file-plus" /></button>
              <button type="button" className="document-tab-new" aria-label={t('新建 Mermaid 文档')} title={t('新建 Mermaid 文档')} onClick={createMermaidDocumentTab}><Icon name="mermaid-svg" /></button>
             </nav>
             {!pureEditorActive && !hasOpenDocument && <div className="document-empty-state preview-empty-state"><Icon name="map" /><strong>当前没有打开文件</strong><span>新建或打开 Markdown 后，这里会显示思维导图。</span><div><button type="button" onClick={() => void chooseMarkdownFile()}><Icon name="folder" />打开文件</button><button type="button" className="primary" onClick={createBlankDocumentTab}><Icon name="plus" />{t('新建标签页')}</button></div></div>}
            {pureEditorActive ? (
              <div className="pure-editor-stage">
                <div className="preview-floating-tools pure-editor-floating-tools">
                  <button type="button" className="desktop-only-tool" onClick={() => changeWorkspaceMode('mindmap')} title={t(documentMode === 'mermaid' ? '切换到 Mermaid 预览' : '切换到思维导图模式')} aria-label={t(documentMode === 'mermaid' ? '切换到 Mermaid 预览' : '切换到思维导图模式')}><Icon name={documentMode === 'mermaid' ? 'mermaid-svg' : 'map'} /></button>
                </div>
                {renderMarkdownEditorSurface(true)}
                {showMindmapCanvas && (
                  <div className="map-canvas offscreen-for-export" data-color-scheme={previewDarkMode ? 'dark' : 'light'} aria-hidden="true" style={{ '--preview-background': previewBackgroundColor, '--preview-foreground': previewTextColor } as React.CSSProperties}>
                    <svg id={MARKMAP_PREVIEW_ID} ref={svgRef} style={{ '--markmap-font': effectiveMarkmapFont, '--markmap-text-color': previewTextColor, '--markmap-circle-open-bg': previewCircleOpenBackground, '--markmap-code-bg': previewCodeBackground, '--markmap-code-color': previewCodeColor, '--markmap-a-color': previewLinkColor } as React.CSSProperties} />
                  </div>
                )}
              </div>
            ) : documentMode === 'mermaid'
              ? <div className={effectiveShowGrid ? 'standalone-mermaid-canvas' : 'standalone-mermaid-canvas no-grid'} onClickCapture={handlePreviewLinkClick} onAuxClickCapture={handlePreviewAuxClick} style={{ '--preview-background': previewBackgroundColor, '--preview-foreground': previewTextColor, '--mermaid-font-family': previewFonts[settings.previewFont].family, '--mermaid-font-size': String(settings.previewFontSize) + 'px', '--mermaid-font-weight': settings.previewWeight } as React.CSSProperties}>
                  <div className="preview-floating-tools">
                    <button type="button" className="mobile-pane-switch" onClick={() => setMobilePane('editor')} title={t('返回编辑器')}><Icon name="svg-editor" /><span>{t('编辑器')}</span></button>
                    <button type="button" className="desktop-only-tool" onClick={() => changeWorkspaceMode('editor')} title={t('切换到纯编辑器模式')} aria-label={t('切换到纯编辑器模式')}><Icon name="svg-editor" /></button>
                    <button type="button" onClick={() => standaloneMermaidFit?.()} disabled={!standaloneMermaidFit} title={t('适应画布')} aria-label={t('适应画布')}><Icon name="focus" /></button>
                    <button type="button" onClick={() => openPreferencesPanel('preview')} title={t('预览设置')} aria-label={t('预览设置')}><Icon name="settings" /></button>
                  </div>
                  <StandaloneMermaidPreview key={`${activeTabId}:${previewDarkMode ? 'dark' : 'default'}:${JSON.stringify(mermaidPreviewRenderOptions)}:${renderedMarkdown}`} source={renderedMarkdown} theme={previewDarkMode ? 'dark' : 'default'} renderOptions={mermaidPreviewRenderOptions} onRendered={setStandaloneMermaidViewer} onFitReady={registerStandaloneMermaidFit} />
                </div>
              : <div className={effectiveShowGrid ? 'map-canvas' : 'map-canvas no-grid'} data-color-scheme={previewDarkMode ? 'dark' : 'light'} onContextMenu={handlePreviewContextMenu} onPointerDown={handlePreviewBlankPointerDown} onClickCapture={handlePreviewClick} onDoubleClickCapture={openMarkmapMermaidImage} onAuxClickCapture={handlePreviewAuxClick} style={{ '--preview-background': previewBackgroundColor, '--preview-foreground': previewTextColor } as React.CSSProperties}>
                  <div className="preview-floating-tools">
                    <button type="button" className="mobile-pane-switch" onClick={() => setMobilePane('editor')} title={t('返回编辑器')}><Icon name="svg-editor" /><span>{t('编辑器')}</span></button>
                    <button type="button" className="desktop-only-tool" onClick={() => changeWorkspaceMode('editor')} title={t('切换到纯编辑器模式')} aria-label={t('切换到纯编辑器模式')}><Icon name="svg-editor" /></button>
                    <button type="button" onClick={() => mmRef.current?.fit()} title={t('适应画布')} aria-label={t('适应画布')}><Icon name="focus" /></button>
                    <button type="button" onClick={() => openPreferencesPanel('preview')} title={t('预览设置')} aria-label={t('预览设置')}><Icon name="settings" /></button>
                  </div>
                  <svg id={MARKMAP_PREVIEW_ID} ref={svgRef} style={{ '--markmap-font': effectiveMarkmapFont, '--markmap-text-color': previewTextColor, '--markmap-circle-open-bg': previewCircleOpenBackground, '--markmap-code-bg': previewCodeBackground, '--markmap-code-color': previewCodeColor, '--markmap-a-color': previewLinkColor } as React.CSSProperties} />
                </div>}
          </>
        </section>
      </section>

      {mobileTabsOpen && <div className="mobile-tabs-backdrop" onMouseDown={() => setMobileTabsOpen(false)}>
        <section className="mobile-tabs-sheet" role="dialog" aria-modal="true" aria-label={t('文档标签页')} onMouseDown={(event) => event.stopPropagation()}>
          <header><div><strong>{t('文档标签页')}</strong><small>{documentTabs.length} 个打开的文档</small></div><button type="button" className="header-icon" aria-label={t('关闭文档标签页')} onClick={() => setMobileTabsOpen(false)}><Icon name="x" /></button></header>
          <div className="mobile-tabs-list" role="tablist">{documentTabs.map((tab, index) => <article className={`${tab.id === activeTabId ? 'active' : ''} ${tabHasUnsavedChanges(tab.id === activeTabId ? { ...tab, content: markdown } : tab) ? 'dirty' : ''}`} key={tab.id}>
            <button type="button" className="mobile-tab-select" role="tab" aria-selected={tab.id === activeTabId} onClick={() => activateDocumentTab(tab.id)}><span><Icon name={documentModeForName(tab.id === activeTabId ? fileName : tab.name) === 'mermaid' ? 'svg-editor' : 'map'} /><b>{index + 1}</b></span><span><strong>{tab.name}</strong><small>{tabHasUnsavedChanges(tab.id === activeTabId ? { ...tab, content: markdown } : tab) ? t('未保存的修改') : tab.repositoryPath ? t('Git 仓库文档') : tab.localPath ? tab.localPath : tab.desktopFileId ? t('已保存到磁盘') : tab.id === activeTabId ? t('当前文档') : documentModeForName(tab.id === activeTabId ? fileName : tab.name) === 'mermaid' ? t('Mermaid 文档') : t('Markdown 文档')}</small></span></button>
            <button type="button" className="mobile-tab-close" aria-label={`关闭 ${tab.name}`} onClick={() => closeDocumentTab(tab.id)}><Icon name="x" /></button>
          </article>)}</div>
          <footer><button type="button" onClick={() => { setMobileTabsOpen(false); void chooseMarkdownFile() }}><Icon name="folder" />{t('打开文件')}</button><button type="button" onClick={createBlankDocumentTab} aria-label={t('新建 Markdown 文件')}><Icon name="file-plus" />Markdown</button><button type="button" onClick={createMermaidDocumentTab} aria-label={t('新建 Mermaid 文档')}><Icon name="mermaid-svg" />Mermaid</button></footer>
        </section>
      </div>}

      {pendingCloseTab && <div className="unsaved-dialog-backdrop" onMouseDown={() => !pendingCloseBusy && setPendingCloseTabId(null)}>
        <section className="unsaved-dialog" role="alertdialog" aria-modal="true" aria-labelledby="unsaved-dialog-title" onMouseDown={(event) => event.stopPropagation()}>
          <header><span><Icon name="warning" /></span><div><strong id="unsaved-dialog-title">{t(`保存对“${pendingCloseTab.name}”的修改？`)}</strong><small>{pendingCloseTab.localPath || pendingCloseTab.desktopPath || t('当前标签页还没有可持续写入的位置')}</small></div></header>
          <p>{pendingCloseTab.localRepositoryId || pendingCloseTab.desktopFileId ? t('保存会把当前内容写回磁盘，然后关闭标签页。') : t('可以先保存一份源文件，再关闭标签页。')}</p>
          {pendingCloseError && <div className="export-error"><Icon name="warning" />{pendingCloseError}</div>}
          <footer><button type="button" disabled={pendingCloseBusy} onClick={() => setPendingCloseTabId(null)}>{t('取消')}</button><button type="button" className="danger" disabled={pendingCloseBusy} onClick={() => { const id = pendingCloseTab.id; setPendingCloseTabId(null); closeDocumentTab(id, true) }}>{t('不保存')}</button><button type="button" className="primary" disabled={pendingCloseBusy} onClick={() => void savePendingDocumentAndClose()}>{pendingCloseBusy ? t('正在保存…') : pendingCloseTab.localRepositoryId || pendingCloseTab.desktopFileId ? t('保存并关闭') : t('下载副本并关闭')}</button></footer>
        </section>
      </div>}

      {windowClosePending && <div className="unsaved-dialog-backdrop">
        <section className="unsaved-dialog" role="alertdialog" aria-modal="true" aria-labelledby="window-close-dialog-title">
          <header><span><Icon name="warning" /></span><div><strong id="window-close-dialog-title">{t('关闭 markmap++？')}</strong><small>{t(`${windowUnsavedCount} 个文件有未保存的修改`)}</small></div></header>
          <p>{t('不保存并退出会丢弃这些标签页中尚未写入磁盘或下载的内容。')}</p>
          <footer><button type="button" onClick={() => setWindowClosePending(false)}>{t('继续编辑')}</button><button type="button" className="danger" onClick={() => { setWindowClosePending(false); void desktopApi()?.windowControl.close() }}>{t('不保存并退出')}</button></footer>
        </section>
      </div>}

       {mobileSelection && !linkPickerSelection && <MobileSelectionActionBar hasLink={mobileSelection.source === 'editor' ? Boolean(mobileSelection.link) : Boolean(mobileSelection.anchor)} onLink={() => { const selection = mobileSelection; if (!selection) return; setLinkPickerSelection(selection); setMobileSelection(null) }} onRemoveLink={() => { const selection = mobileSelection; if (!selection) return; removeSelectionLink(selection); setMobileSelection(null) }} onInlineMath={() => { const selection = mobileSelection; if (!selection) return; applyInlineMath(selection); setMobileSelection(null) }} formatting={mobileSelection.source === 'visual' ? { toggleMark: mobileSelection.toggleMark, isMarkActive: mobileSelection.isMarkActive, setInlineStyle: mobileSelection.setInlineStyle, isInlineStyleActive: mobileSelection.isInlineStyleActive, setInlineMath: mobileSelection.setInlineMath, isInlineMathActive: mobileSelection.isInlineMathActive } : undefined} />}
       {selectionMenu && <SelectionActionMenu x={selectionMenu.x} y={selectionMenu.y} text={selectionMenu.text} hasLink={selectionMenu.source === 'editor' ? Boolean(selectionMenu.link) : Boolean(selectionMenu.anchor)} onCopy={() => void copySelection(selectionMenu)} onCut={() => void cutSelection(selectionMenu)} onPaste={() => void pasteSelection(selectionMenu)} onInlineMath={() => { const selection = selectionMenu; applyInlineMath(selection); setSelectionMenu(null) }} onLink={() => { setLinkPickerSelection(selectionMenu); setSelectionMenu(null) }} onRemoveLink={() => removeSelectionLink(selectionMenu)} onNativeMenu={() => allowNativeSelectionMenu(selectionMenu)} showNativeMenu={selectionMenu.source !== 'visual' && !desktopApi() && !touchSelectionMode} shortcutModifier={shortcutModifier} formatting={selectionMenu.source === 'visual' ? { toggleMark: selectionMenu.toggleMark, isMarkActive: selectionMenu.isMarkActive, setInlineStyle: selectionMenu.setInlineStyle, isInlineStyleActive: selectionMenu.isInlineStyleActive, setInlineMath: selectionMenu.setInlineMath, isInlineMathActive: selectionMenu.isInlineMathActive } : undefined} />}
      {linkPickerSelection && <RepositoryLinkPicker selectionText={linkPickerSelection.text} paths={repositoryPaths} indexes={repositoryIndexes} onChoose={(target) => chooseRepositoryLink(linkPickerSelection, target)} onCreate={async (path) => (await createAgentFile(path, `# ${linkPickerSelection.text}\n`)).ok} onClose={() => setLinkPickerSelection(null)} />}
      {repositoryCreation && <RepositoryCreateDialog kind={repositoryCreation.kind} location={repositoryCreation.location} onCreate={(name) => createRepositoryEntry(repositoryCreation, name)} onClose={() => setRepositoryCreation(null)} />}
      {linkNotice && <div className="link-notice" role="status" aria-live="polite">{linkNotice}</div>}

      {activePanel && <div className="panel-backdrop" onMouseDown={() => { if (repositorySaveMode) cancelRepositorySave(); setActivePanel(null) }}>
        <section ref={settingsPanelRef} tabIndex={-1} className={`settings-panel ${activePanel === 'preferences' ? 'preferences-panel' : ''} ${activePanel === 'help' ? 'help-panel' : ''} ${activePanel === 'about' ? 'about-panel' : ''} ${activePanel === 'github' ? 'github-panel' : ''} ${activePanel === 'links' ? 'note-links-settings-panel' : ''} ${activePanel === 'export' ? 'export-panel' : ''} ${activePanel === 'export' && exportTab === 'repository' && repositorySaveMode ? 'repository-save-panel' : ''}`} role="dialog" aria-label={activePanel === 'preferences' ? t('偏好设置') : activePanel === 'export' ? t('导出设置') : activePanel === 'github' ? t('仓库设置') : activePanel === 'help' ? t('使用说明') : activePanel === 'about' ? t('关于 markmap++') : activePanel === 'links' ? t('笔记链接') : t('显示设置')} onMouseDown={(event) => event.stopPropagation()}>
          <header><div><strong>{activePanel === 'preferences' ? t('偏好设置') : activePanel === 'github' ? t('仓库设置') : activePanel === 'help' ? t('使用说明') : activePanel === 'about' ? t('关于 markmap++') : activePanel === 'links' ? t('笔记链接') : exportTab === 'repository' ? t('另存到 Git 仓库') : exportTab === 'document' ? t('导出文档') : documentMode === 'mermaid' ? t('导出 Mermaid 文档') : t('导出思维导图')}</strong>{activePanel !== 'help' && <small>{activePanel === 'preferences' ? t('编辑器与预览的显示偏好') : activePanel === 'export' ? exportTab === 'repository' ? t(documentMode === 'mermaid' ? '选择仓库位置并暂存当前 Mermaid' : '选择仓库位置并暂存当前 Markdown') : exportTab === 'document' ? t('按社区主题排版输出 PDF、HTML 或 Markdown') : documentMode === 'mermaid' ? t('Mermaid 图形与 .mmd 源文件') : t('选择格式与清晰度') : activePanel === 'github' ? t('在远程仓库与本地文件夹之间随时切换') : activePanel === 'about' ? t('版本、作者与上游项目鸣谢') : activePanel === 'links' ? t('反向链接、出站链接与失效目标') : t('更改会立即生效')}</small>}</div><div className="panel-header-actions"><button className="header-icon" onClick={() => { if (repositorySaveMode) cancelRepositorySave(); setActivePanel(null) }} aria-label={t('关闭')}><Icon name="x" /></button></div></header>
          {activePanel === 'github' && <div className="github-body">
            <div className="repository-settings-tabs" role="tablist"><button role="tab" aria-selected={repositorySettingsTab === 'remote'} className={repositorySettingsTab === 'remote' ? 'active' : ''} onClick={() => { setRepositorySettingsTab('remote'); if (githubConfig) setRepositorySource('remote') }}>{githubConfig ? <ProviderIcon provider={githubConfig.provider || 'github'} size={16} /> : <Icon name="github" />}<span>{t('远程仓库')}</span><b>{githubProfiles.length}</b></button><button role="tab" aria-selected={repositorySettingsTab === 'local'} className={repositorySettingsTab === 'local' ? 'active' : ''} onClick={() => { setRepositorySettingsTab('local'); if (localGitState.activeId) setRepositorySource('local') }}><ProviderIcon provider="local-git" size={16} /><span>{t('本地文件夹')}</span><b>{localGitState.repositories.length}</b></button></div>
            <div key={repositorySettingsTab} className="github-panel-stage">{repositorySettingsTab === 'remote' ? !githubConfig || addingRemoteRepository ? <RepositoryWizard
              currentConfig={githubConfig ? {
                provider: githubConfig.provider || 'github',
                owner: githubConfig.owner,
                repo: githubConfig.repo,
                branch: githubConfig.branch,
                token: githubConfig.token,
                authMethod: githubConfig.authMethod || 'pat',
                accountId: githubConfig.accountId,
                fullName: githubConfig.fullName,
                private: githubConfig.private,
                authSession: githubConfig.authSession,
                credentialKey: githubConfig.credentialKey,
              } : null}
              profiles={githubProfiles.map((profile) => ({
                ...profile,
                config: {
                  provider: profile.config.provider || 'github',
                  owner: profile.config.owner,
                  repo: profile.config.repo,
                  branch: profile.config.branch,
                  token: profile.config.token,
                  authMethod: profile.config.authMethod || 'pat',
                  accountId: profile.config.accountId,
                  fullName: profile.config.fullName,
                  private: profile.config.private,
                  authSession: profile.config.authSession,
                  credentialKey: profile.config.credentialKey,
                },
              }))}
              initialPendingAuth={pendingWizardAuth}
              onConsumePendingAuth={() => setPendingWizardAuth(null)}
              onSelectLocalGit={() => setRepositorySettingsTab('local')}
              onComplete={completeWizardConnection}
              onCancel={githubConfig ? () => { setAddingRemoteRepository(false); setWizardMode('connect') } : undefined}
              hasUnsavedChanges={cachedFiles.some((file) => file.status !== 'clean')}
              mode={wizardMode}
            /> : (() => {
              const activeProviderCaps = getProviderCapabilities(githubConfig.provider || 'github')
              const method = githubConfig.authMethod || 'pat'
              const methodText = method === 'device_flow' ? '设备授权' : method === 'oauth_pkce' ? '网页授权' : '访问令牌（PAT）'
              const openExternal = (url: string) => {
                const desktop = desktopApi()
                if (desktop) void desktop.openExternal(url)
                else window.open(url, '_blank', 'noopener,noreferrer')
              }
              return <div className="github-bound-settings">
                {githubProfiles.length > 1 && <div className="remote-repository-switcher">
                  <span className="remote-repository-switcher-label">{t('切换远程仓库')}</span>
                  <div className="remote-repository-list" role="listbox" aria-label={t('当前远程仓库')}>
                    {githubProfiles.map((profile) => {
                      const profileProvider = profile.config.provider || 'github'
                      const profileCaps = getProviderCapabilities(profileProvider)
                      const isActive = profile.id === repositoryProfileId(githubConfig)
                      return <button
                        key={profile.id}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className={`remote-repository-item ${isActive ? 'active' : ''}`}
                        onClick={() => void switchRemoteRepository(profile.id)}
                      >
                        <ProviderIcon provider={profileProvider} size={17} className="remote-repository-item-icon" />
                        <span>
                          <strong>{profile.config.owner}/{profile.config.repo}</strong>
                          <small>{profileCaps.label} · {profile.config.branch}</small>
                        </span>
                        {isActive && <Icon name="check" className="remote-repository-item-check" />}
                      </button>
                    })}
                  </div>
                </div>}
                <div className="github-repo-card"><ProviderIcon provider={githubConfig.provider || 'github'} size={24} /><span><strong>{githubConfig.owner}/{githubConfig.repo}</strong><small>{activeProviderCaps.label} · {githubConfig.branch} · {remoteHead ? remoteHead.slice(0, 7) : t('尚未刷新')} · {t(methodText)}{activeProviderCaps.readOnly ? ` · ${t('只读')}` : ''}</small></span></div>
                {activeProviderCaps.broadOAuthScope && method !== 'pat' && <div className="repo-wizard-banner warn">{t(activeProviderCaps.oauthScopeWarning || '')}</div>}
                {activeProviderCaps.readOnly && <div className="repo-wizard-banner warn">{t(activeProviderCaps.limitationNote || '')}</div>}
                {!activeProviderCaps.readOnly && <div className="settings-note"><Icon name="check" /><span>{t('编辑只写入浏览器本地缓存。只有点击仓库页的“同步”按钮时，才会自动创建一个 commit 并推送。')}</span></div>}
                {githubError && <div className="export-error"><Icon name="warning" />{githubError}</div>}
                {githubNotice && <div className="github-notice"><Icon name="check" />{githubNotice}</div>}
                <div className="repository-profile-actions">
                  <button type="button" onClick={() => { setWizardMode('switch-auth'); setAddingRemoteRepository(true) }}>{t('切换授权方式')}</button>
                  {(githubConfig.provider || 'github') === 'github' && method !== 'pat' && <button type="button" onClick={() => openExternal(githubAppInstallUrl())}>{t('管理仓库授权范围')}</button>}
                  <button type="button" onClick={() => { setWizardMode('connect'); setAddingRemoteRepository(true) }}><Icon name="plus" />{t('连接其他仓库')}</button>
                  <button className="github-unbind" type="button" onClick={() => void removeRemoteRepository()}>{t('移除当前绑定')}</button>
                </div>
              </div>
            })() : <div className="local-repositories-panel">
              {!desktopApi() && <div className="local-repositories-intro"><Icon name="folder" /><span><strong>{t('本地文件夹')}</strong><small>{t('浏览器无法直接访问本地文件夹，请在 markmap++ 桌面版中打开。')}</small></span></div>}
              <button className="local-repository-open" type="button" disabled={localGitBusy || !desktopApi()} onClick={() => void openLocalGitFolder()}><Icon name="folder" busy={localGitActivity === 'open-folder'} />{localGitActivity === 'open-folder' ? t('正在打开…') : t('打开本地文件夹')}</button>
              {localGitError && <div className="export-error"><Icon name="warning" />{localGitError}</div>}
              {localGitNotice && <div className="github-notice"><Icon name="check" />{localGitNotice}</div>}
              <div className="local-repository-cards">{localGitState.repositories.map((repository) => <article className={repository.id === localGitState.activeId ? 'active' : ''} key={repository.id}><button type="button" className="local-repository-select" onClick={() => void selectLocalRepository(repository.id)}>{repository.isGitRepository ? <ProviderIcon provider="local-git" size={17} /> : <Icon name="folder" />}<span><strong>{repository.name}</strong><small title={repository.root}>{repository.root}</small><em>{repository.isGitRepository && `${repository.branch} · ${repository.remoteLabel || t('仅本地')} · `}{t(`${repository.files.filter((file) => file.gitStatus !== 'D').length} 个文档`)}</em></span></button><button type="button" className="local-repository-forget" aria-label={`移除 ${repository.name} 的打开记录`} title="仅移除记录，不删除文件" onClick={() => void forgetLocalRepository(repository.id)}><Icon name="x" /></button></article>)}</div>
              {!localGitState.repositories.length && <div className="local-repositories-empty">{t('还没有打开过本地文件夹。')}</div>}
            </div>}</div>
          </div>}
          {activePanel === 'links' && activeRepoPath && <NoteLinksPanel embedded activePath={activeRepoPath} backlinks={backlinks} outgoing={outgoingLinks} indexedCount={repositoryIndexes.length} totalCount={repositoryPaths.length} loading={githubBusyAction === 'load-repository'} onOpenBacklink={(entry) => { setActivePanel(null); void openRepositoryLocation(entry.sourcePath, entry.line) }} onOpenOutgoing={(entry) => { if (!entry.broken) { setActivePanel(null); void openRepositoryLink(entry.href) } }} onIndexAll={() => void loadAllRepositoryNotes()} />}
          {activePanel === 'about' && <div className="about-body">
            <div className="about-hero"><img src={brandIconUrl} alt={t('应用图标')} /><div><strong>markmap++</strong><span>{t('Markdown 思维导图工作台')}</span></div></div>
            <dl className="about-meta"><div><dt>{t('版本')}</dt><dd>{desktopAppInfo?.appVersion || t('正在读取版本信息…')}</dd></div><div><dt>{t('作者')}</dt><dd>Jeoitim</dd></div><div><dt>{t('许可证')}</dt><dd>MIT</dd></div></dl>
            <div className="about-actions"><button type="button" onClick={() => openExternalLink('https://github.com/Jeoitim/markmap-pp')}><Icon name="github" /><span>{t('在 GitHub 上查看')}</span></button><button type="button" onClick={() => openExternalLink('https://github.com/Tem-man/markmap-plus')}><Icon name="github" /><span>{t('上游项目')}</span></button></div>
            <section className="about-credit"><strong>{t('上游项目与贡献者鸣谢')}</strong><p>{t('本项目基于 Tem-man/markmap-plus 开发，感谢上游项目及所有贡献者。')}</p><a href="https://github.com/Jeoitim/markmap-pp/graphs/contributors" target="_blank" rel="noreferrer">{t('查看项目贡献者')}</a></section>
          </div>}
          {activePanel === 'help' && <div className="help-body">
            <div className="help-tip-stage" role="region" aria-roledescription="carousel" aria-label="使用说明提示卡片" onTouchStart={startHelpSwipe} onTouchEnd={endHelpSwipe}>
              <button type="button" className="help-tip-nav" onClick={() => moveHelpTip(-1)} aria-label="上一条说明"><Icon name="chevron-left" /></button>
              <article key={helpTipIndex} className="help-tip-card" aria-live="polite">
                <div className="help-tip-heading"><span>{currentHelpTip.kicker}</span><small>{helpTipIndex + 1} / {HELP_TIP_COUNT}</small></div>
                <h2>{currentHelpTip.title}</h2>
                <p className="help-tip-description">{currentHelpTip.description}</p>
                {currentHelpTip.content}
              </article>
              <button type="button" className="help-tip-nav" onClick={() => moveHelpTip(1)} aria-label="下一条说明"><Icon name="chevron-right" /></button>
            </div>
            <div className="help-tip-footer"><div className="help-tip-dots" role="tablist" aria-label="选择说明提示"><span className="sr-only">当前提示</span>{helpTips.map((tip, index) => <button type="button" key={tip.kicker} className={index === helpTipIndex ? 'active' : ''} role="tab" aria-selected={index === helpTipIndex} aria-label={`查看第 ${index + 1} 条：${tip.title}`} onClick={() => setHelpTipIndex(index)} />)}</div></div>
          </div>}
          {activePanel === 'preferences' && <div className="preferences-layout">
            <button type="button" className="preferences-mobile-selector" aria-expanded={mobilePreferenceNavOpen} aria-controls="preferences-nav-list" onClick={() => setMobilePreferenceNavOpen((value) => !value)}>
              <span><small>{t('偏好设置分类')}</small><strong>{preferenceSectionTitle}</strong></span><Icon className={mobilePreferenceNavOpen ? 'open' : undefined} name="chevron-down" />
            </button>
            <nav id="preferences-nav-list" className={`preferences-nav ${mobilePreferenceNavOpen ? 'mobile-open' : ''}`} role="tablist" aria-label={t('偏好设置分类')}>
              <button type="button" className={preferenceSection === 'global' ? 'active' : ''} role="tab" aria-selected={preferenceSection === 'global'} onClick={() => selectPreferenceSection('global')}><Icon name="settings" /><span><strong>{t('全局')}</strong><small>{t('保存、启动与排序')}</small></span></button>
              <button type="button" className={preferenceSection === 'editor' ? 'active' : ''} role="tab" aria-selected={preferenceSection === 'editor'} onClick={() => selectPreferenceSection('editor')}><Icon name="svg-editor" /><span><strong>{t('编辑器')}</strong><small>{t('Markdown 与编辑体验')}</small></span></button>
              <button type="button" className={preferenceSection === 'preview' ? 'active' : ''} role="tab" aria-selected={preferenceSection === 'preview'} onClick={() => selectPreferenceSection('preview')}><Icon name="map" /><span><strong>{t('预览')}</strong><small>{t('思维导图与图表预览')}</small></span></button>
              <button type="button" className={preferenceSection === 'appearance' ? 'active' : ''} role="tab" aria-selected={preferenceSection === 'appearance'} onClick={() => selectPreferenceSection('appearance')}><Icon name="sun" /><span><strong>{t('外观')}</strong><small>{t('主题与界面颜色')}</small></span></button>
              <button type="button" className={preferenceSection === 'spelling' ? 'active' : ''} role="tab" aria-selected={preferenceSection === 'spelling'} onClick={() => selectPreferenceSection('spelling')}><Icon name="globe" /><span><strong>{t('拼写')}</strong><small>{t('语言与用户词典')}</small></span></button>
              <button type="button" className={preferenceSection === 'shortcuts' ? 'active' : ''} role="tab" aria-selected={preferenceSection === 'shortcuts'} onClick={() => selectPreferenceSection('shortcuts')}><Icon name="settings" /><span><strong>{t('快捷键')}</strong><small>{t('自定义操作组合')}</small></span></button>
            </nav>
            <div className="preferences-content">
              <div className="preferences-page-toolbar"><div><strong>{preferenceSectionTitle}</strong><small>{t('当前页设置会立即生效')}</small></div><button className="reset-settings-button" type="button" onClick={() => resetPreferenceSection(preferenceSection)}><Icon name="refresh" />{t('恢复默认设置')}</button></div>
              {preferenceSection === 'editor' && <div key="editor" className="settings-body preferences-section-body">
                <div className="preferences-section-heading"><strong>{t('编辑体验')}</strong><small>{t('控制源码、视觉模式和输入辅助。')}</small></div>
                <section className="editor-mode-setting" aria-labelledby="editor-mode-setting-title">
                  <div className="editor-mode-setting-copy">
                    <div className="editor-mode-setting-title"><strong id="editor-mode-setting-title">{t('Markdown显示模式')}</strong></div>
                    <small>{t('视觉模式类似 Typora/MarkText，编辑时实时渲染 Markdown。')}</small>
                    {documentMode === 'mermaid' && <div className="editor-mode-setting-warning"><Icon name="warning" /><span>{t('Mermaid 不支持视觉模式，已自动切换回源码模式。')}</span></div>}
                  </div>
                  <div className="editor-mode-setting-tabs" role="tablist" aria-label={t('Markdown显示模式')}>
                    <button type="button" className={documentEditorMode === 'source' ? 'active' : ''} role="tab" aria-selected={documentEditorMode === 'source'} onClick={() => changeDocumentEditorMode('source')}><Icon name="svg-editor" /><span>{t('源码')}</span></button>
                    <button type="button" className={documentEditorMode === 'visual' ? 'active' : ''} role="tab" aria-selected={documentEditorMode === 'visual'} onClick={() => changeDocumentEditorMode('visual')} disabled={documentMode !== 'markdown'}><Icon name="map" /><span>{t('视觉')}</span></button>
                  </div>
                </section>
                {!compactWorkspace && <section className="editor-mode-setting" aria-labelledby="workspace-mode-setting-title">
                  <div className="editor-mode-setting-copy">
                    <div className="editor-mode-setting-title"><strong id="workspace-mode-setting-title">{t('工作区模式')}</strong></div>
                    <small>{t('纯编辑器模式隐藏思维导图，在右侧专注写作，左侧仅保留仓库与 Agent。')}</small>
                  </div>
                  <div className="editor-mode-setting-tabs" role="tablist" aria-label={t('工作区模式')}>
                    <button type="button" className={settings.workspaceMode === 'mindmap' ? 'active' : ''} role="tab" aria-selected={settings.workspaceMode === 'mindmap'} onClick={() => changeWorkspaceMode('mindmap')}><Icon name="map" /><span>{t('思维导图双栏')}</span></button>
                    <button type="button" className={settings.workspaceMode === 'editor' ? 'active' : ''} role="tab" aria-selected={settings.workspaceMode === 'editor'} onClick={() => changeWorkspaceMode('editor')}><Icon name="svg-editor" /><span>{t('纯编辑器')}</span></button>
                  </div>
                </section>}
                {(() => {
                  const activeTypographyArea = typographyAreas.find((area) => area.id === typographyArea) || typographyAreas[0]
                  const activeFont = settings[activeTypographyArea.fontKey]
                  const activeSize = settings[activeTypographyArea.sizeKey]
                  const activeWeight = settings[activeTypographyArea.weightKey]
                  return <>
                    <div className="preferences-section-heading"><strong>{t('区域字体设置')}</strong><small>{t('分别调整源码编辑、视觉模式、仓库目录树和 Agent 面板的字体、字号与字重。')}</small></div>
                    <div className="typography-area-tabs" role="tablist" aria-label={t('选择字体调整区域')}>
                      {typographyAreas.map((area) => (
                        <button
                          key={area.id}
                          type="button"
                          id={`typography-tab-${area.id}`}
                          className={area.id === activeTypographyArea.id ? 'active' : ''}
                          role="tab"
                          aria-selected={area.id === activeTypographyArea.id}
                          aria-controls={`typography-panel-${area.id}`}
                          onClick={() => setTypographyArea(area.id)}
                        >
                          <Icon name={area.icon} />
                          <span>{t(area.label)}</span>
                          <small>{settings[area.sizeKey]}px</small>
                        </button>
                      ))}
                    </div>
                    <div className="typography-area-card" id={`typography-panel-${activeTypographyArea.id}`} role="tabpanel" aria-labelledby={`typography-tab-${activeTypographyArea.id}`}>
                      <div className="font-samples">
                        <small>{t(activeTypographyArea.sampleLabel)} · {t(activeTypographyArea.description)}</small>
                        <span style={{ fontFamily: previewFonts[activeFont].family, fontSize: `${activeSize}px`, fontWeight: activeWeight }}>{t(activeTypographyArea.sampleText)}</span>
                      </div>
                      <div className="field"><span>{t('字体')}</span><GlassSelect ariaLabel={t('字体')} value={activeFont} options={Object.entries(previewFonts).map(([value, font]) => ({ value, label: font.label }))} onChange={(value) => updateSettings(activeTypographyArea.fontKey, value as PreviewFont)} /></div>
                      <label className="field"><span>{t('字号')} <b>{activeSize}px</b></span><input type="range" min="11" max="24" value={activeSize} onChange={(event) => updateSettings(activeTypographyArea.sizeKey, Number(event.target.value))} /></label>
                      <label className="field"><span>{t('字重')} <b>{activeWeight}</b></span><input type="range" min="300" max="700" step="50" value={activeWeight} onChange={(event) => updateSettings(activeTypographyArea.weightKey, Number(event.target.value))} /></label>
                    </div>
                  </>
                })()}
                <div className="settings-note"><Icon name="warning" /><span>{t('语法检查包括标题层级、代码块闭合与缩进一致性，问题会直接标记在编辑器中。')}</span></div>
              </div>}
              {preferenceSection === 'preview' && <div key="preview" className="settings-body preferences-section-body">
                {documentMode === 'mermaid' ? <>
                  <div className="settings-note"><Icon name="check" /><span>{t('这些设置只影响当前 Mermaid 预览，不会改变源代码。')}</span></div>
                  <div className="preferences-section-heading"><strong>{t('Mermaid 图表显示')}</strong><small>{t('调整独立 Mermaid 图表的文字和画布。')}</small></div>
                  <label className="switch-field"><span><strong>{t('增强 Mermaid 主题')}</strong><small>{t('按当前 Markdown 主题使用专属图表配色；关闭后恢复 Mermaid 原生主题。')}</small></span><input type="checkbox" checked={settings.mermaidEnhancedTheme} onChange={(event) => updateSettings('mermaidEnhancedTheme', event.target.checked)} /></label>
                  <label className="switch-field"><span><strong>{t('纵向 Timeline 美化')}</strong><small>{t('将 Timeline 渲染为适合长文本和移动端的纵向节点卡片；关闭后使用原生布局。')}</small></span><input type="checkbox" checked={settings.mermaidVerticalTimeline} onChange={(event) => updateSettings('mermaidVerticalTimeline', event.target.checked)} /></label>
                  <label className={`field ${settings.mermaidVerticalTimeline ? '' : 'code-controlled'}`}><span>{t('Timeline 横向宽度')} <b>{settings.mermaidTimelineWidth}px</b></span><input type="range" min={MERMAID_TIMELINE_WIDTH_MIN} max={MERMAID_TIMELINE_WIDTH_MAX} step={MERMAID_TIMELINE_WIDTH_STEP} value={settings.mermaidTimelineWidth} disabled={!settings.mermaidVerticalTimeline} onChange={(event) => updateSettings('mermaidTimelineWidth', normalizeMermaidTimelineWidth(Number(event.target.value)))} /><small>{t('调整纵向 Timeline 的卡片画布宽度，默认 480px；预览会自动缩放以适应可用空间。')}</small></label>
                  <div className="font-samples"><small>{t('Mermaid 预览字体')}</small><span style={{ fontFamily: previewFonts[settings.previewFont].family, fontSize: `${settings.previewFontSize}px`, fontWeight: settings.previewWeight }}>Mermaid Preview 0123</span></div>
                  <div className="field"><span>{t('字体')}</span><GlassSelect ariaLabel={t('字体')} value={settings.previewFont} options={Object.entries(previewFonts).map(([value, font]) => ({ value, label: font.label }))} onChange={(value) => updateSettings('previewFont', value as PreviewFont)} /></div>
                  <label className="field"><span>{t('字号')} <b>{settings.previewFontSize}px</b></span><input type="range" min="12" max="28" value={settings.previewFontSize} onChange={(event) => updateSettings('previewFontSize', Number(event.target.value))} /></label>
                   <label className="field"><span>{t('字重')} <b>{settings.previewWeight}</b></span><input type="range" min="300" max="700" step="50" value={settings.previewWeight} onChange={(event) => updateSettings('previewWeight', Number(event.target.value))} /></label>
                   <div className="preferences-section-heading"><strong>{t('画布与背景')}</strong><small>{t('控制预览画布的底色和辅助网格。')}</small></div>
                   <label className="switch-field"><span><strong>{t('单独设置画布背景')}</strong><small>{t('关闭时跟随主题预设；打开后颜色由 WCAG 自动匹配文字明暗。')}</small></span><input type="checkbox" checked={previewBackgroundOverride} onChange={(event) => updateThemeBackgroundOverride(dark ? 'dark' : 'light', event.target.checked)} /></label>
                   <label className={`export-color-field preview-background-field ${previewBackgroundControlsDisabled ? 'code-controlled' : ''}`}><span>{t('画布背景')} <small>{previewBackgroundOverride ? t('WCAG 自动主题') : t('跟随主题预设')}</small></span><span className="export-color-control"><input type="color" value={previewBackgroundColor} disabled={previewBackgroundControlsDisabled} onChange={(event) => updatePreviewBackground(event.target.value)} /><code>{previewBackgroundColor.toUpperCase()}</code></span></label>
                   <div className={`export-color-presets preview-background-presets ${previewBackgroundControlsDisabled ? 'code-controlled' : ''}`} aria-label={t('Mermaid 预览背景颜色预设')}>{exportBackgroundPresets.map(([color, label, preset]) => <button type="button" key={`${preset || 'custom'}:${color}`} className={previewBackgroundColor === color ? 'active' : ''} title={t(label)} aria-label={`${t('Mermaid 预览背景色：')}${t(label)}`} disabled={previewBackgroundControlsDisabled} onClick={() => updatePreviewBackground(color)}><span style={{ background: color }} /></button>)}</div>
                   <label className="switch-field"><span><strong>{t('点阵背景')}</strong><small>{t('辅助观察 Mermaid 画布范围')}</small></span><input type="checkbox" checked={settings.showGrid} onChange={(event) => updateSettings('showGrid', event.target.checked)} /></label>
                </> : <>
                  {documentRenderConfig.optionKeys.length > 0 && <div className="settings-note code-options-note"><Icon name="check" /><span>{locale === 'en-US' ? `${t('Frontmatter 正在控制：')}${documentRenderConfig.optionKeys.join(', ')}${t('。修改下方对应选项会直接更新编辑器中的 Frontmatter。')}` : `Frontmatter 正在控制：${documentRenderConfig.optionKeys.join('、')}。修改下方对应选项会直接更新编辑器中的 Frontmatter。`}</span></div>}
                  <div className="preferences-section-heading"><strong>{t('思维导图显示')}</strong><small>{t('调整节点文字、层级颜色和布局表现。')}</small></div>
                  <div className={`field ${documentRenderConfig.theme !== undefined ? 'frontmatter-linked' : ''}`}><span>{t('节点样式')}{documentRenderConfig.theme !== undefined && <b>{t('文档配置')}</b>}</span><GlassSelect ariaLabel={t('节点样式')} value={effectiveMarkmapNodeStyle} options={[{ value: 'cards', label: t('卡片（Cards）') }, { value: 'classic', label: t('经典（Classic）') }, { value: 'minimal', label: t('极简（Minimal）') }]} onChange={(value) => { const next = value === 'classic' || value === 'minimal' ? value : 'cards'; if (documentRenderConfig.theme !== undefined) updateFrontmatterOption('theme', next); else updateSettings('markmapNodeStyle', next) }} /><small>{t('独立于 12 套社区配色主题的节点形态；Frontmatter 中的 theme 会覆盖此设置。')}</small></div>
                  <div className={`field ${documentRenderConfig.layout !== undefined ? 'frontmatter-linked' : ''}`}><span>{t('布局模式')}{documentRenderConfig.layout !== undefined && <b>{t('文档配置')}</b>}</span><GlassSelect ariaLabel={t('布局模式')} value={effectiveMarkmapLayout} options={[{ value: 'tree', label: t('单侧树形') }, { value: 'two-sided', label: t('双侧导图') }, { value: 'org-chart', label: t('组织结构图（自上而下）') }]} onChange={(value) => { const next = value === 'two-sided' || value === 'org-chart' ? value : 'tree'; if (documentRenderConfig.layout !== undefined) updateFrontmatterOption('layout', next); else updateSettings('markmapLayout', next) }} /><small>{t('选择单侧向右展开、双侧平衡布局或自上而下组织结构图；Frontmatter 中的 layout 会覆盖此设置。')}</small></div>
                  {documentRenderConfig.colorScheme !== undefined && <div className="field frontmatter-linked"><span>{t('文档明暗模式')}<b>{t('文档配置')}</b></span><GlassSelect ariaLabel={t('文档明暗模式')} value={documentRenderConfig.colorScheme} options={[{ value: 'auto', label: t('自动（跟随界面）') }, { value: 'light', label: t('浅色（仅本文档）') }, { value: 'dark', label: t('深色（仅本文档）') }]} onChange={(value) => updateFrontmatterOption('colorScheme', value === 'light' || value === 'dark' ? value : 'auto')} /><small>{t('仅覆盖当前文档的预览明暗，不影响全局界面；修改会直接写回 Frontmatter。')}</small></div>}
                  {documentRenderConfig.foldLevel !== undefined && <label className="field frontmatter-linked"><span>{t('默认折叠层级')} <b>{documentRenderConfig.foldLevel < 0 ? t('全部展开') : documentRenderConfig.foldLevel === 0 ? `0 · ${t('仅根节点')}` : documentRenderConfig.foldLevel} · {t('文档配置')}</b></span><input type="range" min="-1" max="5" step="1" value={Math.min(5, Math.max(-1, documentRenderConfig.foldLevel))} onChange={(event) => updateFrontmatterOption('foldLevel', Number(event.target.value))} /><small>{t('0 表示仅显示根节点，-1 表示全部展开；修改会直接写回 Frontmatter。')}</small></label>}
                  <div className="font-samples"><small>{t('字体预览')}{(codeFont.controlsFamily || codeFont.controlsSize || codeFont.controlsWeight) && ` · ${t('文档配置')}`}</small><span style={fontPreviewStyle}>{t('思维导图')} Mind Map 0123</span></div>
                  <div className={`field ${codeFont.controlsFamily ? 'frontmatter-linked' : ''}`}><span>{t('字体')}{codeFont.controlsFamily && <b>{t('文档配置')}</b>}</span><GlassSelect ariaLabel={t('字体')} value={effectivePreviewFontKey} options={Object.entries(previewFonts).map(([value, font]) => ({ value, label: font.label }))} onChange={(value) => { const next = value as PreviewFont; if (codeFont.controlsFamily) updateFrontmatterOption('fontFamily', previewFonts[next].family); else updateSettings('previewFont', next) }} /></div>
                  <label className={`field ${codeFont.controlsSize ? 'frontmatter-linked' : ''}`}><span>{t('节点字号')} <b>{codeFont.controlsSize ? `${effectiveFontSizeCss} · ${t('文档配置')}` : `${settings.previewFontSize}px`}</b></span><input type="range" min="12" max="28" value={effectivePreviewFontSizeNum} onChange={(event) => { const next = Number(event.target.value); if (codeFont.controlsSize) updateFrontmatterOption('fontSize', next); else updateSettings('previewFontSize', next) }} /><small>{t('适应画布后，文字显示大小基本不变；字号主要影响节点排版和换行，通常无需调整。')}</small></label>
                  <label className={`field ${codeFont.controlsWeight ? 'frontmatter-linked' : ''}`}><span>{t('字重')} <b>{codeFont.controlsWeight ? `${effectiveFontWeightCss} · ${t('文档配置')}` : settings.previewWeight}</b></span><input type="range" min="300" max="700" step="50" value={effectivePreviewFontWeightNum} onChange={(event) => { const next = Number(event.target.value); if (codeFont.controlsWeight) updateFrontmatterOption('fontWeight', next); else updateSettings('previewWeight', next) }} /></label>
                   <label className={`field ${documentRenderConfig.colorFreezeLevel !== undefined ? 'frontmatter-linked' : ''}`}><span>{t('颜色层级')} <b>{documentRenderConfig.colorFreezeLevel !== undefined ? `${effectiveColorFreezeLevel} · ${t('文档配置')}` : effectiveColorFreezeLevel}</b></span><input type="range" min="0" max="6" step="1" value={effectiveColorFreezeLevel} onChange={(event) => { const next = Number(event.target.value); if (documentRenderConfig.colorFreezeLevel !== undefined) updateFrontmatterOption('colorFreezeLevel', next); else updateSettings('colorFreezeLevel', next) }} /><small>{t('从指定层级开始继承分支颜色，0 表示不锁定')}</small></label>
                   <div className="preferences-section-heading"><strong>{t('画布与交互')}</strong><small>{t('控制背景、点阵辅助和节点定位。')}</small></div>
                   <label className={`switch-field ${userPreviewBackground ? 'frontmatter-linked' : ''}`}><span><strong>{t('单独设置画布背景')}</strong><small>{userPreviewBackground ? t('由 Markdown style 控制（可直接修改）') : t('关闭时跟随主题预设；打开后颜色由 WCAG 自动匹配文字明暗。')}</small></span><input type="checkbox" checked={previewBackgroundOverride} disabled={Boolean(userPreviewBackground)} onChange={(event) => updateThemeBackgroundOverride(dark ? 'dark' : 'light', event.target.checked)} /></label>
                   <label className={`export-color-field preview-background-field ${markdownPreviewBgEditable ? 'frontmatter-linked' : effectivePreviewBgDisabled ? 'code-controlled' : ''}`}><span>{t('画布背景')} <small>{userPreviewBackground ? t('由 Markdown style 控制（可直接修改）') : previewBackgroundOverride ? t('WCAG 自动主题') : t('跟随主题预设')}</small></span><span className="export-color-control"><input type="color" value={previewBackgroundColor} disabled={effectivePreviewBgDisabled} onChange={(event) => { if (markdownPreviewBgEditable) updateFrontmatterStyleBackground(event.target.value); else updatePreviewBackground(event.target.value) }} /><code>{previewBackgroundColor.toUpperCase()}</code></span></label>
                   <div className={`export-color-presets preview-background-presets ${markdownPreviewBgEditable ? 'frontmatter-linked' : effectivePreviewBgDisabled ? 'code-controlled' : ''}`} aria-label={t('预览背景颜色预设')}>{exportBackgroundPresets.map(([color, label, preset]) => <button type="button" key={`${preset || 'custom'}:${color}`} className={previewBackgroundColor === color ? 'active' : ''} title={t(label)} aria-label={`${t('预览背景色：')}${t(label)}`} disabled={effectivePreviewBgDisabled} onClick={() => { if (markdownPreviewBgEditable) updateFrontmatterStyleBackground(color); else updatePreviewBackground(color) }}><span style={{ background: color }} /></button>)}</div>
                  <label className={`switch-field ${documentRenderConfig.showGrid !== undefined ? 'frontmatter-linked' : ''}`}><span><strong>{t('点阵背景')}</strong><small>{documentRenderConfig.showGrid !== undefined ? t('由 Frontmatter 控制（修改将同步写回）') : t('辅助观察画布移动与缩放')}</small></span><input type="checkbox" checked={effectiveShowGrid} onChange={(event) => { if (documentRenderConfig.showGrid !== undefined) updateFrontmatterOption('showGrid', event.target.checked); else updateSettings('showGrid', event.target.checked) }} /></label>
                  <label className="switch-field"><span><strong>{t('点击预览节点定位')}</strong><small>{t('点击右侧思维导图节点时，编辑器自动跳转到对应的 Markdown 内容。')}</small></span><input type="checkbox" checked={settings.previewNodeNavigation} onChange={(event) => updateSettings('previewNodeNavigation', event.target.checked)} /></label>
                  <div className="preferences-section-heading"><strong>{t('扩展预览')}</strong><small>{t('控制 Markdown 中 Mermaid 代码块的预览方式。')}</small></div>
                  <label className="switch-field experimental-setting"><span><strong>{t('Mermaid 代码块预览')} <b>{t('实验性')}</b></strong><small>{t('将 Mermaid 代码块显示为节点内的 SVG 图片，双击可全屏查看。导出思维导图时会包含图片。')}</small></span><input type="checkbox" checked={settings.previewMermaid} onChange={(event) => updateSettings('previewMermaid', event.target.checked)} /></label>
                  <label className="switch-field"><span><strong>{t('增强 Mermaid 主题')}</strong><small>{t('按当前 Markdown 主题使用专属图表配色；关闭后恢复 Mermaid 原生主题。')}</small></span><input type="checkbox" checked={settings.mermaidEnhancedTheme} onChange={(event) => updateSettings('mermaidEnhancedTheme', event.target.checked)} /></label>
                  <label className="switch-field"><span><strong>{t('纵向 Timeline 美化')}</strong><small>{t('将 Timeline 渲染为适合长文本和移动端的纵向节点卡片；关闭后使用原生布局。')}</small></span><input type="checkbox" checked={settings.mermaidVerticalTimeline} onChange={(event) => updateSettings('mermaidVerticalTimeline', event.target.checked)} /></label>
                  <label className={`field ${settings.mermaidVerticalTimeline ? '' : 'code-controlled'}`}><span>{t('Timeline 横向宽度')} <b>{settings.mermaidTimelineWidth}px</b></span><input type="range" min={MERMAID_TIMELINE_WIDTH_MIN} max={MERMAID_TIMELINE_WIDTH_MAX} step={MERMAID_TIMELINE_WIDTH_STEP} value={settings.mermaidTimelineWidth} disabled={!settings.mermaidVerticalTimeline} onChange={(event) => updateSettings('mermaidTimelineWidth', normalizeMermaidTimelineWidth(Number(event.target.value)))} /><small>{t('调整纵向 Timeline 的卡片画布宽度，默认 480px；预览会自动缩放以适应可用空间。')}</small></label>
                </>}
              </div>}
              {preferenceSection === 'appearance' && <div key="appearance" className="settings-body preferences-section-body">
                <div className="settings-note"><Icon name="sun" /><span>{t('Markdown 主题会同时影响应用界面、编辑器背景和预览画布；导出页面的背景单独设置。')}</span></div>
                <div className="preferences-section-heading"><strong>{t('主题模式')}</strong><small>{t('浅色、深色和跟随系统只决定当前使用哪一套主题，不会再根据背景颜色自动切换。')}</small></div>
                <div className="field"><span>{t('当前模式')}</span><GlassSelect ariaLabel={t('当前模式')} value={settings.themeMode} options={[{ value: 'system', label: t('跟随系统') }, { value: 'light', label: t('浅色') }, { value: 'dark', label: t('深色') }]} onChange={(value) => updateThemeMode(value as ThemeMode)} /></div>
                <div className="theme-active-note"><span className={`theme-swatch ${dark ? 'dark' : 'light'}`} /><span>{t('当前应用主题')}：{dark ? darkThemePresets[settings.darkThemePreset].label : lightThemePresets[settings.lightThemePreset].label}</span></div>
                <div className="preferences-section-heading"><strong>{t('浅色主题')}</strong><small>{t('选择浅色模式使用的 Markdown 主题，并单独调整预览画布底色。')}</small></div>
                <div className="field"><span>{t('浅色默认主题')}</span><GlassSelect ariaLabel={t('浅色默认主题')} value={settings.lightThemePreset} options={Object.entries(lightThemePresets).map(([value, preset]) => ({ value, label: preset.label }))} onChange={(value) => updateThemePreset('light', value as LightThemePreset)} /></div>
                <label className="switch-field"><span><strong>{t('单独设置浅色预览背景')}</strong><small>{t('关闭时使用浅色 Markdown 主题的默认背景。')}</small></span><input type="checkbox" checked={settings.lightThemeBackgroundOverride} onChange={(event) => updateThemeBackgroundOverride('light', event.target.checked)} /></label>
                <label className={`export-color-field theme-color-field ${settings.lightThemeBackgroundOverride ? '' : 'code-controlled'}`}><span>{t('浅色预览背景')} {!settings.lightThemeBackgroundOverride && <small>{t('跟随主题预设')}</small>}</span><span className="export-color-control"><input type="color" value={settings.lightThemeBackground} disabled={!settings.lightThemeBackgroundOverride} onChange={(event) => updateThemeBackground('light', event.target.value)} /><code>{settings.lightThemeBackground.toUpperCase()}</code></span></label>
                <div className="preferences-section-heading"><strong>{t('深色主题')}</strong><small>{t('选择深色模式使用的 Markdown 主题，并单独调整预览画布底色。')}</small></div>
                <div className="field"><span>{t('深色默认主题')}</span><GlassSelect ariaLabel={t('深色默认主题')} value={settings.darkThemePreset} options={Object.entries(darkThemePresets).map(([value, preset]) => ({ value, label: preset.label }))} onChange={(value) => updateThemePreset('dark', value as DarkThemePreset)} /></div>
                <label className="switch-field"><span><strong>{t('单独设置深色预览背景')}</strong><small>{t('关闭时使用深色 Markdown 主题的默认背景。')}</small></span><input type="checkbox" checked={settings.darkThemeBackgroundOverride} onChange={(event) => updateThemeBackgroundOverride('dark', event.target.checked)} /></label>
                <label className={`export-color-field theme-color-field ${settings.darkThemeBackgroundOverride ? '' : 'code-controlled'}`}><span>{t('深色预览背景')} {!settings.darkThemeBackgroundOverride && <small>{t('跟随主题预设')}</small>}</span><span className="export-color-control"><input type="color" value={settings.darkThemeBackground} disabled={!settings.darkThemeBackgroundOverride} onChange={(event) => updateThemeBackground('dark', event.target.value)} /><code>{settings.darkThemeBackground.toUpperCase()}</code></span></label>
                <div className="preferences-section-heading"><strong>{t('编辑器主题')}</strong><small>{t('源码编辑器的 Markdown 语法高亮会跟随当前社区主题。')}</small></div>
                <label className="switch-field"><span><strong>{t('单独设置语法高亮')}</strong><small>{t('关闭时由当前 Markdown 主题自动决定；打开后可以固定源码高亮预设。')}</small></span><input type="checkbox" checked={settings.editorHighlightTheme !== 'follow'} onChange={(event) => updateSettings('editorHighlightTheme', event.target.checked ? activeThemePreset : 'follow')} /></label>
                <div className={`field ${settings.editorHighlightTheme === 'follow' ? 'code-controlled' : ''}`}><span>{t('高亮预设')}</span><GlassSelect ariaLabel={t('高亮预设')} value={settings.editorHighlightTheme} disabled={settings.editorHighlightTheme === 'follow'} options={[{ value: 'follow', label: t('跟随 Markdown 主题') }, ...Object.entries({ ...lightThemePresets, ...darkThemePresets }).map(([value, preset]) => ({ value, label: preset.label }))]} onChange={(value) => updateSettings('editorHighlightTheme', value as EditorHighlightTheme)} /><small>{t('手动选择源码高亮颜色；默认跟随当前 Markdown 主题。')}</small></div>
              </div>}
              {preferenceSection === 'spelling' && <div key="spelling" className="settings-body preferences-section-body">
                <div className="settings-note"><Icon name="globe" /><span>{t('拼写提示由浏览器或桌面系统提供；语言会同步到源码和视觉编辑器。')}</span></div>
                <div className="preferences-section-heading"><strong>{t('拼写检查')}</strong><small>{t('开启后，源码和视觉模式都会显示系统拼写提示。')}</small></div>
                <label className="switch-field"><span><strong>{t('启用拼写检查')}</strong><small>{t('关闭后不会显示浏览器原生拼写标记。')}</small></span><input type="checkbox" checked={settings.editorSpellCheck} onChange={(event) => updateSettings('editorSpellCheck', event.target.checked)} /></label>
                <div className="field"><span>{t('检查语言')}</span><GlassSelect ariaLabel={t('检查语言')} value={settings.spellCheckLanguage} options={[{ value: 'auto', label: t('跟随系统') }, { value: 'zh-CN', label: '简体中文' }, { value: 'en-US', label: 'English (US)' }, { value: 'ja-JP', label: '日本語' }]} onChange={(value) => updateSettings('spellCheckLanguage', value as SpellCheckLanguage)} /></div>
                <div className="preferences-section-heading"><strong>{t('用户词典')}</strong><small>{t('添加人名、术语或项目专有词；词条会保存在本机设置中。')}</small></div>
                <div className="dictionary-input-row"><input value={dictionaryDraft} onChange={(event) => setDictionaryDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addDictionaryWord(dictionaryDraft); setDictionaryDraft('') } }} placeholder={t('输入词条后添加')} /><button type="button" className="button" onClick={() => { addDictionaryWord(dictionaryDraft); setDictionaryDraft('') }} disabled={!dictionaryDraft.trim()}>{t('添加')}</button></div>
                <div className="dictionary-transfer-row">
                  <button type="button" onClick={() => dictionaryImportRef.current?.click()}><Icon name="folder" />{t('导入用户词典')}</button>
                  <button type="button" onClick={exportUserDictionary}><Icon name="download" />{t('导出用户词典')}</button>
                  <input ref={dictionaryImportRef} className="visually-hidden" type="file" accept=".json,application/json" aria-label={t('选择用户词典 JSON 文件')} onChange={(event) => { const file = event.target.files?.[0]; if (file) void importUserDictionary(file); event.target.value = '' }} />
                </div>
                {dictionaryNotice && <div className="dictionary-transfer-note" role="status" aria-live="polite"><Icon name="check" />{dictionaryNotice}</div>}
                {settings.userDictionary.length ? <div className="dictionary-chips" aria-label={t('用户词典')}>{settings.userDictionary.map((word) => <button type="button" key={word} onClick={() => removeDictionaryWord(word)} title={t('移除词条')}>{word}<Icon name="x" /></button>)}</div> : <div className="settings-note"><Icon name="check" /><span>{t('还没有自定义词条。')}</span></div>}
              </div>}
              {preferenceSection === 'shortcuts' && <div key="shortcuts" className="settings-body preferences-section-body shortcuts-preferences-body">
                <div className="settings-note"><Icon name="settings" /><span>{t('快捷键设置说明')}</span></div>
                <div className="preferences-section-heading"><strong>{t('快捷键')}</strong><small>{t('自定义键盘快捷键。')}</small></div>
                {shortcutNotice && <div className="shortcut-notice" role="status" aria-live="polite"><Icon name="warning" />{shortcutNotice}</div>}
                <div className="shortcut-table" role="table" aria-label={t('快捷键')}>
                  <div className="shortcut-table-row shortcut-table-head" role="row"><span role="columnheader">{t('描述')}</span><span role="columnheader">{t('组合键')}</span><span role="columnheader">{t('选项')}</span></div>
                  {shortcutDefinitions.map((definition) => {
                    const binding = shortcutBinding(definition.id)
                    const conflictNames = shortcutDefinitions.filter((item) => item.id !== definition.id && Boolean(binding) && shortcutBinding(item.id) === binding).map((item) => t(item.label)).join('、')
                    const hasConflict = shortcutConflicts.has(definition.id) || shortcutConflictId === definition.id
                    const conflictText = conflictNames || (shortcutConflictId === definition.id ? t('快捷键冲突') : '')
                    const hasOverride = hasShortcutOverride(definition.id)
                    const isDisabled = hasOverride && !settings.shortcuts[definition.id]
                    return <div className={`shortcut-table-row${hasConflict ? ' has-conflict' : ''}${shortcutEditing === definition.id ? ' is-editing' : ''}`} key={definition.id} role="row">
                      <span className="shortcut-description" role="cell">{t(definition.label)}</span>
                      <span className="shortcut-binding-cell" role="cell">
                        {shortcutEditing === definition.id ? <button type="button" className="shortcut-capture-button" onClick={() => { setShortcutEditing(null); setShortcutNotice(''); setShortcutConflictId(null) }}>{t('按下新的组合键…')}</button> : <kbd>{shortcutLabel(definition.id)}</kbd>}
                        {hasConflict && <span className="shortcut-conflict-mark" title={`${t('快捷键冲突')}${conflictText ? `：${conflictText}` : ''}`} aria-label={`${t('快捷键冲突')}${conflictText ? `：${conflictText}` : ''}`}>!</span>}
                      </span>
                      <span className="shortcut-actions" role="cell">
                        <button type="button" aria-label={`${t('编辑快捷键')}：${t(definition.label)}`} title={t('编辑快捷键')} onClick={() => { setShortcutEditing(definition.id); setShortcutNotice(''); setShortcutConflictId(null) }}><Icon name="edit" /></button>
                        <button type="button" aria-label={`${t('恢复默认')}：${t(definition.label)}`} title={t('恢复默认')} disabled={!hasOverride} onClick={() => { setSettings((current) => { const shortcuts = { ...current.shortcuts }; delete shortcuts[definition.id]; return { ...current, shortcuts } }); if (shortcutEditing === definition.id) setShortcutEditing(null); setShortcutNotice(''); setShortcutConflictId(null) }}><Icon name="refresh" /></button>
                        <button type="button" aria-label={`${t('禁用快捷键')}：${t(definition.label)}`} title={t('禁用快捷键')} disabled={isDisabled} onClick={() => { setSettings((current) => ({ ...current, shortcuts: { ...current.shortcuts, [definition.id]: null } })); if (shortcutEditing === definition.id) setShortcutEditing(null); setShortcutNotice(''); setShortcutConflictId(null) }}><Icon name="trash" /></button>
                      </span>
                    </div>
                  })}
                </div>
                <small className="shortcut-help-text">{t('编辑时按 Esc 取消；同一组合键不能分配给多个操作。')}</small>
              </div>}
              {preferenceSection === 'global' && <div key="global" className="settings-body preferences-section-body">
                <div className="settings-note"><Icon name="settings" /><span>{t('全局设置会影响后续打开的文档和仓库视图；已经打开的内容会立即使用新的排序和保存策略。')}</span></div>
                <div className="preferences-section-heading"><strong>{t('保存策略')}</strong><small>{t('控制编辑内容写入本地文件的时机。')}</small></div>
                <label className="switch-field"><span><strong>{t('自动保存')}</strong><small>{desktopApi() ? t('本地仓库和桌面打开的 Markdown 会自动写回文件。') : t('浏览器会保留当前标签页内容；下载副本仍需手动执行。')}</small></span><input type="checkbox" checked={settings.autoSave} onChange={(event) => updateSettings('autoSave', event.target.checked)} /></label>
                <label className="field"><span>{t('自动保存延迟')}<b>{settings.autoSaveDelay} ms</b></span><input type="range" min={AUTO_SAVE_DELAY_MIN} max={AUTO_SAVE_DELAY_MAX} step={AUTO_SAVE_DELAY_STEP} value={settings.autoSaveDelay} disabled={!settings.autoSave} onChange={(event) => updateSettings('autoSaveDelay', normalizeAutoSaveDelay(Number(event.target.value)))} /><small>{t('自动保存延迟说明')}</small></label>
                <div className="preferences-section-heading"><strong>{t('标题栏')}</strong><small>{t('控制顶部标题栏中的应用图标和软件名称显示。')}</small></div>
                <div className="field"><span>{t('标题栏显示')}</span><GlassSelect ariaLabel={t('标题栏显示')} value={settings.titleBarBrand} options={[{ value: 'both', label: t('图标和名称') }, { value: 'icon', label: t('仅图标') }, { value: 'name', label: t('仅名称') }, { value: 'none', label: t('都隐藏') }]} onChange={(value) => updateSettings('titleBarBrand', value as TitleBarBrand)} /></div>
                {desktopApi() && <label className="switch-field"><span><strong>{t('标题栏使用系统材质')}</strong><small>{t('使用 Windows Mica 或 macOS 透明模糊标题栏；关闭后使用普通窗口背景。')}</small></span><input type="checkbox" checked={settings.titleBarMaterial} onChange={(event) => updateSettings('titleBarMaterial', event.target.checked)} /></label>}
                <div className="preferences-section-heading"><strong>{t('启动')}</strong><small>{t('桌面版下次启动时使用；浏览器不会恢复文件系统工作区。')}</small></div>
                <div className="field"><span>{t('启动行为')}</span><GlassSelect ariaLabel={t('启动行为')} value={settings.startupBehavior} options={[{ value: 'restore', label: t('恢复上次工作区') }, { value: 'blank', label: t('新建空白页') }]} onChange={(value) => updateSettings('startupBehavior', value as StartupBehavior)} /></div>
                <div className="preferences-section-heading"><strong>{t('仓库文件排序')}</strong><small>{t('时间排序优先使用本地文件或缓存文件的更新时间；远程未下载文件会回退到名称。')}</small></div>
                <div className="field"><span>{t('排序依据')}</span><GlassSelect ariaLabel={t('排序依据')} value={settings.repositorySort} options={[{ value: 'name', label: t('名称') }, { value: 'time', label: t('更新时间') }]} onChange={(value) => updateSettings('repositorySort', value as RepositorySort)} /></div>
                <div className="field"><span>{t('排序方向')}</span><GlassSelect ariaLabel={t('排序方向')} value={settings.repositorySortDirection} options={[{ value: 'asc', label: settings.repositorySort === 'time' ? t('从早到晚') : t('A 到 Z') }, { value: 'desc', label: settings.repositorySort === 'time' ? t('从晚到早') : t('Z 到 A') }]} onChange={(value) => updateSettings('repositorySortDirection', value as RepositorySortDirection)} /></div>
              </div>}
            </div>
          </div>}
          {activePanel === 'export' && <div className="settings-body export-panel-body">
            <div className={`export-tabs${documentMode === 'markdown' ? ' three-tabs' : ''}`} role="tablist" aria-label={t('导出方式')}>
              {documentMode === 'markdown' && <button role="tab" aria-selected={exportTab === 'document'} className={exportTab === 'document' ? 'active' : ''} onClick={() => { setExportError(''); cancelRepositorySave(); setExportTab('document') }}><Icon name="file-plus" /><span>{t('导出文件')}</span></button>}
              <button role="tab" aria-selected={exportTab === 'image'} className={exportTab === 'image' ? 'active' : ''} onClick={() => { setExportError(''); cancelRepositorySave(); if (documentMode === 'markdown' && exportFormat === 'md') setExportFormat('png'); setExportTab('image') }}><Icon name="map" /><span>{t('导出图片')}</span></button>
              <button role="tab" aria-selected={exportTab === 'repository'} className={exportTab === 'repository' ? 'active' : ''} onClick={() => { setExportError(''); cancelRepositorySave(); setExportTab('repository') }}><Icon name="github" /><span>{t('另存到仓库')}</span></button>
            </div>
            {exportTab === 'document' && documentMode === 'markdown' ? <>
              <div className="format-grid document-format-grid">
                <button type="button" className={documentExportFormat === 'pdf' ? 'active' : ''} onClick={() => { setExportError(''); setDocumentExportFormat('pdf') }}><strong>PDF</strong><small>{t('A4 排版文档')}</small></button>
                <button type="button" className={documentExportFormat === 'html' ? 'active' : ''} onClick={() => { setExportError(''); setDocumentExportFormat('html') }}><strong>HTML</strong><small>{t('独立主题网页')}</small></button>
                <button type="button" className={documentExportFormat === 'md' ? 'active' : ''} onClick={() => { setExportError(''); setDocumentExportFormat('md') }}><strong>MD</strong><small>{t('Markdown 源文件')}</small></button>
              </div>
              <div className="export-appearance-options">
                <div className="export-section-heading"><strong>{t('文档主题')}</strong><small>{documentExportFormat === 'md' ? t('Markdown 源文件不包含样式信息') : t('同步社区主题配色、KaTeX 公式、代码高亮与 Mermaid 图表')}</small></div>
                <div className={`field${documentExportFormat === 'md' ? ' code-controlled' : ''}`}>
                  <span>{t('主题预设')}</span>
                  <GlassSelect
                    ariaLabel={t('文档主题')}
                    value={documentExportTheme}
                    disabled={documentExportFormat === 'md'}
                    options={[{ value: 'follow', label: locale === 'en-US' ? `${t('跟随当前主题')} (${activeThemeLabel})` : `${t('跟随当前主题')}（${activeThemeLabel}）` }, ...allThemeOptions.map(([value, preset]) => ({ value, label: preset.label }))]}
                    onChange={(value) => setDocumentExportTheme(value as 'follow' | MarkdownThemeKey)}
                  />
                </div>
                <div className="settings-note"><Icon name="check" /><span>{documentExportFormat === 'pdf' ? t('A4 分页排版 PDF；网页端会打开打印对话框，桌面端直接保存。') : documentExportFormat === 'html' ? locale === 'en-US' ? `Single-file HTML styled with ${allThemeOptions.find(([key]) => key === effectiveDocumentTheme)?.[1].label || effectiveDocumentTheme}.` : `输出单文件 HTML，使用「${allThemeOptions.find(([key]) => key === effectiveDocumentTheme)?.[1].label || effectiveDocumentTheme}」主题配色。` : t('保留原始 Markdown 与 YAML 元数据。')}</span></div>
              </div>
              {exportError && <div className="export-error"><Icon name="warning" />{exportError}</div>}
              <button className="export-submit" disabled={exporting} onClick={() => void exportPureDocument()}><Icon name="download" busy={exporting} />{exporting ? t('正在生成…') : `${t('导出')} ${documentExportFormat.toUpperCase()}`}</button>
            </> : exportTab === 'image' ? documentMode === 'mermaid' ? <>
              <div className="settings-note"><Icon name="check" /><span>{t('独立 Mermaid 文档导出不会经过 Markmap，支持图像文件和 Mermaid 源文件。')}</span></div>
              <div className="format-grid mermaid-format-grid">{(['png', 'jpeg', 'svg', 'pdf', 'md'] as ExportFormat[]).map((format) => <button key={format} className={exportFormat === format ? 'active' : ''} onClick={() => { setExportError(''); setExportFormat(format) }}><strong>{format === 'md' ? 'MMD' : format.toUpperCase()}</strong><small>{format === 'png' ? t('无损位图') : format === 'jpeg' ? t('JPEG 图片') : format === 'svg' ? t('矢量图像') : format === 'pdf' ? t('矢量文档') : t('Mermaid 源文件')}</small></button>)}</div>
              <label className="field"><span>{t('渲染倍率')} <b>{exportScale}×</b></span><input type="range" min="1" max="4" step="1" value={exportScale} onChange={(event) => setExportScale(Number(event.target.value))} disabled={exportFormat === 'md' || exportFormat === 'pdf'} /><small>{exportFormat === 'svg' ? t('倍率设置 SVG 画布尺寸，图形内容始终清晰') : exportFormat === 'pdf' ? t('PDF 使用当前 Mermaid 图形尺寸') : exportFormat === 'md' ? t('MMD 源文件无需倍率') : locale === 'en-US' ? `Estimated output size: ${exportScale}× the current diagram` : `预计输出尺寸为当前图形的 ${exportScale} 倍`}</small></label>
              <div className="export-appearance-options">
                <div className="export-section-heading"><strong>{t('背景与文字')}</strong><small>{exportFormat === 'md' ? t('Mermaid 源文件不包含画布样式') : t('导出文件使用当前 Mermaid 预览主题')}</small></div>
                <label className="export-color-field"><span>{t('背景颜色')}</span><span className="export-color-control"><input type="color" value={exportBackgroundColor} disabled={exportFormat === 'md'} onChange={(event) => updateExportBackground(event.target.value)} /><code>{exportBackgroundColor.toUpperCase()}</code></span></label>
                <div className="export-color-presets" aria-label={t('Mermaid 导出背景颜色预设')}>{exportBackgroundPresets.map(([color, label, preset]) => <button type="button" key={`${preset || 'custom'}:${color}`} className={isExportPresetActive(color, preset) ? 'active' : ''} title={t(label)} aria-label={`${t('Mermaid 导出背景色：')}${t(label)}`} disabled={exportFormat === 'md'} onClick={() => updateExportBackground(color, preset)}><span style={{ background: color }} /></button>)}</div>
                <label className={`switch-field export-appearance-switch ${exportFormat !== 'png' ? 'code-controlled' : ''}`}><span><strong>{t('透明背景')}</strong><small>{exportFormat === 'png' ? t('PNG 保留透明通道') : t('仅 PNG 支持透明背景')}</small></span><input type="checkbox" checked={exportTransparentBackground} disabled={exportFormat !== 'png'} onChange={(event) => setExportTransparentBackground(event.target.checked)} /></label>
                <label className="switch-field export-appearance-switch"><span><strong>{t('自动适配文字主题')}</strong><small>{exportTextTheme === 'auto' ? `${t('当前自动使用')}${exportAutoDarkMode ? t('深色') : t('浅色')}${t('主题')}` : t('关闭后使用手动主题')}</small></span><input type="checkbox" checked={exportTextTheme === 'auto'} onChange={(event) => setExportTextTheme(event.target.checked ? 'auto' : (exportDarkMode ? 'dark' : 'light'))} /></label>
                <label className={`switch-field export-appearance-switch ${exportTextTheme === 'auto' ? 'code-controlled' : ''}`}><span><strong>{t('内容暗黑模式')}</strong><small>{exportTextTheme === 'auto' ? `${t('自动结果：')}${exportDarkMode ? t('开启状态') : t('关闭状态')}` : exportDarkMode ? t('使用浅色文字') : t('使用深色文字')}</small></span><input type="checkbox" checked={exportDarkMode} disabled={exportTextTheme === 'auto'} onChange={(event) => setExportTextTheme(event.target.checked ? 'dark' : 'light')} /></label>
              </div>
              {exportFormat === 'pdf' && <div className="settings-note"><Icon name="check" /><span>{t('矢量文档 PDF；网页端会打开打印对话框')}</span></div>}
              {exportNotice && <div className="settings-note" role="status" aria-live="polite"><Icon name="check" /><span>{exportNotice}</span></div>}
              {exportError && <div className="export-error"><Icon name="warning" />{exportError}</div>}
              <button className="export-submit" disabled={exporting} onClick={() => void exportDocument()}><Icon name="download" busy={exporting} />{exporting ? t('正在生成…') : `${t('导出')} ${exportFormat === 'md' ? 'MMD' : exportFormat.toUpperCase()}`}</button>
            </> : <>
              <div className="format-grid image-format-grid">{(['png', 'jpeg', 'svg', 'pdf', 'html'] as ExportFormat[]).map((format) => <button key={format} className={effectiveImageExportFormat === format ? 'active' : ''} onClick={() => { setExportError(''); setExportFormat(format) }}><strong>{format.toUpperCase()}</strong><small>{format === 'png' ? t('无损位图') : format === 'jpeg' ? t('体积更小') : format === 'svg' ? t('矢量图像') : format === 'pdf' ? t('矢量导图') : t('交互网页')}</small></button>)}</div>
              <label className="field"><span>{t('渲染倍率')} <b>{exportScale}×</b></span><input type="range" min="1" max="4" step="1" value={exportScale} onChange={(event) => setExportScale(Number(event.target.value))} disabled={effectiveImageExportFormat === 'pdf'} /><small>{effectiveImageExportFormat === 'svg' ? t('倍率设置 SVG 的画布尺寸，矢量内容始终清晰') : effectiveImageExportFormat === 'pdf' ? t('PDF 使用自定义页面尺寸，矢量内容无需倍率') : effectiveImageExportFormat === 'html' ? t('HTML 将保留可缩放矢量图') : locale === 'en-US' ? `Expected output: ${exportScale}× the current content size` : `预计输出为当前内容尺寸的 ${exportScale} 倍`}</small></label>
              <div className="export-appearance-options">
                <div className="export-section-heading"><strong>{t('背景与文字')}</strong><small>{exportFormat === 'md' ? t('Markdown 源文件不包含画布样式') : t('导出文件会使用以下画布与文字主题')}</small></div>
                <label className="export-color-field"><span>{t('背景颜色')}</span><span className="export-color-control"><input type="color" value={exportBackgroundColor} disabled={exportFormat === 'md'} onChange={(event) => updateExportBackground(event.target.value)} /><code>{exportBackgroundColor.toUpperCase()}</code></span></label>
                <div className="export-color-presets" aria-label={t('背景颜色预设')}>{exportBackgroundPresets.map(([color, label, preset]) => <button type="button" key={`${preset || 'custom'}:${color}`} className={isExportPresetActive(color, preset) ? 'active' : ''} title={t(label)} aria-label={`${t('背景色：')}${t(label)}`} disabled={exportFormat === 'md'} onClick={() => updateExportBackground(color, preset)}><span style={{ background: color }} /></button>)}</div>
                <label className={`switch-field export-appearance-switch ${exportFormat !== 'png' ? 'code-controlled' : ''}`}><span><strong>{t('透明背景')}</strong><small>{exportFormat === 'png' ? t('PNG 保留透明通道；文字主题仍按当前颜色判断') : t('仅 PNG 支持透明背景')}</small></span><input type="checkbox" checked={exportTransparentBackground} disabled={exportFormat !== 'png'} onChange={(event) => setExportTransparentBackground(event.target.checked)} /></label>
                <label className="switch-field export-appearance-switch"><span><strong>{t('自动适配文字主题')}</strong><small>{exportTextTheme === 'auto' ? `${t('当前自动使用')}${exportAutoDarkMode ? t('深色') : t('浅色')}${t('主题')}` : t('关闭后可手动指定内容是否使用暗黑模式')}</small></span><input type="checkbox" checked={exportTextTheme === 'auto'} onChange={(event) => setExportTextTheme(event.target.checked ? 'auto' : (exportDarkMode ? 'dark' : 'light'))} /></label>
                <label className={`switch-field export-appearance-switch ${exportTextTheme === 'auto' ? 'code-controlled' : ''}`}><span><strong>{t('内容暗黑模式')}</strong><small>{exportTextTheme === 'auto' ? `${t('自动结果：')}${exportDarkMode ? t('开启（浅色文字）') : t('关闭（深色文字）')}` : exportDarkMode ? t('手动：使用浅色文字和深色内容样式') : t('手动：使用深色文字和浅色内容样式')}</small></span><input type="checkbox" checked={exportDarkMode} disabled={exportTextTheme === 'auto'} onChange={(event) => setExportTextTheme(event.target.checked ? 'dark' : 'light')} /></label>
              </div>
              {exportFormat === 'pdf' && <div className="settings-note"><Icon name="check" /><span>{t('静态矢量 PDF；网页端会打开打印对话框')}</span></div>}
              {exportNotice && <div className="settings-note" role="status" aria-live="polite"><Icon name="check" /><span>{exportNotice}</span></div>}
              {exportError && <div className="export-error"><Icon name="warning" />{exportError}</div>}
              <button className="export-submit" disabled={exporting} onClick={() => void exportDocument()}><Icon name="download" busy={exporting} />{exporting ? t('正在生成…') : `${t('导出')} ${effectiveImageExportFormat.toUpperCase()}`}</button>
            </> : repositorySaveMode ? <div className="repository-save-dialog">
              <div className="repository-save-dialog-head">
                <div className="repository-save-breadcrumbs"><button onClick={() => setRepositorySaveFolder('')} className={!repositorySaveFolder ? 'active' : ''}>{githubConfig ? <ProviderIcon provider={githubConfig.provider || 'github'} size={15} /> : <Icon name="github" />}<span>{githubConfig?.repo || '仓库'}</span></button>{repositorySaveFolder.split('/').filter(Boolean).map((part, index, parts) => { const path = parts.slice(0, index + 1).join('/'); return <span className="repository-save-breadcrumb" key={path}><Icon name="chevron-right" /><button onClick={() => setRepositorySaveFolder(path)} className={path === repositorySaveFolder ? 'active' : ''}>{part}</button></span> })}</div>
                <button className="repository-new-folder-button" disabled={githubBusy} onClick={beginRepositoryFolderCreation}><Icon name="folder" /><span>{t('新建文件夹')}</span></button>
              </div>
              {repositoryNewFolderParent !== null && <div className="repository-new-folder-form"><Icon name="folder" /><input autoFocus value={repositoryNewFolderName} placeholder={t('文件夹名称')} aria-label={t('新建文件夹名称')} onChange={(event) => setRepositoryNewFolderName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') finishRepositoryFolderCreation(); if (event.key === 'Escape') { setRepositoryNewFolderParent(null); setRepositoryNewFolderName('') } }} /><button className="confirm" onClick={finishRepositoryFolderCreation}>{t('创建')}</button><button onClick={() => { setRepositoryNewFolderParent(null); setRepositoryNewFolderName('') }}>{t('取消')}</button></div>}
              <div className="repository-save-tree-area">
                {githubError && <div className="export-error"><Icon name="warning" />{githubError}</div>}
                <div className="repository-save-tree" role="tree" aria-label={t('选择 GitHub 保存位置')}>
                  <button className={`repository-save-tree-row root ${!repositorySaveFolder ? 'selected' : ''}`} onClick={() => setRepositorySaveFolder('')}>{githubConfig ? <ProviderIcon provider={githubConfig.provider || 'github'} size={15} /> : <Icon name="github" />}<span>{githubConfig?.repo || t('仓库根目录')}</span></button>
                  {repositorySaveRows.length ? repositorySaveRows.map((row) => row.type === 'folder' ? <button className={`repository-save-tree-row folder ${row.path === repositorySaveFolder ? 'selected' : ''}`} key={`save-folder:${row.path}`} style={{ paddingLeft: 12 + row.depth * 18 }} title={t('选择位置并展开或收起')} onClick={() => { setRepositorySaveFolder(row.path); setRepositorySaveCollapsedFolders((current) => { const next = new Set(current); if (next.has(row.path)) next.delete(row.path); else next.add(row.path); return next }) }}><Icon name={repositorySaveCollapsedFolders.has(row.path) ? 'chevron-right' : 'chevron-down'} /><Icon name="folder" /><span>{row.name}</span></button> : <button className={`repository-save-tree-row file ${parentPath(row.path) === repositorySaveFolder ? 'in-folder' : ''}`} key={`save-file:${row.path}`} style={{ paddingLeft: 31 + row.depth * 18 }} onClick={() => { setRepositorySaveFolder(parentPath(row.path)); setRepositorySaveName(row.name) }}><Icon name="map" /><span>{row.name}</span>{row.cached?.status === 'added' && <b>A</b>}{row.cached?.status === 'modified' && <b>M</b>}</button>) : <div className="repository-save-empty">{t('仓库中还没有 Markdown 文件，可以直接在当前目录保存。')}</div>}
                </div>
              </div>
              <div className="repository-save-footer">
                <label className="repository-save-name"><span>{t('文件名')}</span><input value={repositorySaveName} aria-label={t('另存文件名')} onChange={(event) => setRepositorySaveName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void saveCurrentDocumentToRepository() }} /></label>
                <small>{t('保存位置：')}{repositorySaveFolder || t('仓库根目录')}</small>
                <div className="repository-save-actions"><button className="repository-save-confirm" onClick={() => void saveCurrentDocumentToRepository()} disabled={githubBusy}>{t('保存')}</button><button onClick={cancelRepositorySave} disabled={githubBusy}>{t('取消')}</button></div>
              </div>
            </div> : <>
              {!githubConfig ? <>
                <div className="settings-note"><Icon name="github" /><span>{t(documentMode === 'mermaid' ? '先绑定一个 GitHub 仓库，之后可以浏览仓库文件树、创建文件夹，并将当前 Mermaid 源文件暂存到指定位置。' : '先绑定一个 GitHub 仓库，之后可以浏览仓库文件树、创建文件夹，并将当前 Markdown 暂存到指定位置。')}</span></div>
                <button className="export-submit" onClick={() => setActivePanel('github')}><Icon name="github" />{t('绑定 GitHub 仓库')}</button>
              </> : <>
                <div className="github-repo-card"><ProviderIcon provider={githubConfig.provider || 'github'} size={24} /><span><strong>{githubConfig.owner}/{githubConfig.repo}</strong><small>{getProviderCapabilities(githubConfig.provider || 'github').label} · {githubConfig.branch} · {remoteHead ? remoteHead.slice(0, 7) : '尚未刷新'}</small></span></div>
                <div className="settings-note"><Icon name="folder" /><span>{t(documentMode === 'mermaid' ? '进入仓库文件树后，点击文件夹选择保存位置；也可以新建文件夹并编辑 .mmd 文件名。' : '进入仓库文件树后，点击文件夹选择保存位置；也可以新建文件夹并编辑文件名。')}</span></div>
                {githubNotice && <div className="github-notice"><Icon name="check" />{githubNotice}</div>}
                <button className="export-submit" disabled={githubBusy} onClick={startRepositorySave}><Icon name="folder" />{t('选择仓库位置')}</button>
              </>}
            </>}
          </div>}
        </section>
      </div>}
      {mermaidViewer && <MermaidPreviewModal viewer={mermaidViewer} onClose={() => setMermaidViewer(null)} />}
    </main>
  )
}
