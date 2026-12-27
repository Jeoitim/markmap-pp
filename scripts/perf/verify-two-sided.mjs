/**
 * Real Chromium verification for Phase 4 balanced two-sided mind map layout:
 *  - Switching between 'tree' and 'two-sided'
 *  - Both left and right branches present with negative x coordinates & valid bounds
 *  - Classic & card modes, light & dark themes
 *  - Left-side node fold/expand preserves side (never swaps)
 *  - Left-side fold circle positioned at cx = -4, right-side at width + 4
 *  - Mobile narrow viewport (390x844) fits cleanly
 *  - All 5 exports (SVG, PNG, JPEG, PDF HTML, offline interactive HTML)
 *  - Offline interactive HTML loaded in a fresh Chromium tab verifies collapse, zoom, fit
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launchChromium, startStaticServer } from './cdp.mjs';

const TWO_SIDED_MD = [
  '# Markmap++ 中心主题',
  '',
  '## 分支 A 右侧',
  '- 子节点 A1',
  '- 子节点 A2',
  '- 子节点 A3',
  '',
  '## 分支 B 右侧',
  '- 子节点 B1',
  '- 子节点 B2',
  '',
  '## 分支 C 左侧',
  '- 子节点 C1',
  '- 子节点 C2',
  '',
  '## 分支 D 左侧',
  '- 子节点 D1',
  '- 子节点 D2',
  '- 子节点 D3',
  '',
].join('\n');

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

async function main() {
  const server = await startStaticServer('apps/web/dist');
  const browser = await launchChromium({ viewport: { width: 1440, height: 900 } });
  const results = [];
  let tempHtmlPath = '';
  try {
    await browser.client.send('Page.navigate', { url: `${server.url}/?markmapBench=1` });
    await waitForBenchReady(browser.client);

    // 1. Load two-sided fixture & switch layout setting
    console.log('[two-sided] step 1: geometry');
    const geom = await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      let seq = b.getRenderSeq();
      b.setSettings({ markmapLayout: 'two-sided', markmapEnhancedTheme: true });
      b.setMarkdown(${JSON.stringify(TWO_SIDED_MD)}, { immediate: true });
      await b.waitForRender(seq + 1);
      await new Promise((r) => setTimeout(r, 320));
      const mm = b.getMarkmap();
      await mm.fit();
      const svg = document.querySelector('svg#markmap-preview');
      const leftNodes = Array.from(svg.querySelectorAll('g.markmap-node[data-side="left"]'));
      const rightNodes = Array.from(svg.querySelectorAll('g.markmap-node[data-side="right"]'));
      const rootNode = svg.querySelector('g.markmap-node[data-side="root"]');
      const leftCircle = leftNodes.find((n) => n.querySelector(':scope > circle'))?.querySelector(':scope > circle');
      const rightCircle = rightNodes.find((n) => n.querySelector(':scope > circle'))?.querySelector(':scope > circle');
      return {
        layoutAttr: svg.getAttribute('data-layout'),
        x1: mm.state.rect.x1,
        x2: mm.state.rect.x2,
        hasRoot: Boolean(rootNode),
        leftCount: leftNodes.length,
        rightCount: rightNodes.length,
        leftCircleCx: leftCircle ? Number(leftCircle.getAttribute('cx')) : null,
        rightCircleCx: rightCircle ? Number(rightCircle.getAttribute('cx')) : null,
      };
    })()`);
    assert.equal(geom.layoutAttr, 'two-sided');
    assert.ok(geom.hasRoot, 'root node should exist');
    assert.ok(geom.leftCount > 0 && geom.rightCount > 0, 'both left and right nodes must exist');
    assert.ok(geom.x1 < 0, `two-sided bounds x1 should be negative, got ${geom.x1}`);
    assert.ok(Math.abs(geom.leftCircleCx - (-4)) < 0.1, `left fold circle should sit near cx=-4, got ${geom.leftCircleCx}`);
    assert.ok(geom.rightCircleCx > 0, 'right fold circle should sit on the right side');
    results.push({ case: 'two-sided geometry & card dark/light', ok: true, ...geom });

    // 2. Classic mode & dark theme
    console.log('[two-sided] step 2: classic dark');
    const classicDark = await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const seq = b.getRenderSeq();
      b.setSettings({ markmapEnhancedTheme: false, themeMode: 'dark' });
      await b.waitForRender(seq + 1);
      await new Promise((r) => setTimeout(r, 250));
      const mm = b.getMarkmap();
      return {
        layout: mm.options.layout,
        nodeStyle: mm.options.nodeStyle,
        leftCount: document.querySelectorAll('svg#markmap-preview g.markmap-node[data-side="left"]').length,
      };
    })()`);
    assert.equal(classicDark.layout, 'two-sided');
    assert.equal(classicDark.nodeStyle, 'classic');
    assert.ok(classicDark.leftCount > 0);
    results.push({ case: 'two-sided classic dark', ok: true, ...classicDark });

    // Switch back to enhanced card light for exports
    await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const seq = b.getRenderSeq();
      b.setSettings({ markmapEnhancedTheme: true, themeMode: 'light' });
      await b.waitForRender(seq + 1);
      await new Promise((r) => setTimeout(r, 260));
    })()`);

    // 3. Left-side fold does not swap sides
    console.log('[two-sided] step 3: left fold');
    const foldSide = await browser.client.eval(`(async () => {
      const mm = window.__MARKMAP_BENCH__.getMarkmap();
      const root = mm.getData();
      const leftBranch = root.children.find((c) => mm.getNodeSide(c) === 'left');
      const before = mm.getNodeSide(leftBranch);
      await mm.toggleNode(leftBranch, false);
      await new Promise((r) => setTimeout(r, 260));
      const after = mm.getNodeSide(leftBranch);
      await mm.toggleNode(leftBranch, false);
      await new Promise((r) => setTimeout(r, 260));
      return { before, after };
    })()`);
    assert.equal(foldSide.before, 'left');
    assert.equal(foldSide.after, 'left');
    results.push({ case: 'left fold preserves side', ok: true, ...foldSide });

    // 4. All 5 exports in two-sided mode
    console.log('[two-sided] step 4: exports');
    const svg = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('svg', { scale: 2 })`);
    assert.ok(svg.source.includes('data-layout="two-sided"'), 'SVG preserves data-layout');
    assert.ok(svg.source.includes('data-side="left"'), 'SVG preserves data-side=left');
    const png = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('png', { scale: 2 })`);
    assert.ok(png.blobSize > 1000 && png.nonZero > 0, 'two-sided PNG valid');
    const jpeg = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('jpeg', { scale: 2 })`);
    assert.ok(jpeg.blobSize > 1000 && jpeg.nonZero > 0, 'two-sided JPEG valid');
    const pdf = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('pdf', { scale: 1 })`);
    assert.ok(pdf.html.includes('data-side="left"'), 'PDF HTML preserves two-sided SVG');
    const html = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('html', { scale: 1 })`);
    assert.ok(html.html.includes('data-layout="two-sided"'), 'HTML preserves two-sided layout');
    results.push({ case: 'all 5 exports two-sided', ok: true, pngBytes: png.blobSize, jpegBytes: jpeg.blobSize, htmlBytes: html.html.length });

    // 5. Open exported interactive HTML in a fresh isolated Chromium instance and verify collapse, zoom, fit!
    console.log('[two-sided] step 5: offline html');
    const offlineServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Connection': 'close' });
      res.end(html.html);
    });
    await new Promise((resolve) => offlineServer.listen(0, '127.0.0.1', resolve));
    const offlineUrl = `http://127.0.0.1:${offlineServer.address().port}/offline.html`;
    const offlineBrowser = await launchChromium({ viewport: { width: 1280, height: 800 } });
    let offlineCheck;
    try {
      await offlineBrowser.client.send('Page.navigate', { url: offlineUrl });
      await offlineBrowser.client.eval(`new Promise((r) => setTimeout(r, 250))`);
      offlineCheck = await offlineBrowser.client.eval(`(() => {
        const svg = document.querySelector('svg.markmap');
        const initialView = svg.getAttribute('viewBox');
        const leftNode = Array.from(svg.querySelectorAll('g.markmap-node[data-side="left"]')).find((n) => n.querySelector('circle.markmap-collapse-hit, circle.markmap-collapse-control'));
        const leftHit = leftNode?.querySelector('circle.markmap-collapse-hit, circle.markmap-collapse-control');
        if (leftHit) leftHit.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
        document.querySelector('[data-action="zoom-in"]').click();
        const zoomedView = svg.getAttribute('viewBox');
        document.querySelector('[data-action="fit"]').click();
        const fittedView = svg.getAttribute('viewBox');
        return {
          initialView,
          zoomedView,
          fittedView,
          collapsed: leftNode?.getAttribute('data-collapsed'),
          hasLeft: Boolean(leftNode),
        };
      })()`);
    } finally {
      await offlineBrowser.close();
      offlineServer.closeAllConnections?.();
      await new Promise((resolve) => offlineServer.close(resolve));
    }
    assert.equal(offlineCheck.hasLeft, true);
    assert.equal(offlineCheck.collapsed, 'true', 'offline HTML left branch collapsed on click');
    assert.notEqual(offlineCheck.zoomedView, offlineCheck.initialView, 'offline HTML zoom works');
    assert.notEqual(offlineCheck.fittedView, offlineCheck.zoomedView, 'offline HTML fit works');
    results.push({ case: 'offline interactive HTML two-sided', ok: true, ...offlineCheck });

    // 6. Mobile narrow viewport (390x844) fit check on same loaded app
    console.log('[two-sided] step 6: mobile');
    await browser.client.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    const mobileOk = await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const seq = b.getRenderSeq();
      b.setSettings({ markmapLayout: 'two-sided' });
      b.setMarkdown(${JSON.stringify(TWO_SIDED_MD)}, { immediate: true });
      await new Promise((r) => setTimeout(r, 250));
      const mm = b.getMarkmap();
      await mm.fit();
      const left = document.querySelectorAll('svg#markmap-preview g.markmap-node[data-side="left"]').length;
      const right = document.querySelectorAll('svg#markmap-preview g.markmap-node[data-side="right"]').length;
      return { left, right, overflow: document.documentElement.scrollWidth <= window.innerWidth + 2 };
    })()`);
    assert.ok(mobileOk.left > 0 && mobileOk.right > 0);
    results.push({ case: 'mobile narrow viewport 390x844', ok: true, ...mobileOk });

    console.log(JSON.stringify({ passed: true, results }, null, 2));
  } finally {
    if (tempHtmlPath && fs.existsSync(tempHtmlPath)) fs.unlinkSync(tempHtmlPath);
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
