import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Editor, defaultValueCtx, editorViewCtx, editorViewOptionsCtx, parserCtx, remarkStringifyOptionsCtx, rootCtx, serializerCtx } from '@milkdown/kit/core'
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { addRowWithAlignment, gfm } from '@milkdown/kit/preset/gfm'
import { Fragment, type Node as ProseNode, type NodeType, type Schema } from '@milkdown/kit/prose/model'
import { addColumnAfter, deleteColumn, deleteRow, isInTable, selectedRect } from '@milkdown/kit/prose/tables'
import { AllSelection, NodeSelection, TextSelection } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { $markSchema, $nodeSchema, $remark } from '@milkdown/kit/utils'
import type { MarkdownNode, Root } from '@milkdown/kit/transformer'
import type { Handle as MarkdownHandler } from 'mdast-util-to-markdown'
import { Milkdown, MilkdownProvider, useEditor, useInstance } from '@milkdown/react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import remarkMath from 'remark-math'
import { useI18n } from '../i18n-hook'
import type { EditorCommand } from './markdown-editor'
import { markdownThemePalette, type MarkdownThemeKey } from './markdown-theme'
import type { MermaidDiagram, MermaidRenderOptions } from './mermaid-renderer'
import { visualMarkSchemaName, type VisualInlineMark, type VisualInlineStyle } from './visual-inline-format'
import { createVisualCodeBlock, visualCodeSelection, type VisualCodeBlockConfig } from './visual-code-block'
import { visualCodeHighlight } from './visual-code-highlight'
import { createVisualDetailsView, visualDetailsSchema, visualHtmlAtomSchema, visualHtmlBlockSchema, visualHtmlInlineSchema, visualHtmlLayoutSchema, visualHtmlMarkdownHandlers, visualHtmlRemark, visualSummarySchema } from './visual-html'

export type { VisualInlineMark, VisualInlineStyle } from './visual-inline-format'

export interface VisualMarkdownEditorProps {
  value: string
  onChange: (value: string) => void
  dark: boolean
  theme: MarkdownThemeKey
  mermaidOptions: MermaidRenderOptions
  onOpenMermaid: (diagram: MermaidDiagram) => void
  fontSize: number
  fontFamily: string
  fontWeight: number
  spellCheck: boolean
  spellCheckLanguage: string
  userDictionary: string[]
  onSelectionContextMenu?: (selection: VisualMarkdownSelection) => void
  onSelectionChange?: (selection: VisualMarkdownSelection | null) => void
  nativeSelectionMode?: boolean
  onOpenLink?: (href: string) => void
  blockShortcutLabels?: Partial<Record<VisualBlockShortcutId, string>>
}

export interface VisualMarkdownEditorHandle {
  executeCommand: (command: EditorCommand) => Promise<void>
  executeBlockShortcut: (shortcut: VisualBlockShortcutId) => void
  revealLine: (line: number, text?: string) => void
}

export interface VisualMarkdownSelection {
  source: 'visual'
  x: number
  y: number
  text: string
  range: Range
  anchor?: HTMLAnchorElement
  replace: (text: string) => void
  removeLink: () => void
  setLink: (href: string) => void
  toggleMark: (mark: VisualInlineMark) => void
  isMarkActive: (mark: VisualInlineMark) => boolean
  setInlineStyle: (style: VisualInlineStyle | null) => void
  isInlineStyleActive: (style: VisualInlineStyle) => boolean
  setInlineMath: () => void
  isInlineMathActive: () => boolean
  allowNative: () => void
}

interface MarkdownParts {
  frontmatter: string
  body: string
}

type VisualBlockKind = 'heading' | 'paragraph' | 'blockquote' | 'code' | 'math' | 'bullet-list' | 'ordered-list' | 'task' | 'list-item' | 'table' | 'horizontal-rule'

export type VisualBlockShortcutId = 'heading1' | 'heading2' | 'heading3' | 'heading4' | 'heading5' | 'heading6' | 'mathBlock' | 'codeBlock' | 'quoteBlock' | 'orderedList' | 'bulletList' | 'taskList'

type BlockConversion =
  | { kind: 'heading'; level: number }
  | { kind: 'math' }
  | { kind: 'code' }
  | { kind: 'blockquote' }
  | { kind: 'bullet-list' }
  | { kind: 'ordered-list' }
  | { kind: 'task' }

interface ActiveBlock {
  kind: VisualBlockKind
  listType?: 'bullet' | 'ordered'
  level?: number
  position: number
  top: number
  left: number
  handleSize: number
}

type BlockOption = BlockConversion & {
  label: string
  icon: string
  shortcutId: VisualBlockShortcutId
}

type VisualBlockAction = 'duplicate' | 'delete' | 'table-add-row' | 'table-add-column' | 'table-delete-row' | 'table-delete-column' | BlockConversion

function visualBlockActionForShortcut(shortcut: VisualBlockShortcutId): BlockConversion {
  if (shortcut.startsWith('heading')) return { kind: 'heading', level: Number(shortcut.slice('heading'.length)) }
  if (shortcut === 'mathBlock') return { kind: 'math' }
  if (shortcut === 'codeBlock') return { kind: 'code' }
  if (shortcut === 'quoteBlock') return { kind: 'blockquote' }
  if (shortcut === 'orderedList') return { kind: 'ordered-list' }
  if (shortcut === 'bulletList') return { kind: 'bullet-list' }
  return { kind: 'task' }
}

const visualBlockHandleFallbackSize = 18
const visualBlockHandleGap = 6

function splitMarkdown(source: string): MarkdownParts {
  const match = source.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)
  if (!match) return { frontmatter: '', body: source }
  return { frontmatter: match[0], body: source.slice(match[0].length) }
}

function joinMarkdown(frontmatter: string, body: string) {
  return frontmatter ? `${frontmatter}${body}` : body
}

