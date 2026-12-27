import { describe, expect, it, vi } from 'vitest'
import {
  MAX_BITMAP_EDGE,
  MAX_BITMAP_PIXELS,
  BitmapExportError,
  applySvgPixelSize,
  computeSafeBitmapSize,
  renderSvgToBitmapBlob,
} from './bitmap-export'

function makeFakeImage(shouldFail = false) {
  const img: Record<string, unknown> = {
    onload: null,
    onerror: null,
  }
  Object.defineProperty(img, 'src', {
    set() {
      queueMicrotask(() => {
        if (shouldFail) (img.onerror as (() => void) | null)?.()
        else (img.onload as (() => void) | null)?.()
      })
    },
    get() {
      return ''
    },
  })
  return img as unknown as HTMLImageElement
}

function makeFakeCanvas(opts?: {
  nullContext?: boolean
  drawError?: Error
  blobResult?: Blob | null
  toBlobError?: Error
}) {
  const calls: string[] = []
  const ctx = {
    fillStyle: '',
    fillRect: vi.fn((...args: number[]) => calls.push(`fillRect:${args.join(',')}`)),
    clearRect: vi.fn((...args: number[]) => calls.push(`clearRect:${args.join(',')}`)),
    drawImage: vi.fn(() => {
      if (opts?.drawError) throw opts.drawError
      calls.push('drawImage')
    }),
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => (opts?.nullContext ? null : ctx)),
    toBlob: vi.fn((cb: (b: Blob | null) => void) => {
      if (opts?.toBlobError) throw opts.toBlobError
      cb(
        opts && 'blobResult' in opts
          ? opts.blobResult ?? null
          : new Blob(['ok'], { type: 'image/png' }),
      )
    }),
  }
  return { canvas: canvas as unknown as HTMLCanvasElement, ctx, calls }
}

describe('computeSafeBitmapSize', () => {
  it('keeps normal 1x-4x sizes unchanged without upscaling', () => {
    for (const scale of [1, 2, 3, 4]) {
      const size = computeSafeBitmapSize(800, 600, scale)
      expect(size.pixelWidth).toBe(800 * scale)
      expect(size.pixelHeight).toBe(600 * scale)
      expect(size.effectiveScale).toBe(scale)
      expect(size.downscaled).toBe(false)
      expect(size.totalPixels).toBe(800 * scale * 600 * scale)
    }
  })

  it('downscales ultra-tall diagrams to respect MAX_BITMAP_EDGE', () => {
    const size = computeSafeBitmapSize(800, 12_000, 4)
    expect(size.downscaled).toBe(true)
    expect(size.pixelHeight).toBeLessThanOrEqual(MAX_BITMAP_EDGE)
    expect(size.pixelWidth).toBeLessThanOrEqual(MAX_BITMAP_EDGE)
    expect(size.totalPixels).toBeLessThanOrEqual(MAX_BITMAP_PIXELS)
    // Aspect ratio preserved within 1px rounding error
    const expectedRatio = 800 / 12_000
    expect(Math.abs(size.pixelWidth / size.pixelHeight - expectedRatio)).toBeLessThan(0.01)
  })

  it('downscales ultra-wide diagrams to respect MAX_BITMAP_EDGE', () => {
    const size = computeSafeBitmapSize(10_000, 400, 4)
    expect(size.downscaled).toBe(true)
    expect(size.pixelWidth).toBeLessThanOrEqual(MAX_BITMAP_EDGE)
    expect(size.pixelHeight).toBeLessThanOrEqual(MAX_BITMAP_EDGE)
    expect(size.totalPixels).toBeLessThanOrEqual(MAX_BITMAP_PIXELS)
    const expectedRatio = 10_000 / 400
    expect(Math.abs(size.pixelWidth - size.pixelHeight * expectedRatio) / size.pixelWidth).toBeLessThan(0.01)
  })

  it('downscales diagrams exceeding MAX_BITMAP_PIXELS even when edges are valid', () => {
    // 5000 x 5000 at 1x -> 25,000,000 > 16,777,216 pixels, both edges <= 16384
    const size = computeSafeBitmapSize(5000, 5000, 1)
    expect(size.downscaled).toBe(true)
    expect(size.pixelWidth).toBeLessThanOrEqual(4096)
    expect(size.pixelHeight).toBeLessThanOrEqual(4096)
    expect(size.totalPixels).toBeLessThanOrEqual(MAX_BITMAP_PIXELS)
  })

  it('handles rounding boundaries cleanly at exact caps', () => {
    const atEdge = computeSafeBitmapSize(16_384, 512, 1)
    expect(atEdge.pixelWidth).toBe(16_384)
    expect(atEdge.pixelHeight).toBe(512)
    expect(atEdge.totalPixels).toBeLessThanOrEqual(MAX_BITMAP_PIXELS)
    expect(atEdge.downscaled).toBe(false)

    const atPixels = computeSafeBitmapSize(4096, 4096, 1)
    expect(atPixels.pixelWidth).toBe(4096)
    expect(atPixels.pixelHeight).toBe(4096)
    expect(atPixels.totalPixels).toBe(MAX_BITMAP_PIXELS)
    expect(atPixels.downscaled).toBe(false)

    // Slightly over rounding boundary
    const slightlyOver = computeSafeBitmapSize(4096.4, 4096.4, 1)
    expect(slightlyOver.totalPixels).toBeLessThanOrEqual(MAX_BITMAP_PIXELS)
    expect(slightlyOver.pixelWidth).toBeLessThanOrEqual(MAX_BITMAP_EDGE)
    expect(slightlyOver.pixelHeight).toBeLessThanOrEqual(MAX_BITMAP_EDGE)
  })

  it('handles tiny positive diagrams cleanly', () => {
    const tiny = computeSafeBitmapSize(0.2, 0.4, 1)
    expect(tiny.pixelWidth).toBe(1)
    expect(tiny.pixelHeight).toBe(1)
    expect(tiny.downscaled).toBe(false)
  })

  it('rejects zero, negative, NaN, and Infinity inputs', () => {
    for (const bad of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => computeSafeBitmapSize(bad, 100, 1)).toThrow(BitmapExportError)
      expect(() => computeSafeBitmapSize(100, bad, 1)).toThrow(BitmapExportError)
      expect(() => computeSafeBitmapSize(100, 100, bad)).toThrow(BitmapExportError)
    }
  })
})

