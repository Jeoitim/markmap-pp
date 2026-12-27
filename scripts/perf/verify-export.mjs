/**
 * Real Chromium export verification script for Phase 1.
 * Verifies PNG (opaque + transparent), JPEG, SVG, HTML, PDF HTML, extreme
 * aspect-ratio / large-tree bitmap downscaling, and standalone Mermaid export.
 */
import assert from 'node:assert/strict';
import { launchChromium, startStaticServer } from './cdp.mjs';
import { buildFixtureMarkdown } from './fixtures.mjs';

const MAX_EDGE = 16384;
const MAX_PIXELS = 16_777_216;

async function waitForBenchReady(client) {
  await client.eval(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 20000;
    const tick = () => {
      if (window.__MARKMAP_BENCH__?.isReady()) return resolve(true);
      if (Date.now() > deadline) return reject(new Error('Bench bridge timeout'));
      setTimeout(tick, 50);
    };
    tick();
  })`);
  await client.eval(`document.fonts ? document.fonts.ready.then(() => true) : true`);
}

async function loadMarkdown(client, md) {
  await client.eval(`(async () => {
    const b = window.__MARKMAP_BENCH__;
    const seq = b.getRenderSeq();
    b.setMarkdown(${JSON.stringify(md)}, { immediate: true });
    await b.waitForRender(seq + 1);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  })()`);
}

async function main() {
  const server = await startStaticServer('apps/web/dist');
  const browser = await launchChromium({ viewport: { width: 1440, height: 900 } });
  const results = [];
  try {
    await browser.client.send('Page.navigate', { url: `${server.url}/?markmapBench=1` });
    await waitForBenchReady(browser.client);

    // 1. Rich mixed doc: PNG opaque, PNG transparent, JPEG, SVG, HTML, PDF
    await loadMarkdown(browser.client, buildFixtureMarkdown('rich-mixed'));
    const pngOpaque = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('png', { scale: 2, transparent: false })`);
    assert.ok(pngOpaque.blobSize > 1000, 'opaque PNG should be non-empty');
    assert.equal(pngOpaque.decodedWidth, pngOpaque.sizing.pixelWidth);
    assert.equal(pngOpaque.decodedHeight, pngOpaque.sizing.pixelHeight);
    assert.equal(pngOpaque.cornerAlpha, 255, 'opaque PNG corner should have alpha=255');
    assert.ok(pngOpaque.nonZero > 0, 'opaque PNG should contain rendered pixels');
    results.push({ case: 'rich-mixed png 2x opaque', ok: true, size: `${pngOpaque.decodedWidth}x${pngOpaque.decodedHeight}`, bytes: pngOpaque.blobSize });

    const pngTransparent = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('png', { scale: 2, transparent: true })`);
    assert.ok(pngTransparent.blobSize > 1000, 'transparent PNG should be non-empty');
    assert.ok(pngTransparent.hasTransparent, 'transparent PNG should retain alpha transparency');
    assert.equal(pngTransparent.cornerAlpha, 0, 'transparent PNG corner should have alpha=0');
    results.push({ case: 'rich-mixed png 2x transparent', ok: true, size: `${pngTransparent.decodedWidth}x${pngTransparent.decodedHeight}`, cornerAlpha: pngTransparent.cornerAlpha });

    const jpeg = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('jpeg', { scale: 2 })`);
    assert.ok(jpeg.blobSize > 1000, 'JPEG should be non-empty');
    assert.equal(jpeg.cornerAlpha, 255, 'JPEG should be fully opaque');
    assert.equal(jpeg.decodedWidth, jpeg.sizing.pixelWidth);
    results.push({ case: 'rich-mixed jpeg 2x', ok: true, size: `${jpeg.decodedWidth}x${jpeg.decodedHeight}`, bytes: jpeg.blobSize });

    const svg = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('svg', { scale: 4 })`);
    assert.ok(svg.source.includes('<svg'), 'SVG output valid');
    assert.ok(svg.source.includes(`width="${svg.logicalWidth * 4}"`), 'SVG keeps unrestricted 4x width');
    results.push({ case: 'rich-mixed svg 4x', ok: true, logical: `${svg.logicalWidth}x${svg.logicalHeight}` });

    const html = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('html', { scale: 4 })`);
    assert.ok(html.html.includes('<!doctype html>'), 'HTML output valid');
    assert.ok(html.html.includes('<svg'), 'HTML contains inline SVG');
    results.push({ case: 'rich-mixed html', ok: true, bytes: html.html.length });

    const pdf = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('pdf', { scale: 4 })`);
    assert.ok(pdf.html.includes('@page{size:'), 'PDF HTML includes exact page size');
    results.push({ case: 'rich-mixed pdf html', ok: true, logical: `${pdf.logicalWidth}x${pdf.logicalHeight}` });

    // 2. Extreme tall doc at 4x -> must trigger downscale guard and stay within limits
    await loadMarkdown(browser.client, buildFixtureMarkdown('tall-export'));
    const tallPng = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('png', { scale: 4 })`);
    assert.ok(tallPng.sizing.downscaled, 'tall 4x export should downscale');
    assert.ok(tallPng.decodedWidth <= MAX_EDGE && tallPng.decodedHeight <= MAX_EDGE, 'tall export within edge cap');
    assert.ok(tallPng.decodedWidth * tallPng.decodedHeight <= MAX_PIXELS, 'tall export within pixel cap');
    assert.ok(tallPng.blobSize > 1000 && tallPng.nonZero > 0, 'tall export decoded non-empty');
    results.push({
      case: 'tall-export png 4x (guarded)',
      ok: true,
      logical: `${tallPng.sizing.logicalWidth}x${tallPng.sizing.logicalHeight}`,
      actual: `${tallPng.decodedWidth}x${tallPng.decodedHeight}`,
      effectiveScale: Number(tallPng.sizing.effectiveScale.toFixed(3)),
      downscaled: tallPng.sizing.downscaled,
    });

    // 3. Wide doc at 4x -> verify no double-scaling and within limits
    await loadMarkdown(browser.client, buildFixtureMarkdown('wide-export'));
    const widePng = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('png', { scale: 4 })`);
    assert.ok(widePng.decodedWidth <= MAX_EDGE && widePng.decodedHeight <= MAX_EDGE, 'wide export within edge cap');
    assert.ok(widePng.decodedWidth * widePng.decodedHeight <= MAX_PIXELS, 'wide export within pixel cap');
    assert.ok(widePng.blobSize > 1000 && widePng.nonZero > 0, 'wide export decoded non-empty');
    results.push({
      case: 'wide-export png 4x',
      ok: true,
      logical: `${widePng.sizing.logicalWidth}x${widePng.sizing.logicalHeight}`,
      actual: `${widePng.decodedWidth}x${widePng.decodedHeight}`,
      effectiveScale: Number(widePng.sizing.effectiveScale.toFixed(3)),
      downscaled: widePng.sizing.downscaled,
    });

    // 4. Standalone Mermaid PNG/JPEG/SVG export path (no double scaling)
    await loadMarkdown(browser.client, 'flowchart LR\n  A[Start] --> B[Verify Export]\n  B --> C[Done]\n');
    const mermaidPng = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('png', { scale: 3, mermaid: true })`);
    assert.ok(mermaidPng.blobSize > 500, 'mermaid PNG non-empty');
    assert.equal(mermaidPng.sizing.pixelWidth, mermaidPng.sizing.logicalWidth * 3, 'mermaid PNG not double-scaled');
    assert.equal(mermaidPng.sizing.pixelHeight, mermaidPng.sizing.logicalHeight * 3, 'mermaid PNG height not double-scaled');
    results.push({ case: 'standalone mermaid png 3x', ok: true, logical: `${mermaidPng.sizing.logicalWidth}x${mermaidPng.sizing.logicalHeight}`, actual: `${mermaidPng.sizing.pixelWidth}x${mermaidPng.sizing.pixelHeight}` });

    console.log(JSON.stringify({ passed: true, results }, null, 2));
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
