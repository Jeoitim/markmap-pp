/**
 * Safe bitmap sizing and canvas rasterization helpers for PNG/JPEG exports.
 *
 * Conservative defaults:
 * - MAX_BITMAP_EDGE = 16,384 px: stays within common Chromium/Skia/WebKit
 *   canvas edge caps.
 * - MAX_BITMAP_PIXELS = 16,777,216 px (~64 MiB single RGBA backing buffer;
 *   actual peak during SVG rasterization is typically 3x-4x higher).
 *
 * Only PNG/JPEG bitmap exports apply these limits. Vector SVG, PDF, HTML, and
 * Markdown exports remain unrestricted.
 */

export const MAX_BITMAP_EDGE = 16_384
export const MAX_BITMAP_PIXELS = 16_777_216

export interface BitmapExportLimits {
  maxEdge: number
  maxPixels: number
}

export const DEFAULT_BITMAP_LIMITS: BitmapExportLimits = {
  maxEdge: MAX_BITMAP_EDGE,
  maxPixels: MAX_BITMAP_PIXELS,
}

export type BitmapExportErrorCode =
  | 'INVALID_DIMENSIONS'
  | 'CONTEXT_UNAVAILABLE'
  | 'IMAGE_DECODE_FAILED'
  | 'CANVAS_TAINTED'
  | 'BLOB_GENERATION_FAILED'
  | 'MEMORY_LIMIT'

export class BitmapExportError extends Error {
  code: BitmapExportErrorCode

  constructor(code: BitmapExportErrorCode, message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined)
    this.name = 'BitmapExportError'
    this.code = code
  }
}

export interface SafeBitmapSize {
  logicalWidth: number
  logicalHeight: number
  requestedScale: number
  effectiveScale: number
  pixelWidth: number
  pixelHeight: number
  totalPixels: number
  downscaled: boolean
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new BitmapExportError(
      'INVALID_DIMENSIONS',
      `Invalid ${label} for bitmap export: ${String(value)}`,
    )
  }
}

/**
 * Pure sizing function computing safe integer pixel dimensions before allocating
 * a canvas or rasterizing an SVG. Never upscales beyond `requestedScale`,
 * preserves aspect ratio within integer rounding error, and guarantees
 * `1 <= pixelWidth <= maxEdge`, `1 <= pixelHeight <= maxEdge`, and
 * `pixelWidth * pixelHeight <= maxPixels`.
 */
export function computeSafeBitmapSize(
  logicalWidth: number,
  logicalHeight: number,
  requestedScale: number,
  limits: BitmapExportLimits = DEFAULT_BITMAP_LIMITS,
): SafeBitmapSize {
  assertPositiveFinite(logicalWidth, 'logicalWidth')
  assertPositiveFinite(logicalHeight, 'logicalHeight')
  assertPositiveFinite(requestedScale, 'requestedScale')
  assertPositiveFinite(limits.maxEdge, 'maxEdge')
  assertPositiveFinite(limits.maxPixels, 'maxPixels')

  const maxEdge = Math.max(1, Math.floor(limits.maxEdge))
  const maxPixels = Math.max(1, Math.floor(limits.maxPixels))

  const edgeScale = maxEdge / Math.max(logicalWidth, logicalHeight)
  const pixelScale = Math.sqrt(maxPixels / (logicalWidth * logicalHeight))
  const effectiveScale = Math.min(requestedScale, edgeScale, pixelScale)

  let pixelWidth = Math.max(1, Math.round(logicalWidth * effectiveScale))
  let pixelHeight = Math.max(1, Math.round(logicalHeight * effectiveScale))

  // Clamp edge caps after rounding.
  if (pixelWidth > maxEdge) {
    const ratio = maxEdge / pixelWidth
    pixelWidth = maxEdge
    pixelHeight = Math.max(1, Math.floor(pixelHeight * ratio))
  }
  if (pixelHeight > maxEdge) {
    const ratio = maxEdge / pixelHeight
    pixelHeight = maxEdge
    pixelWidth = Math.max(1, Math.floor(pixelWidth * ratio))
  }

  // Clamp total pixel budget after rounding, reducing the larger axis first to
  // best preserve aspect ratio at extreme boundaries.
  if (pixelWidth * pixelHeight > maxPixels) {
    const shrink = Math.sqrt(maxPixels / (pixelWidth * pixelHeight))
    pixelWidth = Math.max(1, Math.floor(pixelWidth * shrink))
    pixelHeight = Math.max(1, Math.floor(pixelHeight * shrink))
    while (pixelWidth * pixelHeight > maxPixels && (pixelWidth > 1 || pixelHeight > 1)) {
      if (pixelWidth >= pixelHeight && pixelWidth > 1) pixelWidth -= 1
      else if (pixelHeight > 1) pixelHeight -= 1
      else break
    }
  }

  const finalScale = Math.min(
    requestedScale,
    pixelWidth / logicalWidth,
    pixelHeight / logicalHeight,
  )
  const requestedWidth = Math.max(1, Math.round(logicalWidth * requestedScale))
  const requestedHeight = Math.max(1, Math.round(logicalHeight * requestedScale))
  const downscaled =
    effectiveScale < requestedScale - 1e-6 ||
    pixelWidth < Math.min(requestedWidth, maxEdge) ||
    pixelHeight < Math.min(requestedHeight, maxEdge) ||
    requestedWidth > maxEdge ||
    requestedHeight > maxEdge ||
    requestedWidth * requestedHeight > maxPixels

  return {
    logicalWidth,
    logicalHeight,
    requestedScale,
    effectiveScale: downscaled ? finalScale : requestedScale,
    pixelWidth,
    pixelHeight,
    totalPixels: pixelWidth * pixelHeight,
    downscaled,
  }
}