describe('applySvgPixelSize', () => {
  it('replaces root width/height without altering viewBox or double-scaling', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-48 -48 800 400" width="1600" height="800"><g/></svg>'
    const updated = applySvgPixelSize(svg, 1200, 600)
    expect(updated).toContain('viewBox="-48 -48 800 400"')
    expect(updated).toContain('width="1200"')
    expect(updated).toContain('height="600"')
    expect(updated).not.toContain('width="1600"')
  })
})

describe('renderSvgToBitmapBlob', () => {
  const sampleSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#fff"/></svg>'

  it('never double-multiplies scale when rendering both mindmap and Mermaid paths', async () => {
    const { canvas } = makeFakeCanvas()
    const result = await renderSvgToBitmapBlob({
      svgSource: sampleSvg,
      logicalWidth: 200,
      logicalHeight: 100,
      requestedScale: 3,
      format: 'png',
      transparentBackground: false,
      backgroundColor: '#ffffff',
      createImage: () => makeFakeImage(),
      createCanvas: () => canvas,
    })
    expect(canvas.width).toBe(600)
    expect(canvas.height).toBe(300)
    expect(result.sizing.pixelWidth).toBe(600)
    expect(result.sizing.pixelHeight).toBe(300)
  })

  it('clears canvas for transparent PNG and fills background for JPEG', async () => {
    const pngMock = makeFakeCanvas()
    await renderSvgToBitmapBlob({
      svgSource: sampleSvg,
      logicalWidth: 100,
      logicalHeight: 100,
      requestedScale: 1,
      format: 'png',
      transparentBackground: true,
      backgroundColor: '#ff0000',
      createImage: () => makeFakeImage(),
      createCanvas: () => pngMock.canvas,
    })
    expect(pngMock.ctx.clearRect).toHaveBeenCalledWith(0, 0, 100, 100)
    expect(pngMock.ctx.fillRect).not.toHaveBeenCalled()

    const jpegMock = makeFakeCanvas()
    await renderSvgToBitmapBlob({
      svgSource: sampleSvg,
      logicalWidth: 100,
      logicalHeight: 100,
      requestedScale: 1,
      format: 'jpeg',
      backgroundColor: '#1a1b26',
      createImage: () => makeFakeImage(),
      createCanvas: () => jpegMock.canvas,
    })
    expect(jpegMock.ctx.fillStyle).toBe('#1a1b26')
    expect(jpegMock.ctx.fillRect).toHaveBeenCalledWith(0, 0, 100, 100)
  })

  it('reports typed errors for context failure, decode failure, tainted canvas, and null/empty blob', async () => {
    await expect(
      renderSvgToBitmapBlob({
        svgSource: sampleSvg,
        logicalWidth: 100,
        logicalHeight: 100,
        requestedScale: 1,
        format: 'png',
        createImage: () => makeFakeImage(),
        createCanvas: () => makeFakeCanvas({ nullContext: true }).canvas,
      }),
    ).rejects.toMatchObject({ code: 'CONTEXT_UNAVAILABLE' })

    await expect(
      renderSvgToBitmapBlob({
        svgSource: sampleSvg,
        logicalWidth: 100,
        logicalHeight: 100,
        requestedScale: 1,
        format: 'png',
        createImage: () => makeFakeImage(true),
        createCanvas: () => makeFakeCanvas().canvas,
      }),
    ).rejects.toMatchObject({ code: 'IMAGE_DECODE_FAILED' })

    const securityErr = new Error('Tainted canvases may not be exported')
    securityErr.name = 'SecurityError'
    await expect(
      renderSvgToBitmapBlob({
        svgSource: sampleSvg,
        logicalWidth: 100,
        logicalHeight: 100,
        requestedScale: 1,
        format: 'png',
        createImage: () => makeFakeImage(),
        createCanvas: () => makeFakeCanvas({ toBlobError: securityErr }).canvas,
      }),
    ).rejects.toMatchObject({ code: 'CANVAS_TAINTED' })

    await expect(
      renderSvgToBitmapBlob({
        svgSource: sampleSvg,
        logicalWidth: 100,
        logicalHeight: 100,
        requestedScale: 1,
        format: 'png',
        createImage: () => makeFakeImage(),
        createCanvas: () => makeFakeCanvas({ blobResult: null }).canvas,
      }),
    ).rejects.toMatchObject({ code: 'BLOB_GENERATION_FAILED' })

    await expect(
      renderSvgToBitmapBlob({
        svgSource: sampleSvg,
        logicalWidth: 100,
        logicalHeight: 100,
        requestedScale: 1,
        format: 'png',
        createImage: () => makeFakeImage(),
        createCanvas: () => makeFakeCanvas({ blobResult: new Blob([]) }).canvas,
      }),
    ).rejects.toMatchObject({ code: 'BLOB_GENERATION_FAILED' })
  })
})
