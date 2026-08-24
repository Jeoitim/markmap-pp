import type { MarkdownThemeKey } from './markdown-theme'

interface MermaidThemePalette {
  background: string
  surface: string
  foreground: string
  muted: string
  accents: readonly [string, string, string, string, string, string]
  dark: boolean
}

export interface VerticalTimelineOptions {
  themeKey: MarkdownThemeKey
  enhancedTheme?: boolean
  dark?: boolean
  backgroundColor?: string
  width?: number
  fontFamily?: string
  fontSize?: number
  fontWeight?: number
}

// Each Markdown theme gets its own diagram accents. Fills and label colors are
// derived from these theme-specific choices so the diagrams stay coherent
// without copying one shared brand palette across every preset.
const mermaidThemePalettes: Record<MarkdownThemeKey, MermaidThemePalette> = {
  'github-light': { background: '#ffffff', surface: '#f6f8fa', foreground: '#1f2328', muted: '#57606a', accents: ['#0969da', '#1a7f37', '#bf8700', '#cf222e', '#8250df', '#1b7c83'], dark: false },
  'solarized-light': { background: '#fdf6e3', surface: '#eee8d5', foreground: '#586e75', muted: '#657b83', accents: ['#268bd2', '#859900', '#b58900', '#dc322f', '#6c71c4', '#2aa198'], dark: false },
  'gruvbox-light': { background: '#fbf1c7', surface: '#f2e5bc', foreground: '#3c3836', muted: '#665c54', accents: ['#076678', '#79740e', '#b57614', '#9d0006', '#8f3f71', '#427b58'], dark: false },
  'catppuccin-latte': { background: '#eff1f5', surface: '#e6e9ef', foreground: '#4c4f69', muted: '#6c6f85', accents: ['#1e66f5', '#40a02b', '#df8e1d', '#d20f39', '#8839ef', '#179299'], dark: false },
  'everforest-light': { background: '#fdf6e3', surface: '#e9dfc0', foreground: '#5c6a72', muted: '#829181', accents: ['#3a94c5', '#8da101', '#dfa000', '#f85552', '#df69ba', '#35a77c'], dark: false },
  'tokyonight-day': { background: '#e1e2e7', surface: '#d5d6db', foreground: '#3760bf', muted: '#6172b0', accents: ['#2e7de9', '#587539', '#8c6c3e', '#f52a65', '#9854f1', '#007197'], dark: false },
  everforest: { background: '#2d353b', surface: '#3d484d', foreground: '#d3c6aa', muted: '#9da9a0', accents: ['#7fbbb3', '#a7c080', '#dbbc7f', '#e67e80', '#d699b6', '#83c092'], dark: true },
  'gruvbox-dark': { background: '#282828', surface: '#3c3836', foreground: '#ebdbb2', muted: '#a89984', accents: ['#83a598', '#b8bb26', '#fabd2f', '#fb4934', '#d3869b', '#8ec07c'], dark: true },
  tokyonight: { background: '#1a1b26', surface: '#24283b', foreground: '#c0caf5', muted: '#9aa5ce', accents: ['#7aa2f7', '#9ece6a', '#e0af68', '#f7768e', '#bb9af7', '#7dcfff'], dark: true },
  'catppuccin-mocha': { background: '#1e1e2e', surface: '#313244', foreground: '#cdd6f4', muted: '#a6adc8', accents: ['#89b4fa', '#a6e3a1', '#f9e2af', '#f38ba8', '#cba6f7', '#94e2d5'], dark: true },
  nord: { background: '#2e3440', surface: '#434c5e', foreground: '#d8dee9', muted: '#aeb8c7', accents: ['#81a1c1', '#a3be8c', '#ebcb8b', '#bf616a', '#b48ead', '#88c0d0'], dark: true },
  dracula: { background: '#282a36', surface: '#44475a', foreground: '#f8f8f2', muted: '#b8b8c2', accents: ['#8be9fd', '#50fa7b', '#f1fa8c', '#ff5555', '#bd93f9', '#ff79c6'], dark: true },
}

