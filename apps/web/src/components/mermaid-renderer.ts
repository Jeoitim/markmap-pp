import type { MarkdownThemeKey } from './markdown-theme'
import { createEnhancedMermaidConfig, DEFAULT_MERMAID_TIMELINE_WIDTH, isTimelineDiagram, postprocessEnhancedTimelineSvg, prepareEnhancedTimelineSource, renderVerticalTimelineSvg } from './mermaid-enhanced-theme'
import { saveBlob } from './desktop-api'

export type MermaidTheme = 'dark' | 'default'

export interface MermaidRenderOptions {
  enhancedTheme?: boolean
  verticalTimeline?: boolean
  themeKey?: MarkdownThemeKey
  backgroundColor?: string
  width?: number
  fontFamily?: string
  fontSize?: number
  fontWeight?: number
  timelineWidth?: number
}

export interface MermaidDiagram {
  source: string
  svg: string
}

let mermaidModule: Promise<typeof import('mermaid')> | null = null

async function loadMermaid() {
  mermaidModule ||= import('mermaid')
  const { default: mermaid } = await mermaidModule
  return mermaid
}

type MermaidApi = Awaited<ReturnType<typeof loadMermaid>>
let mermaidOperationQueue: Promise<void> = Promise.resolve()
let mermaidRenderSequence = 0

function enqueueMermaidOperation<T>(operation: (mermaid: MermaidApi) => Promise<T>): Promise<T> {
  const result = mermaidOperationQueue.then(async () => operation(await loadMermaid()))
  mermaidOperationQueue = result.then(() => undefined, () => undefined)
  return result
}

function parseMermaidSvg(svg: string) {
  const xml = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  if (xml instanceof SVGSVGElement) return xml

  // Mermaid HTML labels can contain void elements such as <br>.
  const template = document.createElement('template')
  template.innerHTML = svg
  const root = template.content.firstElementChild
  return root instanceof SVGSVGElement ? root : null
}

// 暗色模式下，Mermaid 的默认浅色节点背景会和浅色文字形成低对比度。
// 保留色相与饱和度，只反转过亮颜色的明度，让 SVG 在暗色画布中仍然可读。
export function adaptDarkMermaidSvg(svg: string): string {
  const root = parseMermaidSvg(svg)
  if (!root) return svg
  const cache = new Map<string, string>()
  const parseColor = (raw: string): [number, number, number] | null => {
    const value = raw.trim()
    const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
    if (hex) {
      const full = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1]
      return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
    }
    const rgb = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
    if (rgb) return [Math.min(255, Number(rgb[1])), Math.min(255, Number(rgb[2])), Math.min(255, Number(rgb[3]))]
    return null
  }
  const toHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
  const rgbToHsl = (rgb: [number, number, number]): [number, number, number] => {
    const [r, g, b] = [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255]
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    const l = (max + min) / 2
    if (max === min) return [0, 0, l]
    const d = max - min
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    let h = 0
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
    else if (max === g) h = ((b - r) / d + 2) / 6
    else h = ((r - g) / d + 4) / 6
    return [h, s, l]
  }
  const hslToHex = ([h, s, l]: [number, number, number]): string => {
    if (s === 0) return toHex(l * 255, l * 255, l * 255)
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    const channel = (t: number) => {
      const tt = ((t % 1) + 1) % 1
      return tt < 1 / 6 ? p + (q - p) * 6 * tt : tt < 1 / 2 ? q : tt < 2 / 3 ? p + (q - p) * (2 / 3 - tt) * 6 : p
    }
    return toHex(channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255)
  }
  const transform = (raw: string) => {
    const rgb = parseColor(raw)
    if (!rgb) return raw
    const [h, s, l] = rgbToHsl(rgb)
    if (l < 0.55) return raw
    return hslToHex([h, s, 1 - l])
  }
  root.querySelectorAll('g.node > rect, g.node > circle, g.node > ellipse, g.node > polygon, g.node > path').forEach((shape) => {
    const style = shape.getAttribute('style') || ''
    const match = style.match(/fill\s*:\s*([^;!]+)/i)
    if (!match) return
    const key = match[1].trim()
    if (!cache.has(key)) cache.set(key, transform(key))
    const next = cache.get(key)
    if (next === key) return
    shape.setAttribute('style', style.replace(/fill\s*:\s*[^;!]+/i, 'fill:' + next))
    const label = shape.parentElement?.querySelector(':scope > .label') ?? shape.parentElement?.querySelector('.label')
    if (label) {
      const current = label.getAttribute('style') || ''
      label.setAttribute('style', /fill\s*:/.test(current) ? current.replace(/fill\s*:\s*[^;!]+/i, 'fill:#ccc') : current + (current ? ';' : '') + 'fill:#ccc')
    }
  })
  return new XMLSerializer().serializeToString(root)
}

