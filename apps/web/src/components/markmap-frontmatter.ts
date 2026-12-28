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

export type FrontmatterEditableKey =
  | 'layout'
  | 'theme'
  | 'colorFreezeLevel'
  | 'showGrid'
  | 'fontFamily'
  | 'fontSize'
  | 'fontWeight'
  | 'colorScheme'
  | 'foldLevel'

const FRONTMATTER_KEY_ALIASES: Partial<Record<FrontmatterEditableKey, readonly string[]>> = {
  theme: ['nodeStyle'],
  fontFamily: ['font'],
  fontSize: ['font'],
  fontWeight: ['font'],
  foldLevel: ['initialExpandLevel'],
}

function formatYamlScalar(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0'
  if (/^[a-zA-Z0-9_-]+$/.test(value)) return value
  return JSON.stringify(value)
}

interface TopLevelBlock {
  name: 'options' | 'markmap'
  headerIndex: number
  endIndex: number
  inlineEmpty: boolean
  indent: string
}

function findTopLevelBlock(lines: string[], name: 'options' | 'markmap'): TopLevelBlock | null {
  const headerRe = new RegExp(`^${name}\\s*:\\s*(\\{\\s*\\})?\\s*(?:#.*)?$`)
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(headerRe)
    if (!match) continue
    const inlineEmpty = Boolean(match[1])
    let endIndex = i + 1
    let indent = '  '
    if (!inlineEmpty) {
      let foundChild = false
      while (endIndex < lines.length) {
        const line = lines[endIndex]
        if (!line.trim() || /^\s*#/.test(line)) {
          endIndex += 1
          continue
        }
        const leadMatch = line.match(/^([ \t]+)/)
        if (!leadMatch) break
        if (!foundChild) {
          indent = leadMatch[1]
          foundChild = true
        }
        endIndex += 1
      }
      // Trim trailing blank lines from the block range so new keys sit tightly inside the block.
      while (endIndex > i + 1 && !lines[endIndex - 1].trim()) {
        endIndex -= 1
      }
    }
    return { name, headerIndex: i, endIndex, inlineEmpty, indent }
  }
  return null
}

function blockContainsKey(lines: string[], block: TopLevelBlock | null, key: string): boolean {
  if (!block || block.inlineEmpty) return false
  const keyRe = new RegExp(`^\\s+${key}\\s*:`)
  for (let i = block.headerIndex + 1; i < block.endIndex; i += 1) {
    if (keyRe.test(lines[i])) return true
  }
  return false
}

function stripConflictingFontFromStyle(lines: string[], key: FrontmatterEditableKey): string[] {
  if (key !== 'fontFamily' && key !== 'fontSize' && key !== 'fontWeight') return lines
  const propMap: Record<'fontFamily' | 'fontSize' | 'fontWeight', string> = {
    fontFamily: 'font-family',
    fontSize: 'font-size',
    fontWeight: 'font-weight',
  }
  const targetProp = propMap[key]
  let inStyle = false
  return lines.map((line) => {
    if (/^style\s*:\s*/.test(line)) {
      inStyle = true
      return line
    }
    if (inStyle && line.trim() && !/^[ \t]/.test(line)) {
      inStyle = false
    }
    if (!inStyle) return line
    let next = line.replace(/(?:--markmap-font|font)\s*:\s*[^;}]+;?\s*/gi, '')
    const specificRe = new RegExp(`${targetProp}\\s*:\\s*[^;}]+;?\\s*`, 'gi')
    next = next.replace(specificRe, '')
    return next
  })
}