const nativeTimelinePalettes: Record<'light' | 'dark', MermaidThemePalette> = {
  light: { background: '#ffffff', surface: '#f4f4f4', foreground: '#333333', muted: '#666666', accents: ['#9370db', '#4c9aff', '#5ca65c', '#d9a441', '#d96c75', '#778899'], dark: false },
  dark: { background: '#1f2028', surface: '#2b2d36', foreground: '#e8e8e8', muted: '#b0b0b0', accents: ['#b39ddb', '#82b1ff', '#8bc78b', '#e4be6a', '#e58b93', '#aab4be'], dark: true },
}

function hexChannels(color: string): [number, number, number] {
  const match = color.match(/^#([\da-f]{6})$/i)
  if (!match) return [0, 0, 0]
  return [Number.parseInt(match[1].slice(0, 2), 16), Number.parseInt(match[1].slice(2, 4), 16), Number.parseInt(match[1].slice(4, 6), 16)]
}

function mixHex(from: string, to: string, amount: number) {
  const first = hexChannels(from)
  const second = hexChannels(to)
  return `#${first.map((channel, index) => Math.round(channel + (second[index] - channel) * amount).toString(16).padStart(2, '0')).join('')}`
}

function resolvedPalette(themeKey: MarkdownThemeKey, backgroundColor?: string) {
  const base = mermaidThemePalettes[themeKey]
  const background = backgroundColor && /^#[\da-f]{6}$/i.test(backgroundColor) ? backgroundColor : base.background
  const fills = base.accents.map((accent) => mixHex(background, accent, base.dark ? .2 : .12))
  const labels = base.accents.map((accent) => mixHex(base.foreground, accent, base.dark ? .48 : .58))
  return { ...base, background, fills, labels }
}

function resolvedTimelinePalette(options: VerticalTimelineOptions) {
  if (options.enhancedTheme !== false) return resolvedPalette(options.themeKey, options.backgroundColor)
  const base = nativeTimelinePalettes[options.dark ? 'dark' : 'light']
  const background = options.backgroundColor && /^#[\da-f]{6}$/i.test(options.backgroundColor) ? options.backgroundColor : base.background
  return {
    ...base,
    background,
    fills: base.accents.map((accent) => mixHex(background, accent, base.dark ? .2 : .12)),
    labels: base.accents.map((accent) => mixHex(base.foreground, accent, base.dark ? .48 : .58)),
  }
}

export function createEnhancedMermaidConfig(themeKey: MarkdownThemeKey, options: { backgroundColor?: string; fontFamily?: string; fontSize?: number } = {}) {
  const palette = resolvedPalette(themeKey, options.backgroundColor)
  const [blue, green, amber, red, violet, cyan] = palette.accents
  const [blueFill, greenFill, amberFill, redFill, violetFill, cyanFill] = palette.fills
  const [blueText, greenText, amberText, redText, violetText, cyanText] = palette.labels
  const themeVariables: Record<string, string | boolean> = {
    darkMode: palette.dark,
    background: palette.background,
    primaryColor: blueFill, primaryBorderColor: blue, primaryTextColor: blueText,
    secondaryColor: violetFill, secondaryBorderColor: violet, secondaryTextColor: violetText,
    tertiaryColor: cyanFill, tertiaryBorderColor: cyan, tertiaryTextColor: cyanText,
    mainBkg: blueFill, nodeBorder: blue, nodeTextColor: blueText,
    lineColor: palette.muted, textColor: palette.foreground, titleColor: palette.foreground,
    edgeLabelBackground: palette.surface, clusterBkg: palette.surface, clusterBorder: mixHex(palette.surface, palette.muted, .42),
    errorBkgColor: redFill, errorTextColor: redText,
    noteBkgColor: amberFill, noteBorderColor: amber, noteTextColor: amberText,
    actorBkg: blueFill, actorBorder: blue, actorTextColor: blueText, actorLineColor: palette.muted,
    signalColor: palette.muted, signalTextColor: palette.foreground,
    labelBoxBkgColor: violetFill, labelBoxBorderColor: violet, labelTextColor: violetText, loopTextColor: violetText,
    activationBkgColor: cyanFill, activationBorderColor: cyan, sequenceNumberColor: palette.background,
    sectionBkgColor: palette.surface, altSectionBkgColor: palette.background, sectionBkgColor2: mixHex(palette.background, palette.surface, .6),
    taskBkgColor: blueFill, taskBorderColor: blue, taskTextColor: blueText, taskTextOutsideColor: palette.foreground,
    activeTaskBkgColor: amberFill, activeTaskBorderColor: amber,
    doneTaskBkgColor: greenFill, doneTaskBorderColor: green,
    critBkgColor: redFill, critBorderColor: red, gridColor: mixHex(palette.surface, palette.muted, .42), todayLineColor: red,
    git0: blue, git1: green, git2: amber, git3: red, git4: violet, git5: cyan, git6: blue, git7: green,
    commitLabelColor: palette.foreground, commitLabelBackground: palette.surface,
    tagLabelColor: blueText, tagLabelBackground: blueFill, tagLabelBorder: blue,
    pie1: blue, pie2: green, pie3: amber, pie4: red, pie5: violet, pie6: cyan, pie7: blueText, pie8: violetText,
    pieTitleTextColor: palette.foreground, pieSectionTextColor: palette.background, pieLegendTextColor: palette.foreground,
    pieStrokeColor: palette.background, pieStrokeWidth: '1px', pieOuterStrokeColor: palette.background, pieOuterStrokeWidth: '0px',
    attributeBackgroundColorOdd: palette.background, attributeBackgroundColorEven: palette.surface,
    fillType0: blueFill, fillType1: greenFill, fillType2: amberFill, fillType3: redFill,
    fillType4: violetFill, fillType5: cyanFill, fillType6: blueFill, fillType7: greenFill,
    quadrant1Fill: blueFill, quadrant2Fill: greenFill, quadrant3Fill: amberFill, quadrant4Fill: violetFill,
    quadrant1TextFill: blueText, quadrant2TextFill: greenText, quadrant3TextFill: amberText, quadrant4TextFill: violetText,
    quadrantPointFill: blue, quadrantPointTextFill: palette.foreground,
    quadrantXAxisTextFill: palette.muted, quadrantYAxisTextFill: palette.muted, quadrantTitleFill: palette.foreground,
    quadrantInternalBorderStrokeFill: mixHex(palette.surface, palette.muted, .45), quadrantExternalBorderStrokeFill: palette.muted,
    fontSize: `${options.fontSize || 14}px`,
  }
  for (let index = 0; index < 24; index += 1) {
    themeVariables[`cScale${index}`] = palette.fills[index % palette.fills.length]
    themeVariables[`cScaleLabel${index}`] = palette.labels[index % palette.labels.length]
    themeVariables[`cScaleInv${index}`] = palette.muted
  }
  return {
    startOnLoad: false,
    securityLevel: 'strict' as const,
    htmlLabels: false,
    theme: 'base' as const,
    themeVariables,
    flowchart: { padding: 22, nodeSpacing: 45, rankSpacing: 55, curve: 'basis' as const, htmlLabels: false },
    sequence: { mirrorActors: false, messageAlign: 'center' as const },
    gantt: { titleTopMargin: 25, barHeight: 24, barGap: 6 },
    mindmap: { padding: 14, useMaxWidth: false },
    fontFamily: options.fontFamily || '"PingFang SC", "Microsoft YaHei", sans-serif',
  }
}

export function isTimelineDiagram(source: string) {
  return source.split(/\r?\n/).some((rawLine) => {
    const line = rawLine.trim()
    if (!line || line.startsWith('%%') || line.startsWith('#')) return false
    return /^timeline(?:\s+TD)?(?:\s|$)/i.test(line)
  })
}

interface TimelineEvent { title: string; description: string }
interface TimelineSection { title: string; events: TimelineEvent[] }

function parseTimeline(source: string) {
  const result: { title: string; sections: TimelineSection[] } = { title: '', sections: [] }
  let section: TimelineSection | null = null
  let started = false
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!started) {
      if (/^timeline(?:\s+TD)?$/i.test(line)) started = true
      continue
    }
    if (!line || line.startsWith('%%') || line.startsWith('#')) continue
    if (/^title\s+/i.test(line)) { result.title = line.replace(/^title\s+/i, '').trim(); continue }
    if (/^section\s+/i.test(line)) {
      section = { title: line.replace(/^section\s+/i, '').trim(), events: [] }
      result.sections.push(section)
      continue
    }
    if (!section) { section = { title: '', events: [] }; result.sections.push(section) }
    const colon = line.indexOf(':')
    section.events.push(colon < 0
      ? { title: line, description: '' }
      : { title: line.slice(0, colon).trim(), description: line.slice(colon + 1).replace(/:/g, '：').trim() })
  }
  return result
}