function normalizeRevealText(value: string) {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|[-+*]|\d+[.)])\s+/, '')
    .replace(/[*_~`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase()
}

function frontmatterLineCount(frontmatter: string) {
  return frontmatter ? Math.max(0, frontmatter.split(/\r?\n/).length - 1) : 0
}

function findVisualBlockElement(element: Element | null): HTMLElement | null {
  if (!element) return null
  const editorRoot = element.closest<HTMLElement>('.ProseMirror')
  if (!editorRoot) return null

  const table = element.closest<HTMLTableElement>('table')
  if (table && editorRoot.contains(table)) return table

  const listItem = element.closest<HTMLLIElement>('li')
  if (listItem && editorRoot.contains(listItem)) return listItem

  const blockquote = element.closest<HTMLElement>('blockquote')
  if (blockquote && editorRoot.contains(blockquote)) return blockquote

  const specialBlock = element.closest<HTMLElement>('[data-type="visual-math-block"]')
  if (specialBlock && editorRoot.contains(specialBlock)) return specialBlock

  const codeBlock = element.closest<HTMLElement>('.visual-code-block')
  if (codeBlock && editorRoot.contains(codeBlock)) return codeBlock

  const block = element.closest<HTMLElement>('h1, h2, h3, h4, h5, h6, p, ul, ol, hr')
  return block && editorRoot.contains(block) ? block : null
}

function visualFirstLineRect(element: HTMLElement) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let textNode = walker.nextNode()
  while (textNode) {
    if (textNode.textContent?.trim()) {
      const range = document.createRange()
      range.selectNodeContents(textNode)
      const rect = range.getClientRects()[0]
      if (rect) return rect
    }
    textNode = walker.nextNode()
  }
  return element.getBoundingClientRect()
}

function visualBlockHandleSizeFor(contentElement: HTMLElement) {
  const fontSize = Number.parseFloat(getComputedStyle(contentElement).fontSize)
  if (!Number.isFinite(fontSize) || fontSize <= 0) return visualBlockHandleFallbackSize
  // H4-H6 are the smallest heading level in the visual editor: 1em × 1.25 line-height.
  return Math.max(16, fontSize * 1.25)
}

function visualBlockHandlePosition(blockElement: HTMLElement, contentElement: HTMLElement) {
  const contentRect = contentElement.getBoundingClientRect()
  const blockRect = blockElement.getBoundingClientRect()
  const handleSize = visualBlockHandleSizeFor(contentElement)
  const listText = blockElement.matches('li')
    ? blockElement.querySelector<HTMLElement>(':scope > p, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')
    : null
  const anchorRect = listText?.getBoundingClientRect() || blockRect
  const firstLineRect = visualFirstLineRect(listText || blockElement)
  let left = anchorRect.left - contentRect.left - handleSize - visualBlockHandleGap
  if (blockElement.matches('li')) {
    let listRoot = blockElement.parentElement?.closest<HTMLElement>('ul, ol') || null
    while (listRoot) {
      const parentList = listRoot.parentElement?.closest('li')?.parentElement?.closest<HTMLElement>('ul, ol') || null
      if (!parentList) break
      listRoot = parentList
    }
    const rootText = listRoot?.querySelector<HTMLElement>(':scope > li > p, :scope > li > h1, :scope > li > h2, :scope > li > h3, :scope > li > h4, :scope > li > h5, :scope > li > h6')
    const rootTextRect = rootText?.getBoundingClientRect()
    if (rootTextRect) {
      // The outer list starts in the page shoulder; nested lists inherit only their own indent.
      left = anchorRect.left - rootTextRect.left - handleSize - visualBlockHandleGap
    }
  }
  return {
    // Center the handle on the first line only. A tall paragraph should not move it to its block center.
    top: Math.max(-handleSize, firstLineRect.top - contentRect.top + (firstLineRect.height - handleSize) / 2),
    left,
    handleSize,
  }
}

function isVisualTextBlock(node: ProseNode) {
  return node.type.name === 'paragraph' || node.type.name === 'heading' || node.type.name === 'code_block' || node.type.name === 'visual_math_block'
}

function visualBlockSourceText(node: ProseNode) {
  if (typeof node.attrs.value === 'string') return node.attrs.value
  return node.textContent
}

function visualTextBlockForConversion(node: ProseNode, target: BlockConversion, schema: Schema) {
  const source = node.type.name === 'list_item'
    ? node.firstChild
    : node.type.name === 'blockquote' && node.childCount === 1
      ? node.firstChild
      : node
  if (!source || !isVisualTextBlock(source)) return null
  const sourceText = visualBlockSourceText(source)
  const sourceContent = source.type.name === 'visual_math_block'
    ? sourceText ? schema.text(sourceText) : Fragment.empty
    : source.content
  if (target.kind === 'math') {
    const mathBlock = schema.nodes.visual_math_block
    return mathBlock ? mathBlock.create({ value: sourceText }) : null
  }
  if (target.kind === 'heading') {
    const heading = schema.nodes.heading
    return heading ? heading.create({ level: target.level }, sourceContent, source.marks) : null
  }
  if (target.kind === 'code') {
    const codeBlock = schema.nodes.code_block
    return codeBlock ? codeBlock.create({ language: source.type.name === 'code_block' ? source.attrs.language || '' : '' }, sourceContent) : null
  }
  if (target.kind === 'blockquote') {
    const blockquote = schema.nodes.blockquote
    if (!blockquote) return null
    const contentBlock = source.type.name === 'visual_math_block'
      ? schema.nodes.paragraph?.create(null, sourceContent)
      : source
    return contentBlock ? blockquote.create(null, contentBlock) : null
  }
  return null
}

function visualBlocksForListConversion(node: ProseNode, target: BlockConversion, schema: Schema) {
  if (node.type.name !== 'bullet_list' && node.type.name !== 'ordered_list') return []
  const blocks: ProseNode[] = []
  node.forEach((child) => {
    const block = visualTextBlockForConversion(child, target, schema)
    if (block) blocks.push(block)
  })
  return blocks
}

function visualNodeDefaults(nodeType: NodeType) {
  const attrs = nodeType.spec.attrs
  if (!attrs) return null
  const defaults: Record<string, unknown> = {}
  for (const [name, spec] of Object.entries(attrs)) {
    if (!Object.prototype.hasOwnProperty.call(spec, 'default')) return null
    defaults[name] = (spec as { default?: unknown }).default
  }
  return defaults
}

function visualParagraphFromNode(node: ProseNode, schema: Schema) {
  const paragraph = schema.nodes.paragraph
  if (!paragraph) return null
  const source = node.type.name === 'blockquote' && node.childCount === 1 ? node.firstChild : node
  if (!source || (source.type.name !== 'paragraph' && source.type.name !== 'heading' && source.type.name !== 'code_block' && source.type.name !== 'visual_math_block')) return null
  if (source.type.name === 'visual_math_block') return paragraph.create(null, source.attrs.value ? schema.text(source.attrs.value) : Fragment.empty)
  return paragraph.create(null, source.content)
}

function visualListFromNode(node: ProseNode, target: BlockConversion, schema: Schema) {
  if (target.kind !== 'bullet-list' && target.kind !== 'ordered-list' && target.kind !== 'task') return null
  const listItemType = schema.nodes.list_item
  const listType = target.kind === 'ordered-list' ? schema.nodes.ordered_list : schema.nodes.bullet_list
  const paragraph = visualParagraphFromNode(node, schema)
  if (!listItemType || !listType || !paragraph) return null
  const listTypeName = target.kind === 'ordered-list' ? 'ordered' : 'bullet'
  const itemAttrs = {
    ...(visualNodeDefaults(listItemType) || {}),
    label: listTypeName === 'ordered' ? '1' : '•',
    listType: listTypeName,
    checked: target.kind === 'task' ? false : null,
  }
  const listItem = listItemType.create(itemAttrs, paragraph)
  const listAttrs = target.kind === 'ordered-list' ? { order: 1 } : visualNodeDefaults(listType)
  return listType.create(listAttrs, Fragment.fromArray([listItem]))
}

function visualListWithKind(node: ProseNode, target: BlockConversion, schema: Schema) {
  if (node.type.name !== 'bullet_list' && node.type.name !== 'ordered_list') return null
  if (target.kind !== 'bullet-list' && target.kind !== 'ordered-list' && target.kind !== 'task') return null
  const listItemType = schema.nodes.list_item
  const listType = target.kind === 'ordered-list' ? schema.nodes.ordered_list : schema.nodes.bullet_list
  if (!listItemType || !listType) return null
  const listTypeName = target.kind === 'ordered-list' ? 'ordered' : 'bullet'
  const items: ProseNode[] = []
  node.forEach((child) => {
    if (child.type.name !== 'list_item') {
      items.push(child)
      return
    }
    items.push(listItemType.create({
      ...child.attrs,
      label: listTypeName === 'ordered' ? '1' : '•',
      listType: listTypeName,
      checked: target.kind === 'task' ? false : null,
    }, child.content))
  })
  const listAttrs = target.kind === 'ordered-list' ? { order: node.attrs.order || 1 } : visualNodeDefaults(listType)
  return listType.create(listAttrs, Fragment.fromArray(items))
}

function sanitizeVisualInlineStyle(value: string) {
  const normalized = value.trim().toLocaleLowerCase()
  if (normalized === 'underline' || normalized === 'text-decoration: underline' || normalized === 'text-decoration:underline') return 'underline'
  const color = normalized.match(/^color\s*:\s*(#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^)]*\)|[a-z]+)\s*;?$/)
  if (color) return `color:${color[1]}`
  const highlight = normalized.match(/^(?:highlight|background(?:-color)?)\s*:\s*(#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^)]*\)|[a-z]+)\s*;?$/)
  return highlight ? `highlight:${highlight[1]}` : ''
}

function visualInlineStyleCss(value: string) {
  const style = sanitizeVisualInlineStyle(value)
  if (style === 'underline') return 'text-decoration: underline; text-underline-offset: 2px;'
  if (style.startsWith('color:')) return style
  if (style.startsWith('highlight:')) return `background-color:${style.slice('highlight:'.length)}; border-radius:2px; box-shadow:0 .08em 0 color-mix(in srgb, ${style.slice('highlight:'.length)} 42%, transparent);`
  return ''
}

function visualHtmlAttribute(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const visualStyledTextSchema = $markSchema('visual_styled_text', () => ({
  attrs: {
    style: {
      default: 'underline',
      validate: 'string',
    },
  },
  parseDOM: [
    {
      tag: 'span[data-markmap-style]',
      getAttrs: (dom) => ({ style: sanitizeVisualInlineStyle(dom.getAttribute('data-markmap-style') || '') }),
    },
    {
      tag: 'u',
      getAttrs: () => ({ style: 'underline' }),
    },
  ],
  toDOM: (mark) => ['span', { 'data-markmap-style': mark.attrs.style, style: visualInlineStyleCss(mark.attrs.style) }, 0],
  parseMarkdown: {
    match: ({ type }) => type === 'visualStyledText',
    runner: (state, node, markType) => {
      state.openMark(markType, { style: sanitizeVisualInlineStyle(String(node.style || '')) || 'underline' })
      state.next(node.children || [])
      state.closeMark(markType)
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === 'visual_styled_text',
    runner: (state, mark) => {
      state.withMark(mark, 'visualStyledText', undefined, { style: sanitizeVisualInlineStyle(mark.attrs.style) || 'underline' })
    },
  },
}))

const visualStyledTextMarkdownHandler: MarkdownHandler = (node, _parent, state, info) => {
  const style = sanitizeVisualInlineStyle(String(node.style || '')) || 'underline'
  const opening = `<span data-markmap-style="${visualHtmlAttribute(style)}" style="${visualHtmlAttribute(visualInlineStyleCss(style))}">`
  const closing = '</span>'
  return `${opening}${state.containerPhrasing(node, { ...info, before: opening, after: closing })}${closing}`
}

const visualStyledTextRemark = $remark('visualStyledTextRemark', () => () => (tree: Root) => {
  const root = tree as unknown as MarkdownNode
  const openingStyle = (node: MarkdownNode) => typeof node.value === 'string'
    ? sanitizeVisualInlineStyle(node.value.match(/^<span\s+data-markmap-style="([^"]+)"(?:\s+style="[^"]*")?\s*>$/i)?.[1] || '')
    : ''
  const hasVisualStyledText = (nodes: MarkdownNode[]): boolean => nodes.some((node) => node.type === 'visualStyledText' || (node.children ? hasVisualStyledText(node.children) : false))
  const expand = (nodes: MarkdownNode[]): MarkdownNode[] => nodes.flatMap((node) => {
    if (node.type === 'visualStyledText') {
      const style = sanitizeVisualInlineStyle(String(node.style || '')) || 'underline'
      return [
        { type: 'html', value: `<span data-markmap-style="${visualHtmlAttribute(style)}" style="${visualHtmlAttribute(visualInlineStyleCss(style))}">` },
        ...expand(node.children || []),
        { type: 'html', value: '</span>' },
      ]
    }
    if (node.children) node.children = expand(node.children)
    return [node]
  })
  const collapse = (nodes: MarkdownNode[]): MarkdownNode[] => {
    const result: MarkdownNode[] = []
    for (let index = 0; index < nodes.length; index += 1) {
      const current = nodes[index]
      const style = openingStyle(current)
      if (style) {
        let depth = 1
        let end = index + 1
        for (; end < nodes.length; end += 1) {
          if (openingStyle(nodes[end])) depth += 1
          else if (nodes[end].type === 'html' && nodes[end].value === '</span>') depth -= 1
          if (depth === 0) break
        }
        if (depth === 0) {
          result.push({ type: 'visualStyledText', style, children: collapse(nodes.slice(index + 1, end)) })
          index = end
          continue
        }
      }
      if (current.children) current.children = collapse(current.children)
      result.push(current)
    }
    return result
  }

  if (root.children) root.children = hasVisualStyledText(root.children) ? expand(root.children) : collapse(root.children)
  return tree
})

const visualMathRemark = $remark('visualMathRemark', () => remarkMath)

const visualMathInlineSchema = $nodeSchema('visual_math_inline', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  attrs: {
    value: {
      default: '',
      validate: 'string',
    },
  },
  parseDOM: [
    {
      tag: 'span[data-type="visual-math-inline"]',
      getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.value || '' }),
    },
  ],
  toDOM: (node) => {
    const dom = document.createElement('span')
    dom.className = 'visual-math-inline'
    dom.dataset.type = 'visual-math-inline'
    dom.dataset.value = node.attrs.value
    dom.setAttribute('aria-label', `LaTeX: ${node.attrs.value}`)
    dom.innerHTML = katex.renderToString(node.attrs.value, { throwOnError: false })
    return dom
  },
  parseMarkdown: {
    match: ({ type }) => type === 'inlineMath',
    runner: (state, node, type) => state.addNode(type, { value: String(node.value || '') }),
  },
  toMarkdown: {
    match: (node) => node.type.name === 'visual_math_inline',
    runner: (state, node) => state.addNode('inlineMath', undefined, node.attrs.value),
  },
}))

const visualMathBlockSchema = $nodeSchema('visual_math_block', () => ({
  group: 'block',
  atom: true,
  defining: true,
  attrs: {
    value: {
      default: '',
      validate: 'string',
    },
  },
  parseDOM: [
    {
      tag: 'div[data-type="visual-math-block"]',
      getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.value || '' }),
    },
  ],
  toDOM: (node) => {
    const dom = document.createElement('div')
    dom.className = 'visual-math-block'
    dom.dataset.type = 'visual-math-block'
    dom.dataset.value = node.attrs.value
    dom.setAttribute('aria-label', `LaTeX: ${node.attrs.value}`)
    dom.innerHTML = katex.renderToString(node.attrs.value, { displayMode: true, throwOnError: false })
    return dom
  },
  parseMarkdown: {
    match: ({ type }) => type === 'math',
    runner: (state, node, type) => state.addNode(type, { value: String(node.value || '') }),
  },
  toMarkdown: {
    match: (node) => node.type.name === 'visual_math_block',
    runner: (state, node) => state.addNode('math', undefined, node.attrs.value),
  },
}))

const VisualMarkdownEditorInner = forwardRef<VisualMarkdownEditorHandle, VisualMarkdownEditorProps>(function VisualMarkdownEditorInner({ value, onChange, dark, theme, mermaidOptions, onOpenMermaid, fontSize, fontFamily, fontWeight, spellCheck, spellCheckLanguage, userDictionary, onSelectionContextMenu, onSelectionChange, nativeSelectionMode = false, onOpenLink, blockShortcutLabels = {} }, ref) {
  const { t } = useI18n()
  const [initialParts] = useState(() => splitMarkdown(value))
  const [activeBlock, setActiveBlock] = useState<ActiveBlock | null>(null)
  const [blockMenuOpen, setBlockMenuOpen] = useState(false)
  const [conversionMenuOpen, setConversionMenuOpen] = useState(false)
  const latestValueRef = useRef(value)
  const latestPartsRef = useRef(initialParts)
  const bodyRef = useRef(initialParts.body)
  const frontmatterRef = useRef<HTMLTextAreaElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const activeBlockElementRef = useRef<HTMLElement | null>(null)
  const onChangeRef = useRef(onChange)
  const onSelectionContextMenuRef = useRef(onSelectionContextMenu)
  const onSelectionChangeRef = useRef(onSelectionChange)
  const nativeContextMenuOnceRef = useRef(false)
  const nativeSelectionModeRef = useRef(nativeSelectionMode)
  const selectingPointerRef = useRef(false)
  const pendingSelectionTargetRef = useRef<VisualMarkdownSelection | null>(null)
  const runBlockActionRef = useRef<(action: VisualBlockAction) => void>(() => {})
  const [loading, getInstance] = useInstance()
  const codeBlockConfig = useMemo<VisualCodeBlockConfig>(() => ({
    theme: dark ? 'dark' : 'default',
    options: mermaidOptions,
    sourceLabel: t('查看源代码'),
    previewLabel: t('查看图表'),
    fullscreenLabel: t('全屏'),
    downloadLabel: t('下载 SVG'),
    copyLabel: t('复制代码'),
    copiedLabel: t('已复制'),
    copyErrorLabel: t('无法写入剪贴板'),
    languageLabel: t('编辑代码块语言'),
    languagePlaceholder: t('语言'),
    invalidLanguageLabel: t('语言名称不能包含空格或反引号'),
    pendingLabel: t('正在渲染图表…'),
    errorLabel: t('图表语法无法渲染，以下保留原始 Mermaid 代码。'),
    openFullscreen: onOpenMermaid,
  }), [dark, mermaidOptions, onOpenMermaid, t])
  const codeBlockConfigRef = useRef(codeBlockConfig)
  const codeBlockRefreshers = useRef(new Set<() => void>())

  useLayoutEffect(() => {
    codeBlockConfigRef.current = codeBlockConfig
    codeBlockRefreshers.current.forEach((refresh) => refresh())
  }, [codeBlockConfig])

  useEffect(() => {
    const parts = splitMarkdown(value)
    latestValueRef.current = value
    latestPartsRef.current = parts
    bodyRef.current = parts.body
  }, [value])

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onSelectionContextMenuRef.current = onSelectionContextMenu
  }, [onSelectionContextMenu])

  useEffect(() => {
    onSelectionChangeRef.current = onSelectionChange
  }, [onSelectionChange])

  useEffect(() => {
    nativeSelectionModeRef.current = nativeSelectionMode
  }, [nativeSelectionMode])

  useEffect(() => {
    const textarea = frontmatterRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.max(104, textarea.scrollHeight)}px`
  }, [value])

  useEffect(() => {
    if (!activeBlock) return
    const content = contentRef.current
    const block = activeBlockElementRef.current
    if (!content || !block) return

    const updatePosition = () => {
      const { top, left, handleSize } = visualBlockHandlePosition(block, content)
      setActiveBlock((current) => {
        if (!current || (current.top === top && current.left === left && current.handleSize === handleSize)) return current
        return { ...current, top, left, handleSize }
      })
    }

    const scroll = content.closest('.visual-markdown-scroll')
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition)
    observer?.observe(content)
    observer?.observe(block)
    window.addEventListener('resize', updatePosition)
    scroll?.addEventListener('scroll', updatePosition, { passive: true })
    updatePosition()
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updatePosition)
      scroll?.removeEventListener('scroll', updatePosition)
    }
  }, [activeBlock?.position])

  useEditor((root) => Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root)
      ctx.set(defaultValueCtx, initialParts.body)
      const publishMarkdown = (markdown: string) => {
        bodyRef.current = markdown
        const nextValue = joinMarkdown(latestPartsRef.current.frontmatter, markdown)
        if (nextValue === latestValueRef.current) return
        latestValueRef.current = nextValue
        onChangeRef.current(nextValue)
      }
      ctx.update(editorViewOptionsCtx, (options) => ({
        ...options,
        nodeViews: {
          ...options.nodeViews,
          visual_html_details: createVisualDetailsView,
          code_block: (node, view, getPos) => createVisualCodeBlock(
            node, view, getPos, () => codeBlockConfigRef.current, codeBlockRefreshers.current,
            (doc) => publishMarkdown(ctx.get(serializerCtx)(doc)),
          ),
        },
      }))
      ctx.update(remarkStringifyOptionsCtx, (options) => ({
        ...options,
        handlers: {
          ...options.handlers,
          ...visualHtmlMarkdownHandlers,
          visualStyledText: visualStyledTextMarkdownHandler,
        } as typeof options.handlers,
      }))
      ctx.get(listenerCtx).markdownUpdated((_, markdown) => publishMarkdown(markdown))
    })
    .use(visualHtmlRemark)
    .use(commonmark)
    .use(gfm)
    .use(visualDetailsSchema)
    .use(visualSummarySchema)
    .use(visualHtmlInlineSchema)
    .use(visualHtmlAtomSchema)
    .use(visualHtmlBlockSchema)
    .use(visualHtmlLayoutSchema)
    .use(visualStyledTextSchema)
    .use(visualStyledTextRemark)
    .use(visualMathRemark)
    .use(visualMathInlineSchema)
    .use(visualMathBlockSchema)
    .use(visualCodeSelection)
    .use(visualCodeHighlight)
    .use(clipboard)
    .use(listener), [])

  useEffect(() => {
    const parts = splitMarkdown(value)
    latestValueRef.current = value
    latestPartsRef.current = parts
    bodyRef.current = parts.body

    const editor = getInstance()
    if (!editor) return

    const currentBody = editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      return ctx.get(serializerCtx)(view.state.doc)
    })
    if (currentBody === parts.body) return

    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const nextDoc = ctx.get(parserCtx)(parts.body)
      view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, nextDoc.content))
    })
  }, [getInstance, loading, value])

  useEffect(() => {
    const editor = getInstance()
    if (!editor) return
    editor.action((ctx) => {
      const dom = ctx.get(editorViewCtx).dom
      dom.setAttribute('spellcheck', String(spellCheck))
      if (spellCheckLanguage === 'auto') dom.removeAttribute('lang')
      else dom.setAttribute('lang', spellCheckLanguage)
      dom.setAttribute('data-user-dictionary', userDictionary.join('|'))
    })
  }, [getInstance, loading, spellCheck, spellCheckLanguage, userDictionary])

  useImperativeHandle(ref, () => ({
    executeCommand: async (command) => {
      const editor = getInstance()
      if (!editor) return
      let selectedText = ''
      const executed = editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        view.focus()
        const { from, to } = view.state.selection
        selectedText = view.state.doc.textBetween(from, to, '\n')
        if (command === 'copy' || command === 'cut') return from === to || document.execCommand(command)
        return document.execCommand(command)
      })
      if (executed) return
      if (command === 'copy') {
        if (!selectedText) return
        try { await navigator.clipboard.writeText(selectedText) } catch { /* Clipboard access may be unavailable in the browser. */ }
        return
      }
      if (command === 'cut') {
        if (!selectedText) return
        try {
          await navigator.clipboard.writeText(selectedText)
          editor.action((ctx) => { ctx.get(editorViewCtx).dispatch(ctx.get(editorViewCtx).state.tr.deleteSelection().scrollIntoView()) })
        } catch { /* Keep the selection when clipboard access is unavailable. */ }
        return
      }
      if (command === 'paste') {
        try {
          const text = await navigator.clipboard.readText()
          if (text) editor.action((ctx) => { ctx.get(editorViewCtx).dispatch(ctx.get(editorViewCtx).state.tr.insertText(text).scrollIntoView()) })
        } catch { /* Clipboard access may be unavailable in the browser. */ }
        return
      }
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        if (command === 'delete') view.dispatch(view.state.tr.deleteSelection().scrollIntoView())
        else view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)).scrollIntoView())
        view.focus()
      })
    },
    executeBlockShortcut: (shortcut) => {
      runBlockActionRef.current(visualBlockActionForShortcut(shortcut))
    },
    revealLine: (lineNumber, text) => {
      const editor = getInstance()
      if (!editor) return
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const parts = latestPartsRef.current
        const bodyLines = parts.body.split(/\r?\n/)
        const bodyLine = Math.max(1, lineNumber - frontmatterLineCount(parts.frontmatter))
        const sourceLine = bodyLines[bodyLine - 1] || ''
        const targetText = normalizeRevealText(text || sourceLine)
        const headingMatch = sourceLine.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/)
        let targetElement: HTMLElement | null = null

        if (headingMatch) {
          const level = headingMatch[1].length
          const headingText = normalizeRevealText(headingMatch[2])
          const occurrence = bodyLines.slice(0, bodyLine).filter((line) => {
            const match = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/)
            return match && match[1].length === level && normalizeRevealText(match[2]) === headingText
          }).length - 1
          const headings = Array.from(view.dom.querySelectorAll<HTMLHeadingElement>(`h${level}`)).filter((heading) => normalizeRevealText(heading.textContent || '') === headingText)
          targetElement = headings[Math.max(0, occurrence)] || headings[0] || null
        }

        if (!targetElement && targetText) {
          let exactTargetElement: HTMLElement | null = null
          let exactTargetLength = Number.POSITIVE_INFINITY
          let containingTarget: HTMLElement | null = null
          view.state.doc.descendants((_, position) => {
            const dom = view.nodeDOM(position)
            if (!(dom instanceof HTMLElement)) return
            const nodeText = normalizeRevealText(dom.textContent || '')
            if (!nodeText) return
            if (nodeText === targetText) {
              if (!exactTargetElement || nodeText.length <= exactTargetLength) {
                exactTargetElement = dom
                exactTargetLength = nodeText.length
              }
            } else if (!containingTarget && (nodeText.includes(targetText) || targetText.includes(nodeText))) {
              containingTarget = dom
            }
          })
          targetElement = exactTargetElement || containingTarget
        }

        if (targetElement) {
          const scroll = view.dom.closest<HTMLElement>('.visual-markdown-scroll')
          if (scroll) {
            const scrollRect = scroll.getBoundingClientRect()
            const targetRect = targetElement.getBoundingClientRect()
            const targetTop = scroll.scrollTop + targetRect.top - scrollRect.top - (scroll.clientHeight - targetRect.height) / 2
            scroll.scrollTo({ top: Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight, targetTop)), behavior: 'smooth' })
          } else {
            targetElement.scrollIntoView({ behavior: 'smooth', block: 'center' })
          }
          view.focus()
          return
        }

        const scroll = view.dom.closest<HTMLElement>('.visual-markdown-scroll')
        if (scroll) {
          const denominator = Math.max(1, bodyLines.length - 1)
          const ratio = Math.min(1, Math.max(0, (bodyLine - 1) / denominator))
          scroll.scrollTo({ top: (scroll.scrollHeight - scroll.clientHeight) * ratio, behavior: 'smooth' })
          view.focus()
        }
      })
    },
  }), [getInstance])

  const handleFrontmatterChange = (nextFrontmatter: string) => {
    latestPartsRef.current = { frontmatter: nextFrontmatter, body: bodyRef.current }
    const nextValue = joinMarkdown(nextFrontmatter, bodyRef.current)
    latestValueRef.current = nextValue
    onChangeRef.current(nextValue)
  }

  const handleContentClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const element = event.target instanceof Element ? event.target : null
    if (element?.closest('.visual-block-actions, .visual-code-fence-open, .visual-code-toolbar')) return
    const anchor = element?.closest<HTMLAnchorElement>('a[href]')
    if (anchor && onOpenLink) {
      const href = anchor.getAttribute('href') || ''
      if (href) {
        event.preventDefault()
        event.stopPropagation()
        onOpenLink(href)
        return
      }
    }

    const target = element?.closest<HTMLLIElement>('li[data-item-type="task"]')
    if (target) {
      const targetRect = target.getBoundingClientRect()
      if (event.clientX <= targetRect.left + 28) {
        const editor = getInstance()
        if (!editor) return
        activeBlockElementRef.current = null
        setActiveBlock(null)
        setBlockMenuOpen(false)
        setConversionMenuOpen(false)
        event.preventDefault()
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx)
          let targetPosition = -1
          view.state.doc.descendants((node, position) => {
            if (node.type.name === 'list_item' && view.nodeDOM(position) === target) targetPosition = position
          })
          if (targetPosition < 0) return
          const listItem = view.state.doc.nodeAt(targetPosition)
          if (!listItem) return
          view.dispatch(view.state.tr.setNodeMarkup(targetPosition, undefined, { ...listItem.attrs, checked: !listItem.attrs.checked }))
        })
        return
      }
    }

    const blockElement = findVisualBlockElement(element)
    if (blockElement) {
      const editor = getInstance()
      const targetBlock = editor?.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const tagName = blockElement.tagName.toLowerCase()
        const dataType = blockElement.dataset.type
        const candidateNames = dataType === 'visual-math-block'
          ? new Set(['visual_math_block'])
            : tagName === 'li'
          ? new Set(['list_item'])
          : tagName === 'table'
            ? new Set(['table'])
            : tagName === 'blockquote'
              ? new Set(['blockquote'])
              : blockElement.classList.contains('visual-code-block')
                ? new Set(['code_block'])
                : tagName === 'ul' || tagName === 'ol'
                  ? new Set([tagName === 'ul' ? 'bullet_list' : 'ordered_list'])
                  : tagName === 'hr'
                    ? new Set(['hr'])
                    : new Set(['paragraph', 'heading'])
        let targetPosition = -1
        let targetNode: ProseNode | null = null
        let containingPosition = -1
        let containingNode: ProseNode | null = null
        view.state.doc.descendants((node, nodePosition) => {
          if (!candidateNames.has(node.type.name)) return
          const dom = view.nodeDOM(nodePosition)
          if (!(dom instanceof HTMLElement)) return
          if (dom === blockElement) {
            targetPosition = nodePosition
            targetNode = node
            return
          }
          if (containingPosition < 0 && (dom.contains(blockElement) || blockElement.contains(dom))) {
            containingPosition = nodePosition
            containingNode = node
          }
        })
        if (targetPosition < 0) {
          targetPosition = containingPosition
          targetNode = containingNode
        }
        const selectedNode = targetNode as ProseNode | null
        if (targetPosition < 0 || !selectedNode) return null

        let kind: VisualBlockKind
        let listType: 'bullet' | 'ordered' | undefined
        switch (selectedNode.type.name) {
          case 'heading':
            kind = 'heading'
            break
          case 'paragraph':
            kind = 'paragraph'
            break
          case 'blockquote':
            kind = 'blockquote'
            break
          case 'code_block':
            kind = 'code'
            break
          case 'visual_math_block':
            kind = 'math'
            break
          case 'bullet_list':
            kind = 'bullet-list'
            selectedNode.forEach((child) => {
              if (child.type.name === 'list_item' && child.attrs.checked != null) kind = 'task'
            })
            listType = 'bullet'
            break
          case 'ordered_list':
            kind = 'ordered-list'
            listType = 'ordered'
            break
          case 'list_item':
            listType = selectedNode.attrs.listType === 'ordered' ? 'ordered' : 'bullet'
            kind = selectedNode.attrs.checked != null ? 'task' : 'list-item'
            break
          case 'table':
            kind = 'table'
            break
          default:
            kind = 'horizontal-rule'
            break
        }

        const { top, left, handleSize } = visualBlockHandlePosition(blockElement, event.currentTarget)
        return {
          kind,
          listType,
          level: selectedNode.type.name === 'heading' ? Number(selectedNode.attrs.level) : undefined,
          position: targetPosition,
          top,
          left,
          handleSize,
        }
      })
      if (targetBlock) {
        activeBlockElementRef.current = blockElement
        setActiveBlock(targetBlock)
        setBlockMenuOpen(false)
        setConversionMenuOpen(false)
        return
      }
    }

    activeBlockElementRef.current = null
    setActiveBlock(null)
    setBlockMenuOpen(false)
    setConversionMenuOpen(false)
  }

  const buildSelectionTarget = (range: Range, element: Element | null, x = 0, y = 0): VisualMarkdownSelection | null => {
    const editorRoot = element?.closest<HTMLElement>('.ProseMirror')
    if (!editorRoot || !editorRoot.contains(range.commonAncestorContainer)) return null
    if (element?.closest('.visual-code-source')) return null

    const text = range.toString()
    const targetAnchor = element?.closest<HTMLAnchorElement>('a[href]')
    if (!text.trim() && !targetAnchor) return null

    const editor = getInstance()
    if (!editor) return null
    const positions = editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      try {
        const start = view.posAtDOM(range.startContainer, range.startOffset)
        const end = view.posAtDOM(range.endContainer, range.endOffset)
        return { from: Math.min(start, end), to: Math.max(start, end) }
      } catch {
        return { from: view.state.selection.from, to: view.state.selection.to }
      }
    })
    if (!positions) return null

    const safePositions = (view: EditorView) => {
      const maximum = view.state.doc.content.size
      const from = Math.max(0, Math.min(positions.from, maximum))
      const to = Math.max(from, Math.min(positions.to, maximum))
      return { from, to }
    }
    const inlineMathInRange = (view: EditorView, mathInline: NodeType) => {
      const { from, to } = safePositions(view)
      const matches: Array<{ node: ProseNode; position: number }> = []
      view.state.doc.nodesBetween(Math.max(0, from - 1), Math.min(view.state.doc.content.size, to + 1), (node, position) => {
        if (node.type === mathInline && position <= to && position + node.nodeSize >= from) {
          matches.push({ node, position })
          return false
        }
        return matches.length === 0
      })
      return matches[0] || null
    }

    const replace = (insert: string) => {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const { from, to } = safePositions(view)
        view.dispatch(view.state.tr.insertText(insert, from, to).scrollIntoView())
        view.focus()
      })
    }
    const removeLink = () => {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const { from, to } = safePositions(view)
        const linkMark = view.state.schema.marks.link
        if (!linkMark) return
        view.dispatch(view.state.tr.removeMark(from, to, linkMark).scrollIntoView())
        view.focus()
      })
    }
    const setLink = (href: string) => {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const { from, to } = safePositions(view)
        const linkMark = view.state.schema.marks.link
        if (!linkMark || from === to) return
        view.dispatch(view.state.tr.addMark(from, to, linkMark.create({ href })).scrollIntoView())
        view.focus()
      })
    }
    const toggleMark = (markName: VisualInlineMark) => {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const markType = view.state.schema.marks[visualMarkSchemaName(markName)]
        const { from, to } = safePositions(view)
        if (!markType || from === to) return
        const transaction = view.state.tr
        if (view.state.doc.rangeHasMark(from, to, markType)) transaction.removeMark(from, to, markType)
        else transaction.addMark(from, to, markType.create())
        view.dispatch(transaction.scrollIntoView())
        view.focus()
      })
    }
    const isMarkActive = (markName: VisualInlineMark) => editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const markType = view.state.schema.marks[visualMarkSchemaName(markName)]
      const { from, to } = safePositions(view)
      return Boolean(markType && from < to && view.state.doc.rangeHasMark(from, to, markType))
    }) ?? false
    const setInlineStyle = (style: VisualInlineStyle | null) => {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const styledText = view.state.schema.marks.visual_styled_text
        const { from, to } = safePositions(view)
        if (!styledText || from === to) return
        const transaction = view.state.tr.removeMark(from, to, styledText)
        if (style !== null) transaction.addMark(from, to, styledText.create({ style: sanitizeVisualInlineStyle(style) }))
        view.dispatch(transaction.scrollIntoView())
        view.focus()
      })
    }
    const isInlineStyleActive = (style: VisualInlineStyle) => editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const styledText = view.state.schema.marks.visual_styled_text
      if (!styledText) return false
      const { from, to } = safePositions(view)
      if (from === to) return false
      const targetStyle = sanitizeVisualInlineStyle(style)
      let active = false
      view.state.doc.nodesBetween(from, to, (node) => {
        if (node.isText && node.marks.some((mark) => mark.type === styledText && mark.attrs.style === targetStyle)) active = true
        return !active
      })
      return active
    }) ?? false
    const setInlineMath = () => {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const mathInline = view.state.schema.nodes.visual_math_inline
        const { from, to } = safePositions(view)
        if (!mathInline) return
        const activeMath = inlineMathInRange(view, mathInline)
        if (activeMath) {
          const value = String(activeMath.node.attrs.value || '')
          const transaction = view.state.tr.replaceWith(activeMath.position, activeMath.position + activeMath.node.nodeSize, view.state.schema.text(value))
          transaction.setSelection(TextSelection.create(transaction.doc, activeMath.position, activeMath.position + value.length))
          view.dispatch(transaction.scrollIntoView())
          view.focus()
          return
        }
        if (from === to) return
        const source = view.state.doc.textBetween(from, to, '\n').trim()
        if (!source) return
        const transaction = view.state.tr.replaceWith(from, to, mathInline.create({ value: source }))
        transaction.setSelection(NodeSelection.create(transaction.doc, from))
        view.dispatch(transaction.scrollIntoView())
        view.focus()
      })
    }
    const isInlineMathActive = () => editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const mathInline = view.state.schema.nodes.visual_math_inline
      if (!mathInline) return false
      return inlineMathInRange(view, mathInline) !== null
    }) ?? false

    const common = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement
    const rangeAnchor = common?.closest<HTMLAnchorElement>('a[href]')
    return {
      source: 'visual',
      x,
      y,
      text,
      range,
      anchor: targetAnchor || rangeAnchor || undefined,
      replace,
      removeLink,
      setLink,
      toggleMark,
      isMarkActive,
      setInlineStyle,
      isInlineStyleActive,
      setInlineMath,
      isInlineMathActive,
      allowNative: () => { nativeContextMenuOnceRef.current = true },
    }
  }

  const publishSelectionTarget = (target: VisualMarkdownSelection | null) => {
    pendingSelectionTargetRef.current = target
    if (target) {
      activeBlockElementRef.current = null
      setActiveBlock(null)
      setBlockMenuOpen(false)
      setConversionMenuOpen(false)
      if (!nativeSelectionModeRef.current) onSelectionContextMenuRef.current?.(target)
    }
    onSelectionChangeRef.current?.(target)
  }

  const publishCurrentSelection = () => {
    const browserSelection = window.getSelection()
    if (!browserSelection || browserSelection.isCollapsed || !browserSelection.rangeCount) {
      publishSelectionTarget(null)
      return
    }
    const range = browserSelection.getRangeAt(0).cloneRange()
    const element = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement
    const rect = range.getBoundingClientRect()
    publishSelectionTarget(buildSelectionTarget(range, element, rect.left, rect.top))
  }

  const handleContentPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('.visual-block-actions, .visual-code-fence-open, .visual-code-toolbar'))) return
    selectingPointerRef.current = true
    pendingSelectionTargetRef.current = null
  }

  const handleContentPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !selectingPointerRef.current) return
    selectingPointerRef.current = false
    window.requestAnimationFrame(() => publishCurrentSelection())
  }

  const handleContentPointerCancel = () => {
    selectingPointerRef.current = false
    pendingSelectionTargetRef.current = null
  }

  useEffect(() => {
    const handleSelectionChange = () => {
      const browserSelection = window.getSelection()
      if (!browserSelection || browserSelection.isCollapsed || !browserSelection.rangeCount) {
        pendingSelectionTargetRef.current = null
        if (!selectingPointerRef.current) onSelectionChangeRef.current?.(null)
        return
      }
      const range = browserSelection.getRangeAt(0).cloneRange()
      const element = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement
      const rect = range.getBoundingClientRect()
      const target = buildSelectionTarget(range, element, rect.left, rect.top)
      pendingSelectionTargetRef.current = target
      if (!selectingPointerRef.current) publishSelectionTarget(target)
    }
    document.addEventListener('selectionchange', handleSelectionChange)
    return () => document.removeEventListener('selectionchange', handleSelectionChange)
  }, [getInstance, loading])

  const handleContentContextMenu = () => {
    // Keep the browser's native copy/paste/context menu available on desktop.
  }

  const runBlockAction = (action: VisualBlockAction) => {
    const active = activeBlock
    const editor = getInstance()
    if (!active || active.position < 0 || !editor) return

    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const node = view.state.doc.nodeAt(active.position)
      if (!node) return
      const replaceListItemWithBlock = (targetBlock: ProseNode) => {
        if (node.type.name !== 'list_item') return false
        const inside = view.state.doc.resolve(active.position + 1)
        let listDepth = -1
        let listNode: ProseNode | null = null
        for (let depth = inside.depth; depth > 0; depth -= 1) {
          const parent = inside.node(depth)
          if (parent.type.name === 'bullet_list' || parent.type.name === 'ordered_list') {
            listDepth = depth
            listNode = parent
            break
          }
        }
        if (listDepth < 0 || !listNode) return false
        const itemIndex = inside.index(listDepth)
        const beforeItems = listNode.content.content.slice(0, itemIndex)
        const afterItems = listNode.content.content.slice(itemIndex + 1)
        const replacement: ProseNode[] = []
        if (beforeItems.length) replacement.push(listNode.type.create(listNode.attrs, Fragment.fromArray(beforeItems)))
        replacement.push(targetBlock)
        if (afterItems.length) {
          const afterAttrs = listNode.type.name === 'ordered_list'
            ? { ...listNode.attrs, order: (listNode.attrs.order || 1) + itemIndex + 1 }
            : listNode.attrs
          replacement.push(listNode.type.create(afterAttrs, Fragment.fromArray(afterItems)))
        }
        view.dispatch(view.state.tr.replaceWith(inside.before(listDepth), inside.before(listDepth) + listNode.nodeSize, Fragment.fromArray(replacement)).scrollIntoView())
        return true
      }

      if (action === 'table-add-row' || action === 'table-add-column' || action === 'table-delete-row' || action === 'table-delete-column') {
        if (!isInTable(view.state)) return
        if (action === 'table-add-row') {
          const rect = selectedRect(view.state)
          view.dispatch(addRowWithAlignment(ctx, view.state.tr, rect, rect.bottom).scrollIntoView())
        } else if (action === 'table-add-column') {
          addColumnAfter(view.state, (transaction) => view.dispatch(transaction.scrollIntoView()))
        } else if (action === 'table-delete-row') {
          deleteRow(view.state, (transaction) => view.dispatch(transaction.scrollIntoView()))
        } else {
          deleteColumn(view.state, (transaction) => view.dispatch(transaction.scrollIntoView()))
        }
        return
      }

      if (action === 'duplicate') {
        view.dispatch(view.state.tr.insert(active.position + node.nodeSize, node.copy(node.content)).scrollIntoView())
        return
      }
      if (action === 'delete') {
        view.dispatch(view.state.tr.delete(active.position, active.position + node.nodeSize).scrollIntoView())
        return
      }

      if (action.kind === 'heading' || action.kind === 'math' || action.kind === 'code' || action.kind === 'blockquote') {
        const converted = visualTextBlockForConversion(node, action, view.state.schema)
        if (node.type.name === 'list_item') {
          if (converted) replaceListItemWithBlock(converted)
          return
        }
        if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
          const convertedBlocks = visualBlocksForListConversion(node, action, view.state.schema)
          if (convertedBlocks.length) view.dispatch(view.state.tr.replaceWith(active.position, active.position + node.nodeSize, Fragment.fromArray(convertedBlocks)).scrollIntoView())
          return
        }
        if (action.kind === 'blockquote' && node.type.name === 'blockquote') return
        if (converted) view.dispatch(view.state.tr.replaceWith(active.position, active.position + node.nodeSize, converted).scrollIntoView())
        return
      }

      if (action.kind === 'bullet-list' || action.kind === 'ordered-list' || action.kind === 'task') {
        if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
          const list = visualListWithKind(node, action, view.state.schema)
          if (list) view.dispatch(view.state.tr.replaceWith(active.position, active.position + node.nodeSize, list).scrollIntoView())
          return
        }

        if (node.type.name === 'list_item') {
          const listItemType = view.state.schema.nodes.list_item
          if (!listItemType) return
          const inside = view.state.doc.resolve(active.position + 1)
          let listPosition = -1
          let listNode: ProseNode | null = null
          for (let depth = inside.depth; depth > 0; depth -= 1) {
            const parent = inside.node(depth)
            if (parent.type.name === 'bullet_list' || parent.type.name === 'ordered_list') {
              listPosition = inside.before(depth)
              listNode = parent
              break
            }
          }
          if (!listNode || listPosition < 0) return
          const targetListType = action.kind === 'ordered-list' ? view.state.schema.nodes.ordered_list : view.state.schema.nodes.bullet_list
          if (!targetListType) return
          const listAttrs = action.kind === 'ordered-list' ? { order: listNode.attrs.order || 1 } : visualNodeDefaults(targetListType)
          const nextItemAttrs = {
            ...node.attrs,
            label: action.kind === 'ordered-list' ? '1' : '•',
            listType: action.kind === 'ordered-list' ? 'ordered' : 'bullet',
            checked: action.kind === 'task' ? false : null,
          }
          let transaction = view.state.tr
          transaction = transaction.setNodeMarkup(listPosition, targetListType, listAttrs)
          transaction = transaction.setNodeMarkup(active.position, listItemType, nextItemAttrs)
          view.dispatch(transaction.scrollIntoView())
          return
        }

        const list = visualListFromNode(node, action, view.state.schema)
        if (list) view.dispatch(view.state.tr.replaceWith(active.position, active.position + node.nodeSize, list).scrollIntoView())
      }
    })

    if (action === 'delete') {
      activeBlockElementRef.current = null
      setActiveBlock(null)
      setBlockMenuOpen(false)
    } else if (typeof action === 'object') {
      setActiveBlock((current) => current ? { ...current, kind: action.kind, level: action.kind === 'heading' ? action.level : undefined, listType: action.kind === 'ordered-list' ? 'ordered' : action.kind === 'bullet-list' || action.kind === 'task' ? 'bullet' : current.listType } : current)
      setConversionMenuOpen(false)
    }
  }

  runBlockActionRef.current = runBlockAction

  const syntaxColors = markdownThemePalette[theme]
  const editorStyle = {
    '--visual-syntax-keyword': syntaxColors.keyword,
    '--visual-syntax-type': syntaxColors.heading,
    '--visual-syntax-value': syntaxColors.code,
    '--visual-syntax-title': syntaxColors.link,
    '--visual-syntax-comment': syntaxColors.quote,
    '--visual-editor-font-size': `${fontSize}px`,
    '--visual-editor-font-family': fontFamily,
    '--visual-editor-font-weight': fontWeight,
  } as CSSProperties
  const currentParts = splitMarkdown(value)
  const blockOptions: BlockOption[] = [
    { kind: 'heading', level: 1, label: t('标题 1'), icon: 'H1', shortcutId: 'heading1' },
    { kind: 'heading', level: 2, label: t('标题 2'), icon: 'H2', shortcutId: 'heading2' },
    { kind: 'heading', level: 3, label: t('标题 3'), icon: 'H3', shortcutId: 'heading3' },
    { kind: 'heading', level: 4, label: t('标题 4'), icon: 'H4', shortcutId: 'heading4' },
    { kind: 'heading', level: 5, label: t('标题 5'), icon: 'H5', shortcutId: 'heading5' },
    { kind: 'heading', level: 6, label: t('标题 6'), icon: 'H6', shortcutId: 'heading6' },
    { kind: 'math', label: t('数学公式'), icon: '∑', shortcutId: 'mathBlock' },
    { kind: 'code', label: t('代码块'), icon: '</>', shortcutId: 'codeBlock' },
    { kind: 'blockquote', label: t('引用块'), icon: '❝', shortcutId: 'quoteBlock' },
    { kind: 'ordered-list', label: t('有序列表'), icon: '1.', shortcutId: 'orderedList' },
    { kind: 'bullet-list', label: t('无序列表'), icon: '•', shortcutId: 'bulletList' },
    { kind: 'task', label: t('任务列表'), icon: '☑', shortcutId: 'taskList' },
  ]
  const activeBlockOptions = activeBlock?.kind === 'table'
    ? []
    : blockOptions
  const blockHandleLabel = !activeBlock
    ? ''
    : activeBlock.kind === 'heading'
      ? `H${activeBlock.level}`
      : activeBlock.kind === 'code'
        ? '</>'
      : activeBlock.kind === 'math'
        ? '∑'
        : activeBlock.kind === 'blockquote'
          ? '❝'
          : activeBlock.kind === 'ordered-list' || (activeBlock.kind === 'list-item' && activeBlock.listType === 'ordered')
            ? '1.'
            : activeBlock.kind === 'bullet-list' || activeBlock.kind === 'list-item'
              ? '•'
              : activeBlock.kind === 'task'
                ? '☐'
                : activeBlock.kind === 'table'
                  ? '▦'
                  : activeBlock.kind === 'horizontal-rule'
                    ? '—'
                    : '¶'
  const blockHandleText = !activeBlock
    ? ''
      : activeBlock.kind === 'heading'
        ? t(`标题 ${activeBlock.level}`)
      : activeBlock.kind === 'code'
        ? t('代码')
        : activeBlock.kind === 'math'
          ? t('数学公式')
        : activeBlock.kind === 'blockquote'
          ? t('引用')
          : activeBlock.kind === 'ordered-list' || (activeBlock.kind === 'list-item' && activeBlock.listType === 'ordered')
            ? t('有序列表')
            : activeBlock.kind === 'bullet-list' || activeBlock.kind === 'list-item'
              ? t('无序列表')
              : activeBlock.kind === 'task'
                ? t('待办事项')
                : activeBlock.kind === 'table'
                  ? t('表格')
                  : activeBlock.kind === 'horizontal-rule'
                    ? t('分隔线')
                    : t('段落')
  const isActiveBlockOption = (option: BlockOption) => {
    if (!activeBlock) return false
    return option.kind === 'heading'
      ? activeBlock.kind === 'heading' && activeBlock.level === option.level
      : option.kind === 'ordered-list'
        ? activeBlock.kind === 'ordered-list' || (activeBlock.kind === 'list-item' && activeBlock.listType === 'ordered')
        : option.kind === 'bullet-list'
          ? activeBlock.kind === 'bullet-list' || (activeBlock.kind === 'list-item' && activeBlock.listType === 'bullet')
          : activeBlock.kind === option.kind
  }

  return <div className={`visual-markdown-editor ${dark ? 'dark' : ''}${activeBlock ? ' has-active-heading' : ''}`} style={editorStyle}>
      <div className="visual-markdown-scroll">
      <div className="visual-markdown-surface">
        {currentParts.frontmatter && <section className="visual-frontmatter">
          <div className="visual-frontmatter-header">
            <span>{t('文档元数据')}</span>
          </div>
          <textarea ref={frontmatterRef} aria-label={t('YAML 文档元数据')} value={currentParts.frontmatter} onChange={(event) => handleFrontmatterChange(event.target.value)} spellCheck={false} />
        </section>}
        <div ref={contentRef} className="visual-markdown-content" aria-label={t('视觉 Markdown 编辑器')} onPointerDown={handleContentPointerDown} onPointerUp={handleContentPointerUp} onPointerCancel={handleContentPointerCancel} onClick={handleContentClick} onContextMenu={handleContentContextMenu}>
          {activeBlock && <div className={`visual-block-actions${blockMenuOpen ? ' expanded' : ''}`} style={{ top: activeBlock.top, left: activeBlock.left, '--visual-block-handle-size': `${activeBlock.handleSize}px` } as CSSProperties} onPointerDown={(event) => event.stopPropagation()}>
            <button type="button" className="visual-block-type-trigger" aria-label={t('区块类型')} title={`${blockHandleLabel} · ${t('区块类型')}`} aria-expanded={blockMenuOpen} onClick={() => { setBlockMenuOpen((open) => !open); setConversionMenuOpen(false) }}><span className="visual-block-handle-dots" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <i key={index} />)}</span><b className="visually-hidden">{blockHandleLabel}</b></button>
            {blockMenuOpen && <>
              <div className="visual-block-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => runBlockAction('duplicate')}><span>▣</span>{t('创建副本')}</button>
              {activeBlockOptions.length > 0 && <button type="button" role="menuitem" onClick={() => setConversionMenuOpen((open) => !open)}><span>¶</span>{t('转换为')}<b>›</b></button>}
              {activeBlock.kind === 'table' && <>
                <button type="button" role="menuitem" onClick={() => runBlockAction('table-add-row')}><span>＋</span>{t('新增行')}</button>
                <button type="button" role="menuitem" onClick={() => runBlockAction('table-add-column')}><span>＋</span>{t('新增列')}</button>
                <button type="button" role="menuitem" onClick={() => runBlockAction('table-delete-row')}><span>−</span>{t('删除行')}</button>
                <button type="button" role="menuitem" onClick={() => runBlockAction('table-delete-column')}><span>−</span>{t('删除列')}</button>
              </>}
              <button type="button" role="menuitem" className="danger" onClick={() => runBlockAction('delete')}><span>♜</span>{t('删除')}</button>
              {conversionMenuOpen && <div className="visual-block-conversion-menu" role="menu">
                {activeBlockOptions.map((option) => <button type="button" role="menuitem" className={isActiveBlockOption(option) ? 'active' : ''} key={`${option.kind}-${option.kind === 'heading' ? option.level : ''}`} onClick={() => runBlockAction(option)}><span>{option.icon}</span><em>{option.label}</em><kbd>{blockShortcutLabels[option.shortcutId] || t('已禁用')}</kbd></button>)}
              </div>}
              </div>
            </>}
          </div>}
          <Milkdown />
        </div>
        {loading && <div className="visual-markdown-loading">{t('正在加载视觉编辑器…')}</div>}
      </div>
    </div>
        {activeBlock && <div className="visual-mobile-block-toolbar" role="toolbar" aria-label={t('区块操作')} onPointerDown={(event) => event.stopPropagation()}>
      <div className="visual-mobile-block-toolbar-row">
        <button type="button" className="visual-mobile-heading-trigger" aria-label={`${t('转换为')} ${blockHandleText}`} aria-expanded={conversionMenuOpen} disabled={activeBlockOptions.length === 0} onClick={() => { setConversionMenuOpen((open) => !open); setBlockMenuOpen(false) }}><span aria-hidden="true">{blockHandleLabel}</span><em>{blockHandleText}</em></button>
        <button type="button" onClick={() => runBlockAction('duplicate')}><span>▣</span><em>{t('创建副本')}</em></button>
        {activeBlock.kind === 'table' && <>
          <button type="button" onClick={() => runBlockAction('table-add-row')}><span>＋</span><em>{t('新增行')}</em></button>
          <button type="button" onClick={() => runBlockAction('table-add-column')}><span>＋</span><em>{t('新增列')}</em></button>
          <button type="button" onClick={() => runBlockAction('table-delete-row')}><span>−</span><em>{t('删除行')}</em></button>
          <button type="button" onClick={() => runBlockAction('table-delete-column')}><span>−</span><em>{t('删除列')}</em></button>
        </>}
        <button type="button" className="danger" onClick={() => runBlockAction('delete')}><span>♜</span><em>{t('删除')}</em></button>
      </div>
      {conversionMenuOpen && <div className="visual-mobile-block-conversion-menu" role="menu">
         {activeBlockOptions.map((option) => <button type="button" role="menuitem" className={isActiveBlockOption(option) ? 'active' : ''} key={`${option.kind}-${option.kind === 'heading' ? option.level : ''}`} onClick={() => runBlockAction(option)}><span>{option.icon}</span><em>{option.label}</em><kbd>{blockShortcutLabels[option.shortcutId] || t('已禁用')}</kbd></button>)}
      </div>}
    </div>}
  </div>
})

const VisualMarkdownEditor = forwardRef<VisualMarkdownEditorHandle, VisualMarkdownEditorProps>(function VisualMarkdownEditor(props, ref) {
  return <MilkdownProvider><VisualMarkdownEditorInner ref={ref} {...props} /></MilkdownProvider>
})

export default VisualMarkdownEditor
