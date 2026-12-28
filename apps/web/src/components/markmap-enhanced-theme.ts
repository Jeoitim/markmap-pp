import { defaultOptions, type IMarkmapNodeStyle, type IMarkmapOptions } from 'markmap-view-plus'
import type { MarkdownThemeKey } from './markdown-theme'
import { mixHex, resolvedPalette } from './mermaid-enhanced-theme'

export interface NodeStyleThemeOptions {
  nodeStyle: IMarkmapNodeStyle
  themeKey: MarkdownThemeKey
  backgroundColor: string
  textColor: string
  branchColor: IMarkmapOptions['color']
  preserveDocumentColors?: boolean
}

type EnhancedMarkmapThemeOptions = Omit<NodeStyleThemeOptions, 'nodeStyle'>

function cardFillAmount(depth: number, isLeaf: boolean, dark: boolean) {
  if (depth <= 1) return dark ? 0.36 : 0.24
  if (depth === 2) return dark ? 0.22 : 0.14
  if (depth === 3 && !isLeaf) return dark ? 0.13 : 0.075
  return dark ? 0.08 : 0.045
}

function cardBorderColor(
  background: string,
  accent: string,
  textColor: string,
  depth: number,
  isLeaf: boolean,
  dark: boolean,
) {
  if (depth <= 1) return mixHex(accent, textColor, dark ? 0.14 : 0.1)
  if (depth === 2) return mixHex(accent, textColor, dark ? 0.16 : 0.08)
  if (depth === 3 && !isLeaf) return mixHex(background, accent, dark ? 0.52 : 0.46)
  return mixHex(background, accent, dark ? 0.36 : 0.32)
}

function cardBorderWidth(depth: number, isLeaf: boolean) {
  if (depth <= 1) return 2
  if (depth === 2) return 1.5
  if (depth === 3 && !isLeaf) return 1.15
  return 1
}

function cardRadius(depth: number, isLeaf: boolean) {
  if (depth <= 1) return 10
  if (depth === 2) return 8
  if (depth === 3 && !isLeaf) return 7
  return 6
}

function softMinimalColor(background: string, accent: string, textColor: string, dark: boolean) {
  // Blend accent slightly toward the canvas foreground/background so connectors
  // stay calm and refined while preserving clear legibility on both light & dark themes.
  const softened = mixHex(accent, background, dark ? 0.14 : 0.18)
  return mixHex(softened, textColor, dark ? 0.12 : 0.1)
}

/**
 * Builds orthogonal node-style options (`classic`, `cards`, `minimal`)
 * layered on top of any of the 12 community color themes.
 */
export function createNodeStyleOptions(options: NodeStyleThemeOptions): Partial<IMarkmapOptions> {
  const { nodeStyle, branchColor, preserveDocumentColors } = options
  if (nodeStyle === 'classic') {
    return {
      nodeStyle: 'classic',
      nodeFill: () => 'transparent',
      nodeBorder: () => 'transparent',
      nodeBorderWidth: () => 0,
      nodeRadius: () => 0,
      paddingX: defaultOptions.paddingX,
      spacingHorizontal: defaultOptions.spacingHorizontal,
      spacingVertical: defaultOptions.spacingVertical,
      lineWidth: defaultOptions.lineWidth,
      color: branchColor,
    }
  }

  const palette = resolvedPalette(options.themeKey, options.backgroundColor)
  const nodeAccent = (node: Parameters<IMarkmapOptions['color']>[0]) => {
    if (preserveDocumentColors) return branchColor(node)
    if (node.state.depth <= 1) return palette.accents[4]
    return branchColor(node)
  }

  if (nodeStyle === 'minimal') {
    const minimalColor: IMarkmapOptions['color'] = preserveDocumentColors
      ? branchColor
      : (node) => softMinimalColor(palette.background, branchColor(node), options.textColor, palette.dark)
    return {
      nodeStyle: 'minimal',
      nodeFill: () => 'transparent',
      nodeBorder: () => 'transparent',
      nodeBorderWidth: () => 0,
      nodeRadius: () => 0,
      paddingX: 6,
      spacingHorizontal: 64,
      spacingVertical: 7,
      lineWidth: (node) => (node.state.depth <= 2 ? 1.35 : 1.05),
      color: minimalColor,
    }
  }

  // Polished 'cards' preset with strong visual hierarchy across Root / L1 / L2 / Leaf.
  return {
    nodeStyle: 'cards',
    nodeFill: (node) => {
      const isLeaf = !(node.children && node.children.length > 0)
      return mixHex(palette.background, nodeAccent(node), cardFillAmount(node.state.depth, isLeaf, palette.dark))
    },
    nodeBorder: (node) => {
      const isLeaf = !(node.children && node.children.length > 0)
      return cardBorderColor(palette.background, nodeAccent(node), options.textColor, node.state.depth, isLeaf, palette.dark)
    },
    nodeBorderWidth: (node) => {
      const isLeaf = !(node.children && node.children.length > 0)
      return cardBorderWidth(node.state.depth, isLeaf)
    },
    nodeRadius: (node) => {
      const isLeaf = !(node.children && node.children.length > 0)
      return cardRadius(node.state.depth, isLeaf)
    },
    paddingX: 10,
    spacingHorizontal: 68,
    spacingVertical: 10,
    lineWidth: (node) => (node.state.depth <= 2 ? 2.1 : node.state.depth === 3 ? 1.55 : 1.25),
    color: branchColor,
  }
}