let measureContext: CanvasRenderingContext2D | null = null

function measureText(text: string, fontFamily: string, fontSize: number, fontWeight: number) {
  if (!measureContext && typeof document !== 'undefined') measureContext = document.createElement('canvas').getContext('2d')
  if (!measureContext) return Array.from(text).length * fontSize * .62
  measureContext.font = `${fontWeight} ${fontSize}px ${fontFamily}`
  return measureContext.measureText(text).width
}

function wrapText(text: string, maxWidth: number, fontFamily: string, fontSize: number, fontWeight: number): string[] {
  const forcedLines = String(text).split(/<br\s*\/?>/gi)
  if (forcedLines.length > 1) return forcedLines.flatMap((line) => line ? wrapText(line, maxWidth, fontFamily, fontSize, fontWeight) : [''])
  if (!text || measureText(text, fontFamily, fontSize, fontWeight) <= maxWidth) return [text]
  const tokens = text.match(/\s+|[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]|[^\s\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]+/g) || []
  const lines: string[] = []
  let current = ''
  for (const token of tokens) {
    const value = /^\s+$/.test(token) ? ' ' : token
    const candidate = `${current}${value}`.trimEnd()
    if (current && value !== ' ' && measureText(candidate, fontFamily, fontSize, fontWeight) > maxWidth) {
      lines.push(current.trim())
      current = value.trimStart()
    } else current += value
  }
  if (current.trim()) lines.push(current.trim())
  return lines.length ? lines : [text]
}

