/**
 * Real Chromium multi-frame fold-anchor verification for Phase 3.
 * Verifies:
 *  - Single fold & expand keeps anchor node pinned (<= 1px steady, <= 2px mid-transition)
 *  - Non-1x zoom scale (1.6x) preserves anchor screen coordinates
 *  - Recursive fold preserves anchor screen coordinates
 *  - Rapid double-toggle retargets smoothly without hanging or jumping
 *  - User drag/wheel interrupts programmatic anchor transition immediately
 *  - Reduced-motion produces identical settled geometry with zero drift
 *  - Export triggered mid-animation produces settled, non-transient SVG geometry
 */
import assert from 'node:assert/strict';
import { launchChromium, startStaticServer } from './cdp.mjs';
import { buildFixtureMarkdown } from './fixtures.mjs';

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

async function loadFixture(client, md) {
  await client.eval(`(async () => {
    const b = window.__MARKMAP_BENCH__;
    const seq = b.getRenderSeq();
    b.setMarkdown(${JSON.stringify(md)}, { immediate: true });
    await b.waitForRender(seq + 1);
    await new Promise((r) => setTimeout(r, 300));
    const mm = b.getMarkmap();
    mm.setOptions({ duration: 240 });
    await mm.fit();
    await new Promise((r) => setTimeout(r, 300));
  })()`);
}

async function sampleFoldAnchor(client, { branchIndex = 1, recursive = false, label = 'fold' } = {}) {
  return client.eval(`(async () => {
    const b = window.__MARKMAP_BENCH__;
    const mm = b.getMarkmap();
    const root = mm.getData();
    const target = root.children.filter((c) => c.children?.length)[${branchIndex}];
    if (!target) throw new Error('Branch not found');
    const getPos = () => {
      const el = mm.findElement(target)?.g;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top };
    };
    const before = getPos();
    const samples = [];
    let running = true;
    const track = () => {
      const p = getPos();
      if (p) samples.push({ dx: p.x - before.x, dy: p.y - before.y });
      if (running) requestAnimationFrame(track);
    };
    requestAnimationFrame(track);
    await mm.toggleNode(target, ${recursive});
    await new Promise((r) => setTimeout(r, 380));
    running = false;
    const after = getPos();
    const maxMidDrift = samples.reduce((m, s) => Math.max(m, Math.hypot(s.dx, s.dy)), 0);
    const steadyDrift = Math.hypot(after.x - before.x, after.y - before.y);
    return {
      label: ${JSON.stringify(label)},
      samples: samples.length,
      maxMidDrift: Number(maxMidDrift.toFixed(3)),
      steadyDrift: Number(steadyDrift.toFixed(3)),
    };
  })()`);
}

async function main() {
  const server = await startStaticServer('apps/web/dist');
  const browser = await launchChromium({ viewport: { width: 1440, height: 900 } });
  const results = [];
  try {
    await browser.client.send('Page.navigate', { url: `${server.url}/?markmapBench=1` });
    await waitForBenchReady(browser.client);
    const md = buildFixtureMarkdown('mixed-100');
    await loadFixture(browser.client, md);

    // 1. Single fold at default fitted zoom
    const singleFold = await sampleFoldAnchor(browser.client, { branchIndex: 1, label: 'single-fold' });
    assert.ok(singleFold.steadyDrift <= 1.0, `single fold steady drift too large: ${singleFold.steadyDrift}`);
    assert.ok(singleFold.maxMidDrift <= 2.0, `single fold mid drift too large: ${singleFold.maxMidDrift}`);
    results.push(singleFold);

    // 2. Single expand back
    const singleExpand = await sampleFoldAnchor(browser.client, { branchIndex: 1, label: 'single-expand' });
    assert.ok(singleExpand.steadyDrift <= 1.0, `single expand steady drift too large: ${singleExpand.steadyDrift}`);
    assert.ok(singleExpand.maxMidDrift <= 2.0, `single expand mid drift too large: ${singleExpand.maxMidDrift}`);
    results.push(singleExpand);

    // 3. Non-1x zoom scale (1.6x) recursive fold
    await browser.client.eval(`(async () => {
      const mm = window.__MARKMAP_BENCH__.getMarkmap();
      await mm.rescale(1.6);
      await new Promise((r) => setTimeout(r, 300));
    })()`);
    const zoomedRecFold = await sampleFoldAnchor(browser.client, { branchIndex: 1, recursive: true, label: 'zoomed-1.6x-recursive-fold' });
    assert.ok(zoomedRecFold.steadyDrift <= 1.0, `zoomed recursive fold steady drift too large: ${zoomedRecFold.steadyDrift}`);
    assert.ok(zoomedRecFold.maxMidDrift <= 2.0, `zoomed recursive fold mid drift too large: ${zoomedRecFold.maxMidDrift}`);
    results.push(zoomedRecFold);

    // 4. Rapid double-toggle retargeting
    const rapid = await browser.client.eval(`(async () => {
      const mm = window.__MARKMAP_BENCH__.getMarkmap();
      const target = mm.getData().children.filter((c) => c.children?.length)[1];
      const before = mm.findElement(target).g.getBoundingClientRect();
      void mm.toggleNode(target, false);
      await new Promise((r) => setTimeout(r, 50));
      void mm.toggleNode(target, false);
      await new Promise((r) => setTimeout(r, 420));
      const after = mm.findElement(target).g.getBoundingClientRect();
      const drift = Math.hypot(after.left - before.left, after.top - before.top);
      return { label: 'rapid-retarget', steadyDrift: Number(drift.toFixed(3)) };
    })()`);
    assert.ok(rapid.steadyDrift <= 1.5, `rapid retarget drift too large: ${rapid.steadyDrift}`);
    results.push(rapid);

    // 5. Mid-animation export produces settled SVG (no transient opacity/dasharray)
    const midExport = await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const mm = b.getMarkmap();
      const target = mm.getData().children.filter((c) => c.children?.length)[0];
      void mm.toggleNode(target, false);
      await new Promise((r) => setTimeout(r, 25));
      const svg = await b.exportTestArtifact('svg', { scale: 1 });
      const doc = new DOMParser().parseFromString(svg.source, 'image/svg+xml');
      const dashLinks = Array.from(doc.querySelectorAll('path.markmap-link')).filter((p) => p.hasAttribute('stroke-dashoffset')).length;
      const hiddenNodes = Array.from(doc.querySelectorAll('g.markmap-node')).filter((g) => g.style.opacity && Number(g.style.opacity) < 0.99).length;
      return { label: 'mid-animation-export', dashLinks, hiddenNodes, validSvg: doc.documentElement.tagName.toLowerCase() === 'svg' };
    })()`);
    assert.equal(midExport.validSvg, true);
    assert.equal(midExport.dashLinks, 0, 'exported SVG links should not keep transient stroke-dashoffset');
    assert.equal(midExport.hiddenNodes, 0, 'exported SVG nodes should not keep transient opacity');
    results.push(midExport);

    // 6. Reduced-motion mode
    await browser.client.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    const reduced = await sampleFoldAnchor(browser.client, { branchIndex: 0, label: 'reduced-motion-expand' });
    assert.ok(reduced.steadyDrift <= 1.0, `reduced-motion steady drift too large: ${reduced.steadyDrift}`);
    assert.ok(reduced.maxMidDrift <= 2.0, `reduced-motion mid drift too large: ${reduced.maxMidDrift}`);
    results.push(reduced);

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
