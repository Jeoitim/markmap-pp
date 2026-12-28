import type { IMarkmapOptions } from 'markmap-view-plus'
import type { MarkdownThemeKey } from './markdown-theme'
import { mixHex, resolvedPalette } from './mermaid-enhanced-theme'

interface EnhancedMarkmapThemeOptions {
  themeKey: MarkdownThemeKey
  backgroundColor: string
  textColor: string
  branchColor: IMarkmapOptions['color']
  preserveDocumentColors?: boolean
}

function depthAmount(depth: number, dark: boolean) {
  if (depth <= 1) return dark ? .34 : .24
  if (depth === 2) return dark ? .27 : .19
  return dark ? .22 : .14
}

/**
 * Builds the themed SVG-card options consumed by markmap-view-plus. Keeping
 * this behind one function also leaves room for future mind-map style presets.
 */
export function createEnhancedMarkmapOptions(options: EnhancedMarkmapThemeOptions): Partial<IMarkmapOptions> {
  const palette = resolvedPalette(options.themeKey, options.backgroundColor)
  const branchColor = options.branchColor
  const nodeAccent = (node: Parameters<IMarkmapOptions['color']>[0]) => {
    if (options.preserveDocumentColors) return branchColor(node)
    if (node.state.depth <= 1) return palette.accents[4]
    return branchColor(node)
  }
  return {
    nodeStyle: 'cards',
    nodeFill: (node) => mixHex(palette.background, nodeAccent(node), depthAmount(node.state.depth, palette.dark)),
    nodeBorder: (node) => mixHex(nodeAccent(node), options.textColor, palette.dark ? .18 : .08),
    nodeBorderWidth: (node) => node.state.depth <= 1 ? 1.8 : 1.25,
    nodeRadius: (node) => node.state.depth <= 1 ? 9 : 7,
    paddingX: 12,
    spacingHorizontal: 68,
    spacingVertical: 10,
    lineWidth: (node) => node.state.depth <= 2 ? 2 : 1.45,
  }
}

/** Recolors an already-rendered clone for a different export theme. */
export function postprocessEnhancedMarkmapSvg(root: ParentNode, options: Omit<EnhancedMarkmapThemeOptions, 'branchColor'>) {
  const palette = resolvedPalette(options.themeKey, options.backgroundColor)
  root.querySelectorAll<SVGRectElement>('.markmap-node-card').forEach((card) => {
    const depth = Number(card.getAttribute('data-depth') || 1)
    const node = card.closest<SVGGElement>('g.markmap-node')
    const branch = card.getAttribute('data-accent')
      || node?.querySelector<SVGCircleElement>(':scope > circle')?.getAttribute('stroke')
      || palette.accents[(Math.max(1, depth) - 1) % palette.accents.length]
    const accent = depth <= 1 && !options.preserveDocumentColors ? palette.accents[4] : branch
    card.setAttribute('fill', mixHex(palette.background, accent, depthAmount(depth, palette.dark)))
    card.setAttribute('stroke', mixHex(accent, options.textColor, palette.dark ? .18 : .08))
  })
}