function svgNode(name: string, attributes: Record<string, string | number> = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name)
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)))
  return node
}

function appendText(svg: SVGSVGElement, options: { x: number; y: number; lines: string[]; fill: string; size: number; family: string; weight?: number; anchor?: string; lineHeight?: number }) {
  const { x, y, lines, fill, size, family, weight = 400, anchor = 'start', lineHeight = size * 1.35 } = options
  const text = svgNode('text', { x, y, fill, 'font-size': size, 'font-weight': weight, 'text-anchor': anchor, 'font-family': family })
  text.style.setProperty('font-size', `${size}px`, 'important')
  text.style.setProperty('font-weight', String(weight), 'important')
  lines.forEach((line, index) => {
    const span = svgNode('tspan', { x, dy: index === 0 ? 0 : lineHeight })
    span.textContent = line
    text.appendChild(span)
  })
  svg.appendChild(text)
}

export function renderVerticalTimelineSvg(source: string, options: VerticalTimelineOptions) {
  const palette = resolvedTimelinePalette(options)
  const parsed = parseTimeline(source)
  const width = Math.max(340, Math.min(900, Math.floor(options.width || 640)))
  const family = options.fontFamily || '"PingFang SC", "Microsoft YaHei", sans-serif'
  const baseSize = Math.max(12, Math.min(28, options.fontSize || 16))
  const bodyWeight = Math.max(300, Math.min(700, options.fontWeight || 400))
  const strongWeight = Math.max(600, Math.min(800, bodyWeight + 250))
  const titleSize = Math.round(baseSize * 1.55)
  const sectionSize = Math.round(baseSize * 1.18)
  const eventSize = Math.round(baseSize * 1.06)
  const bodySize = Math.round(baseSize * .94)
  const lineX = width < 420 ? 34 : 46
  const cardX = lineX + (width < 420 ? 34 : 44)
  const cardWidth = width - cardX - 16
  const svg = svgNode('svg', { xmlns: 'http://www.w3.org/2000/svg', width: '100%', role: 'img', 'aria-label': parsed.title || 'Timeline', class: 'mermaid-enhanced-timeline' }) as SVGSVGElement
  svg.dataset.mermaidTimeline = 'vertical'
  svg.style.display = 'block'
  svg.style.height = 'auto'
  const title = svgNode('title')
  title.textContent = parsed.title || 'Timeline'
  svg.appendChild(title)

  let y = 42
  if (parsed.title) {
    const titleLines = wrapText(parsed.title, width - 54, family, titleSize, strongWeight)
    const titleLineHeight = Math.round(titleSize * 1.28)
    appendText(svg, { x: width / 2, y, lines: titleLines, fill: palette.foreground, size: titleSize, family, weight: strongWeight, anchor: 'middle', lineHeight: titleLineHeight })
    y += titleLines.length * titleLineHeight + 30
  }
  const vertical = svgNode('line', { x1: lineX, x2: lineX, y1: y, y2: y, stroke: mixHex(palette.surface, palette.muted, .65), 'stroke-width': 2 })
  svg.appendChild(vertical)
  let lastY = y

  parsed.sections.forEach((section, sectionIndex) => {
    const colorIndex = sectionIndex % palette.accents.length
    const background = palette.fills[colorIndex]
    const border = palette.accents[colorIndex]
    const textColor = palette.labels[colorIndex]
    const ringY = y + 13
    svg.appendChild(svgNode('circle', { cx: lineX, cy: ringY, r: 10, fill: palette.background, stroke: border, 'stroke-width': 4 }))
    if (section.title) {
      const sectionLines = wrapText(section.title, cardWidth, family, sectionSize, strongWeight)
      const sectionLineHeight = Math.round(sectionSize * 1.32)
      appendText(svg, { x: cardX, y: ringY + 6, lines: sectionLines, fill: textColor, size: sectionSize, family, weight: strongWeight, lineHeight: sectionLineHeight })
      y = ringY + sectionLines.length * sectionLineHeight + 21
    } else y = ringY + 28

    section.events.forEach((event) => {
      const titleLines = wrapText(event.title, cardWidth - 32, family, eventSize, strongWeight)
      const descriptionLines = event.description ? wrapText(event.description, cardWidth - 32, family, bodySize, bodyWeight) : []
      const eventLineHeight = Math.round(eventSize * 1.35)
      const bodyLineHeight = Math.round(bodySize * 1.4)
      const cardHeight = Math.max(78, 25 + titleLines.length * eventLineHeight + descriptionLines.length * bodyLineHeight)
      const centerY = y + cardHeight / 2
      svg.appendChild(svgNode('line', { x1: lineX + 5, x2: cardX, y1: centerY, y2: centerY, stroke: mixHex(palette.surface, palette.muted, .65), 'stroke-width': 2 }))
      svg.appendChild(svgNode('circle', { cx: lineX, cy: centerY, r: 5.5, fill: border }))
      svg.appendChild(svgNode('rect', { x: cardX, y, width: cardWidth, height: cardHeight, rx: 12, ry: 12, fill: background, stroke: border, 'stroke-width': 1.6 }))
      const textY = y + 28
      appendText(svg, { x: cardX + 16, y: textY, lines: titleLines, fill: textColor, size: eventSize, family, weight: strongWeight, lineHeight: eventLineHeight })
      if (descriptionLines.length) appendText(svg, { x: cardX + 16, y: textY + titleLines.length * eventLineHeight + 1, lines: descriptionLines, fill: palette.foreground, size: bodySize, family, weight: bodyWeight, lineHeight: bodyLineHeight })
      lastY = centerY
      y += cardHeight + 15
    })
    y += 20
  })

  vertical.setAttribute('y2', String(Math.max(lastY + 32, y - 16)))
  const height = Math.ceil(y + 10)
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('height', String(height))
  return new XMLSerializer().serializeToString(svg)
}