function upsertKeyInBlock(
  lines: string[],
  block: TopLevelBlock,
  key: FrontmatterEditableKey,
  formattedValue: string,
): string[] {
  const next = [...lines]
  const entry = `${block.indent}${key}: ${formattedValue}`
  if (block.inlineEmpty) {
    next[block.headerIndex] = `${block.name}:`
    next.splice(block.headerIndex + 1, 0, entry)
    return next
  }

  const keyRe = new RegExp(`^([ \\t]+)${key}\\s*:.*$`)
  const nodeStyleRe = /^([ \t]+)nodeStyle\s*:.*$/
  const fontShorthandRe = /^[ \t]+font\s*:.*$/
  const expandRe = /^[ \t]+initialExpandLevel\s*:.*$/

  let replaced = false
  for (let i = block.headerIndex + 1; i < block.endIndex; i += 1) {
    const line = next[i]
    const match = line.match(keyRe)
    if (match) {
      next[i] = `${match[1]}${key}: ${formattedValue}`
      replaced = true
      break
    }
    if (key === 'theme' && !replaced) {
      const aliasMatch = line.match(nodeStyleRe)
      if (aliasMatch) {
        next[i] = `${aliasMatch[1]}theme: ${formattedValue}`
        replaced = true
        break
      }
    }
  }

  if (!replaced) {
    next.splice(block.endIndex, 0, entry)
    block.endIndex += 1
  }

  // Remove conflicting shorthand/alias lines inside the same block so the updated key wins cleanly.
  if (key === 'fontFamily' || key === 'fontSize' || key === 'fontWeight') {
    for (let i = block.endIndex - 1; i > block.headerIndex; i -= 1) {
      if (fontShorthandRe.test(next[i])) next.splice(i, 1)
    }
  } else if (key === 'foldLevel') {
    for (let i = block.endIndex - 1; i > block.headerIndex; i -= 1) {
      if (expandRe.test(next[i])) next.splice(i, 1)
    }
  }

  return next
}

/**
 * Rewrites a single Frontmatter option inside `options:` or `markmap:` while
 * preserving existing comments, indentation, CRLF/LF endings, `style:` rules,
 * and Markdown body text.
 */
export function patchMarkdownFrontmatterOption(
  markdown: string,
  key: FrontmatterEditableKey,
  value: string | number | boolean,
): string {
  const formattedValue = formatYamlScalar(value)
  const fmMatch = markdown.match(/^---(\r?\n)([\s\S]*?)(\r?\n)---(?=\r?\n|$)/)
  if (!fmMatch) {
    const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
    return `---${eol}markmap:${eol}  ${key}: ${formattedValue}${eol}---${eol}${markdown}`
  }

  const eol = fmMatch[1]
  let lines = fmMatch[2].split(/\r?\n/)
  const optionsBlock = findTopLevelBlock(lines, 'options')
  const markmapBlock = findTopLevelBlock(lines, 'markmap')
  const aliases = FRONTMATTER_KEY_ALIASES[key] || []

  const optionsHasKey =
    blockContainsKey(lines, optionsBlock, key) ||
    aliases.some((alias) => blockContainsKey(lines, optionsBlock, alias))
  const markmapHasKey =
    blockContainsKey(lines, markmapBlock, key) ||
    aliases.some((alias) => blockContainsKey(lines, markmapBlock, alias))

  let target: TopLevelBlock | null = null
  if (optionsHasKey && optionsBlock) target = optionsBlock
  else if (markmapHasKey && markmapBlock) target = markmapBlock
  else if (optionsBlock) target = optionsBlock
  else if (markmapBlock) target = markmapBlock

  if (target) {
    lines = upsertKeyInBlock(lines, target, key, formattedValue)
  } else {
    if (lines.length && lines[lines.length - 1].trim()) {
      lines.push(`markmap:`, `  ${key}: ${formattedValue}`)
    } else {
      lines.push(`markmap:`, `  ${key}: ${formattedValue}`)
    }
  }

  lines = stripConflictingFontFromStyle(lines, key)
  const rebuilt = `---${eol}${lines.join(eol)}${fmMatch[3]}---`
  return rebuilt + markdown.slice(fmMatch[0].length)
}

/**
 * Updates `background-color` / `background` inside the `#${id}` / `#markmap-preview`
 * rule of frontmatter `style:` so canvas background controls stay editable.
 */
export function patchMarkdownFrontmatterStyleBackground(
  markdown: string,
  color: string,
): string {
  const fmMatch = markdown.match(/^---(\r?\n)([\s\S]*?)(\r?\n)---(?=\r?\n|$)/)
  if (!fmMatch) return markdown
  const rawFm = fmMatch[2]
  const ruleRe = /([^{}]*(?:#\$\{id\}|#markmap-preview)[^{}]*\{)([^{}]*)(\})/i
  const nextFm = rawFm.replace(ruleRe, (full, open: string, body: string, close: string) => {
    if (/background-color\s*:/i.test(body)) {
      return `${open}${body.replace(/background-color\s*:\s*[^;]+/i, `background-color: ${color}`)}${close}`
    }
    if (/background\s*:/i.test(body)) {
      return `${open}${body.replace(/background\s*:\s*[^;]+/i, `background: ${color}`)}${close}`
    }
    return full
  })
  if (nextFm === rawFm) return markdown
  return `---${fmMatch[1]}${nextFm}${fmMatch[3]}---${markdown.slice(fmMatch[0].length)}`
}