export async function renderMermaidSvg(chart: string, id: string, theme: MermaidTheme, options: MermaidRenderOptions = {}): Promise<string> {
  if (options.verticalTimeline && options.themeKey && isTimelineDiagram(chart)) {
    return renderVerticalTimelineSvg(chart, {
      themeKey: options.themeKey,
      enhancedTheme: options.enhancedTheme,
      dark: theme === 'dark',
      backgroundColor: options.backgroundColor,
      width: options.timelineWidth ?? DEFAULT_MERMAID_TIMELINE_WIDTH,
      fontFamily: options.fontFamily,
      fontSize: options.fontSize,
      fontWeight: options.fontWeight,
    })
  }
  return enqueueMermaidOperation(async (mermaid) => {
    const config = options.enhancedTheme && options.themeKey
      ? createEnhancedMermaidConfig(options.themeKey, options)
      : { startOnLoad: false, securityLevel: 'strict' as const, htmlLabels: false, theme }
    const renderChart = options.enhancedTheme && options.themeKey && isTimelineDiagram(chart)
      ? prepareEnhancedTimelineSource(chart, options)
      : chart
    mermaid.initialize(config)
    const renderOnce = async () => {
      const renderId = `${id}-${++mermaidRenderSequence}`
      const cleanup = () => {
        document.getElementById(`d${renderId}`)?.remove()
        document.querySelectorAll(`[id^="d${renderId}"]`).forEach((element) => element.remove())
      }
      try {
        const rendered = await mermaid.render(renderId, renderChart)
        if (options.enhancedTheme && options.themeKey && isTimelineDiagram(chart)) return postprocessEnhancedTimelineSvg(rendered.svg, options.themeKey, options.backgroundColor)
        return theme === 'dark' && !options.enhancedTheme ? adaptDarkMermaidSvg(rendered.svg) : rendered.svg
      } finally {
        cleanup()
        if (typeof window !== 'undefined') window.setTimeout(cleanup, 0)
      }
    }
    try {
      return await renderOnce()
    } catch (reason) {
      if (!(reason instanceof Error) || !reason.message.includes('Could not find a suitable point for the given distance')) throw reason
      mermaid.initialize(config)
      return renderOnce()
    }
  })
}

export async function parseMermaidSyntax(chart: string): Promise<void> {
  return enqueueMermaidOperation(async (mermaid) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, theme: 'default' })
    await mermaid.parse(chart)
  })
}

export function mermaidViewBoxSize(svg: string) {
  const viewBox = svg.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+([\d.-]+)/i)
  return { w: Number(viewBox?.[1]) || 720, h: Number(viewBox?.[2]) || 480 }
}

export function mermaidRenderId(seed: string) {
  let hash = 2166136261
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `markmap-mermaid-${(hash >>> 0).toString(16)}`
}

const mermaidImages = new Map<string, Promise<{ svg: string; url: string; w: number; h: number } | null>>()

export function renderMermaidImage(source: string, theme: MermaidTheme, options: MermaidRenderOptions) {
  const key = JSON.stringify([source, theme, options])
  const cached = mermaidImages.get(key)
  if (cached) return cached

  const image = renderMermaidSvg(source, mermaidRenderId(source), theme, options)
    .then(async (markup) => {
      const root = parseMermaidSvg(markup)
      if (!root) return null
      const { w, h } = mermaidViewBoxSize(markup)
      root.setAttribute('width', String(Math.ceil(w)))
      root.setAttribute('height', String(Math.ceil(h)))
      root.style.removeProperty('max-width')
      root.style.removeProperty('width')
      root.style.removeProperty('height')
      const svg = new XMLSerializer().serializeToString(root)
      const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
      const preview = new Image()
      preview.src = url
      await preview.decode()
      return { svg, url, w, h }
    })
    .catch(() => null)
  mermaidImages.set(key, image)
  if (mermaidImages.size > 64) mermaidImages.delete(mermaidImages.keys().next().value!)
  return image
}

export function downloadMermaidSvg(svg: string) {
  return saveBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `mermaid-${Date.now()}.svg`)
}
