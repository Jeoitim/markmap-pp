import DOMPurify from 'dompurify'
import { Transformer } from 'markmap-plus'
import type { IMarkmapJSONOptions } from 'markmap-plus'
import {
  foldLevelToExpandLevel,
  normalizeColorScheme,
  normalizeLayout,
  normalizeNodeStyle,
  type IMarkmapColorScheme,
  type IMarkmapLayout,
  type IMarkmapNodeStyle,
} from 'markmap-view-plus'

export const MARKMAP_PREVIEW_ID = 'markmap-preview'

export type CodeOptions = Partial<IMarkmapJSONOptions> & {
  font?: string
  fontFamily?: string
  fontSize?: number | string
  fontWeight?: number | string
  showGrid?: boolean
  layout?: IMarkmapLayout
  theme?: IMarkmapNodeStyle | 'card'
  nodeStyle?: IMarkmapNodeStyle | 'card'
  foldLevel?: number
  colorScheme?: IMarkmapColorScheme
}

export interface CodeFontOptions {
  shorthand?: string
  family?: string
  size?: string
  weight?: string
  controlsFamily: boolean
  controlsSize: boolean
  controlsWeight: boolean
}

export interface DocumentRenderConfig {
  root: ReturnType<Transformer['transform']>['root']
  jsonOptions: CodeOptions
  optionKeys: string[]
  style: string
  colorFreezeLevel?: number
  showGrid?: boolean
  layout?: IMarkmapLayout
  theme?: IMarkmapNodeStyle
  colorScheme?: IMarkmapColorScheme
  foldLevel?: number
  font: CodeFontOptions
}

const NUMERIC_OPTION_KEYS = [
  'duration',
  'maxWidth',
  'initialExpandLevel',
  'foldLevel',
  'colorFreezeLevel',
  'paddingX',
  'spacingHorizontal',
  'spacingVertical',
  'nodeMinHeight',
  'fitRatio',
  'maxInitialScale',
] as const

const INTERNAL_OPTION_KEYS = new Set(['htmlParser', 'extraCss', 'extraJs'])

export function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

export function cssDeclaration(style: string, property: string) {
  const expression = new RegExp(`(?:^|[;{\\s])${property}\\s*:\\s*([^;}]+)`, 'gi')
  return Array.from(style.matchAll(expression)).at(-1)?.[1]?.trim()
}

export function cssLength(value: unknown) {
  if (typeof value === 'number') return `${value}px`
  if (typeof value === 'string' && value.trim()) {
    return /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? `${value.trim()}px` : value.trim()
  }
}

function normalizeStringArray(value: unknown): string[] | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? [trimmed] : undefined
  }
  if (Array.isArray(value)) {
    const filtered = value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    return filtered.length ? filtered : undefined
  }
  return undefined
}

function normalizeFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function normalizeOptionBlock(raw: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...raw }

  if ('color' in raw) {
    const colors = normalizeStringArray(raw.color)
    if (colors) normalized.color = colors
    else delete normalized.color
  }

  for (const key of NUMERIC_OPTION_KEYS) {
    if (key in raw) {
      const num = normalizeFiniteNumber(raw[key])
      if (num !== undefined) normalized[key] = num
      else delete normalized[key]
    }
  }

  if ('layout' in raw && raw.layout !== undefined && raw.layout !== null) {
    normalized.layout = normalizeLayout(raw.layout) ?? 'tree'
  }

  if ('theme' in raw || 'nodeStyle' in raw) {
    const rawTheme = raw.theme !== undefined ? raw.theme : raw.nodeStyle
    const theme = normalizeNodeStyle(rawTheme)
    if (theme) normalized.theme = theme
    else delete normalized.theme
  }

  if ('colorScheme' in raw) {
    const scheme = normalizeColorScheme(raw.colorScheme)
    if (scheme) normalized.colorScheme = scheme
    else delete normalized.colorScheme
  }

  return normalized
}

/**
 * Resolves `markmap:` and `options:` frontmatter blocks (`options:` overrides
 * `markmap:`), handling Markmap 1.x aliases (`card -> cards`, `foldLevel ->
 * initialExpandLevel`, `layout` safe fallback to `'tree'`, `colorScheme`).
 */