/**
 * Sets explicit `width` and `height` attributes on the root `<svg>` tag
 * without altering `viewBox` or multiplying scale twice.
 */
export function applySvgPixelSize(
  svgSource: string,
  pixelWidth: number,
  pixelHeight: number,
): string {
  assertPositiveFinite(pixelWidth, 'pixelWidth')
  assertPositiveFinite(pixelHeight, 'pixelHeight')
  const w = String(Math.max(1, Math.round(pixelWidth)))
  const h = String(Math.max(1, Math.round(pixelHeight)))
  return svgSource.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    let next = attrs
    if (/\swidth\s*=\s*(?:"[^"]*"|'[^']*')/i.test(next)) {
      next = next.replace(/\swidth\s*=\s*(?:"[^"]*"|'[^']*')/i, ` width="${w}"`)
    } else {
      next += ` width="${w}"`
    }
    if (/\sheight\s*=\s*(?:"[^"]*"|'[^']*')/i.test(next)) {
      next = next.replace(/\sheight\s*=\s*(?:"[^"]*"|'[^']*')/i, ` height="${h}"`)
    } else {
      next += ` height="${h}"`
    }
    return `<svg${next}>`
  })
}

export interface RenderSvgToBitmapOptions {
  svgSource: string
  logicalWidth: number
  logicalHeight: number
  requestedScale: number
  format: 'png' | 'jpeg'
  backgroundColor?: string
  transparentBackground?: boolean
  quality?: number
  limits?: BitmapExportLimits
  messages?: Partial<Record<BitmapExportErrorCode, string>>
  // Dependency injection hooks for unit testing in Node
  createImage?: () => HTMLImageElement
  createCanvas?: () => HTMLCanvasElement
}

export interface RenderSvgToBitmapResult {
  blob: Blob
  sizing: SafeBitmapSize
}

const DEFAULT_MESSAGES: Record<BitmapExportErrorCode, string> = {
  INVALID_DIMENSIONS: '导出尺寸无效，无法生成图片。',
  CONTEXT_UNAVAILABLE: '浏览器无法创建画布上下文，请降低渲染倍率或关闭其他标签页后重试。',
  IMAGE_DECODE_FAILED: 'SVG 图像解码失败，请检查文档中的图片资源或降低渲染倍率后重试。',
  CANVAS_TAINTED: '图像包含跨域受限资源，浏览器阻止导出像素；请使用本地/同源图片或导出为 SVG。',
  BLOB_GENERATION_FAILED: '导出文件生成失败，可能是尺寸过大或内存不足。',
  MEMORY_LIMIT: '导出图片超出浏览器内存限制，请降低渲染倍率后重试。',
}

function isSecurityOrTaintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error ? String((error as { name?: unknown }).name) : ''
  const message = 'message' in error ? String((error as { message?: unknown }).message) : ''
  return name === 'SecurityError' || /tainted|cross-origin/i.test(message)
}

function isMemoryError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error ? String((error as { name?: unknown }).name) : ''
  const message = 'message' in error ? String((error as { message?: unknown }).message) : ''
  return name === 'RangeError' || /memory|out of memory|allocation/i.test(message)
}

export async function renderSvgToBitmapBlob(
  options: RenderSvgToBitmapOptions,
): Promise<RenderSvgToBitmapResult> {
  const messages = { ...DEFAULT_MESSAGES, ...options.messages }
  // Always compute safe dimensions BEFORE resizing the SVG or allocating a canvas.
  let sizing: SafeBitmapSize
  try {
    sizing = computeSafeBitmapSize(
      options.logicalWidth,
      options.logicalHeight,
      options.requestedScale,
      options.limits,
    )
  } catch (error) {
    throw new BitmapExportError('INVALID_DIMENSIONS', messages.INVALID_DIMENSIONS, error)
  }

  const sizedSvg = applySvgPixelSize(options.svgSource, sizing.pixelWidth, sizing.pixelHeight)
  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sizedSvg)}`

  const image = options.createImage ? options.createImage() : new Image()
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () =>
      reject(new BitmapExportError('IMAGE_DECODE_FAILED', messages.IMAGE_DECODE_FAILED))
    image.src = svgUrl
  })

  let canvas: HTMLCanvasElement
  try {
    canvas = options.createCanvas ? options.createCanvas() : document.createElement('canvas')
    canvas.width = sizing.pixelWidth
    canvas.height = sizing.pixelHeight
  } catch (error) {
    throw new BitmapExportError('MEMORY_LIMIT', messages.MEMORY_LIMIT, error)
  }

  let context: CanvasRenderingContext2D | null
  try {
    context = canvas.getContext('2d')
  } catch (error) {
    throw new BitmapExportError('CONTEXT_UNAVAILABLE', messages.CONTEXT_UNAVAILABLE, error)
  }
  if (!context) {
    throw new BitmapExportError('CONTEXT_UNAVAILABLE', messages.CONTEXT_UNAVAILABLE)
  }

  const shouldFillBackground =
    options.format === 'jpeg' || (!options.transparentBackground && Boolean(options.backgroundColor))
  try {
    if (shouldFillBackground) {
      context.fillStyle = options.backgroundColor || '#ffffff'
      context.fillRect(0, 0, sizing.pixelWidth, sizing.pixelHeight)
    } else {
      context.clearRect(0, 0, sizing.pixelWidth, sizing.pixelHeight)
    }
    context.drawImage(image, 0, 0, sizing.pixelWidth, sizing.pixelHeight)
  } catch (error) {
    if (isSecurityOrTaintError(error)) {
      throw new BitmapExportError('CANVAS_TAINTED', messages.CANVAS_TAINTED, error)
    }
    if (isMemoryError(error)) {
      throw new BitmapExportError('MEMORY_LIMIT', messages.MEMORY_LIMIT, error)
    }
    throw new BitmapExportError('IMAGE_DECODE_FAILED', messages.IMAGE_DECODE_FAILED, error)
  }

  const mime = options.format === 'png' ? 'image/png' : 'image/jpeg'
  const quality = options.quality ?? 0.94
  let blob: Blob | null
  try {
    blob = await new Promise<Blob | null>((resolve, reject) => {
      try {
        canvas.toBlob((result) => resolve(result), mime, quality)
      } catch (error) {
        reject(error)
      }
    })
  } catch (error) {
    if (isSecurityOrTaintError(error)) {
      throw new BitmapExportError('CANVAS_TAINTED', messages.CANVAS_TAINTED, error)
    }
    if (isMemoryError(error)) {
      throw new BitmapExportError('MEMORY_LIMIT', messages.MEMORY_LIMIT, error)
    }
    throw new BitmapExportError('BLOB_GENERATION_FAILED', messages.BLOB_GENERATION_FAILED, error)
  }

  if (!blob || blob.size === 0) {
    throw new BitmapExportError('BLOB_GENERATION_FAILED', messages.BLOB_GENERATION_FAILED)
  }

  return { blob, sizing }
}