/**
 * Legacy helper kept for backward compatibility; delegates to `createNodeStyleOptions`.
 */
export function createEnhancedMarkmapOptions(options: EnhancedMarkmapThemeOptions): Partial<IMarkmapOptions> {
  return createNodeStyleOptions({ ...options, nodeStyle: 'cards' })
}

/**
 * Recolors an already-rendered SVG clone for a different export theme/background,
 * matching live `cards` hierarchy or `minimal` softened strokes.
 */
export function postprocessNodeStyleSvg(
  root: ParentNode,
  options: Omit<NodeStyleThemeOptions, 'branchColor'>,
) {
  if (options.nodeStyle === 'classic') return
  const palette = resolvedPalette(options.themeKey, options.backgroundColor)

  if (options.nodeStyle === 'minimal') {
    if (options.preserveDocumentColors) return
    root.querySelectorAll<SVGPathElement>('path.markmap-link').forEach((link) => {
      const stroke = link.getAttribute('stroke')
      if (!stroke || stroke === 'none') return
      link.setAttribute('stroke', softMinimalColor(palette.background, stroke, options.textColor, palette.dark))
    })
    root.querySelectorAll<SVGCircleElement>('g.markmap-node > circle').forEach((circle) => {
      const stroke = circle.getAttribute('stroke')
      if (!stroke || stroke === 'none') return
      const softened = softMinimalColor(palette.background, stroke, options.textColor, palette.dark)
      circle.setAttribute('stroke', softened)
      const fill = circle.getAttribute('fill')
      if (fill && !fill.startsWith('var(')) {
        circle.setAttribute('fill', softened)
      }
    })
    return
  }

  root.querySelectorAll<SVGRectElement>('.markmap-node-card').forEach((card) => {
    const depth = Number(card.getAttribute('data-depth') || 1)
    const isLeaf = card.getAttribute('data-leaf') === 'true'
    const node = card.closest<SVGGElement>('g.markmap-node')
    const branch = card.getAttribute('data-accent')
      || node?.querySelector<SVGCircleElement>(':scope > circle')?.getAttribute('stroke')
      || palette.accents[(Math.max(1, depth) - 1) % palette.accents.length]
    const accent = depth <= 1 && !options.preserveDocumentColors ? palette.accents[4] : branch
    card.setAttribute('fill', mixHex(palette.background, accent, cardFillAmount(depth, isLeaf, palette.dark)))
    card.setAttribute('stroke', cardBorderColor(palette.background, accent, options.textColor, depth, isLeaf, palette.dark))
    card.setAttribute('stroke-width', String(cardBorderWidth(depth, isLeaf)))
    card.setAttribute('rx', String(cardRadius(depth, isLeaf)))
    card.setAttribute('ry', String(cardRadius(depth, isLeaf)))
  })
}

export function postprocessEnhancedMarkmapSvg(
  root: ParentNode,
  options: Omit<EnhancedMarkmapThemeOptions, 'branchColor'>,
) {
  postprocessNodeStyleSvg(root, { ...options, nodeStyle: 'cards' })
}