export function resolveFrontmatterOptions(frontmatterValue: unknown) {
  const frontmatter = recordValue(frontmatterValue)
  const rawMarkmap = recordValue(frontmatter.markmap)
  const rawOptions = recordValue(frontmatter.options)

  const normMarkmap = normalizeOptionBlock(rawMarkmap)
  const normOptions = normalizeOptionBlock(rawOptions)
  const merged = { ...normMarkmap, ...normOptions } as CodeOptions

  // Preserve block precedence for foldLevel vs initialExpandLevel:
  // if `options:` explicitly sets foldLevel, it overrides `markmap:.initialExpandLevel`,
  // and vice versa. Within the same block, `foldLevel` converts 0-based -> 1-based.
  const markmapHasFold = normMarkmap.foldLevel !== undefined
  const markmapHasExpand = normMarkmap.initialExpandLevel !== undefined
  const optionsHasFold = normOptions.foldLevel !== undefined
  const optionsHasExpand = normOptions.initialExpandLevel !== undefined

  let effectiveFoldLevel: number | undefined
  if (optionsHasFold) {
    effectiveFoldLevel = normOptions.foldLevel as number
    merged.initialExpandLevel = foldLevelToExpandLevel(effectiveFoldLevel)
  } else if (optionsHasExpand) {
    merged.initialExpandLevel = normOptions.initialExpandLevel as number
  } else if (markmapHasFold && !markmapHasExpand) {
    effectiveFoldLevel = normMarkmap.foldLevel as number
    merged.initialExpandLevel = foldLevelToExpandLevel(effectiveFoldLevel)
  } else if (markmapHasExpand) {
    merged.initialExpandLevel = normMarkmap.initialExpandLevel as number
  }

  const rawLayoutPresent =
    (rawOptions.layout !== undefined && rawOptions.layout !== null) ||
    (rawMarkmap.layout !== undefined && rawMarkmap.layout !== null)
  const layout: IMarkmapLayout | undefined = rawLayoutPresent
    ? (normalizeLayout(merged.layout) ?? 'tree')
    : undefined

  const theme: IMarkmapNodeStyle | undefined = normalizeNodeStyle(merged.theme ?? merged.nodeStyle)
  const colorScheme: IMarkmapColorScheme | undefined = normalizeColorScheme(merged.colorScheme)
  const parsedColorFreezeLevel = normalizeFiniteNumber(merged.colorFreezeLevel)

  const rawStyle = typeof frontmatter.style === 'string' ? frontmatter.style : ''
  const style = rawStyle.replaceAll('${id}', MARKMAP_PREVIEW_ID)
  const shorthand = typeof merged.font === 'string'
    ? merged.font.trim()
    : cssDeclaration(style, '--markmap-font') || cssDeclaration(style, 'font')
  const family = typeof merged.fontFamily === 'string'
    ? merged.fontFamily.trim()
    : cssDeclaration(style, 'font-family')
  const size = cssLength(merged.fontSize) || cssDeclaration(style, 'font-size')
  const weight = merged.fontWeight == null ? cssDeclaration(style, 'font-weight') : String(merged.fontWeight)

  const optionKeys = Array.from(new Set([
    ...Object.keys(rawMarkmap),
    ...Object.keys(rawOptions),
  ])).filter((key) => !INTERNAL_OPTION_KEYS.has(key))

  return {
    jsonOptions: merged,
    optionKeys,
    style,
    colorFreezeLevel: parsedColorFreezeLevel,
    showGrid: typeof merged.showGrid === 'boolean' ? merged.showGrid : undefined,
    layout,
    theme,
    colorScheme,
    foldLevel: effectiveFoldLevel,
    font: {
      shorthand,
      family,
      size,
      weight,
      controlsFamily: Boolean(shorthand || family),
      controlsSize: Boolean(shorthand || size),
      controlsWeight: Boolean(shorthand || weight),
    },
  }
}

export function buildDocumentRenderConfig(
  markdown: string,
  transformer: Transformer,
  sanitizeHtml: (html: string) => string = (html) => (
    typeof DOMPurify?.sanitize === 'function' ? DOMPurify.sanitize(html) : html
  ),
): DocumentRenderConfig {
  const transformed = transformer.transform(markdown)
  const sanitizeNode = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    const node = value as { content?: unknown; children?: unknown[] }
    if (typeof node.content === 'string') node.content = sanitizeHtml(node.content)
    node.children?.forEach(sanitizeNode)
  }
  sanitizeNode(transformed.root)
  const resolved = resolveFrontmatterOptions(transformed.frontmatter)
  return {
    root: transformed.root,
    ...resolved,
  }
}

/**
 * Migrates legacy boolean `markmapEnhancedTheme` localStorage preferences into
 * the orthogonal three-way `markmapNodeStyle` setting.
 */
export function migrateMarkmapNodeStyle(stored: {
  markmapNodeStyle?: unknown
  markmapEnhancedTheme?: unknown
}): IMarkmapNodeStyle {
  const direct = normalizeNodeStyle(stored.markmapNodeStyle)
  if (direct) return direct
  if (typeof stored.markmapEnhancedTheme === 'boolean') {
    return stored.markmapEnhancedTheme ? 'cards' : 'classic'
  }
  return 'cards'
}
