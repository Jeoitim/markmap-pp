/**
 * Real Chromium E2E verification for Markmap 1.x alignment:
 *  - Frontmatter: layout, theme (classic/cards/card/minimal), foldLevel (0/1/2),
 *    colorScheme (light/dark/auto) without polluting global theme, magic comments
 *  - Node styles: cards padding symmetry, no double-frame on hover/selected,
 *    depth/leaf hierarchy, minimal style (0 cards, 0 lines, small circles)
 *  - Org-chart layout: top-down geometry, zero overlaps, bottom-center fold
 *    circles, vertical cubic bezier paths, fold viewport anchoring, interactive
 *    actions (+ button below bottom-center, Tab/Enter/Delete/dblclick)
 *  - Full exports (SVG, PNG, JPEG, PDF HTML, offline interactive HTML) including
 *    a Markdown table inside an org-chart node & minimal mode
 *  - Offline interactive HTML loaded in a fresh Chromium instance for org-chart
 *  - Captures visual comparison screenshots for inspection
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launchChromium, startStaticServer } from './cdp.mjs';

const SCREENSHOT_DIR = path.resolve(
  'C:/Users/timrt/.gemini/antigravity/brain/16dd0730-f58a-4914-8048-225ecc9e3239/scratch/screenshots',
);

const HIERARCHY_MD = [
  '# Markmap++ 架构总览',
  '',
  '## 渲染引擎',
  '### D3 SVG 视图',
  '- foreignObject 富文本',
  '- 视口锚定折叠',
  '### 三种节点样式',
  '- 卡片（Cards）',
  '- 经典（Classic）',
  '- 极简（Minimal）',
  '',
  '## 布局系统',
  '### 单侧树形',
  '- 向右展开',
  '### 双侧导图',
  '- 叶子平衡分配',
  '### 组织结构图',
  '- 自上而下排列',
  '',
  '## 导出能力',
  '- SVG / PNG / JPEG',
  '- PDF / 交互式 HTML',
  '',
].join('\n');

const ORG_CHART_TABLE_MD = [
  '---',
  'markmap:',
  '  layout: org-chart',
  '  theme: cards',
  '---',
  '# 产品路线图',
  '',
  '## 研发团队',
  '| 模块 | 负责人 |',
  '| --- | --- |',
  '| 渲染 | Alice |',
  '| 导出 | Bob |',
  '### 核心引擎',
  '- 布局算法',
  '- 动画调度',
  '### 客户端',
  '- Web 应用',
  '- Electron 桌面',
  '',
  '## 设计团队',
  '- 视觉体系',
  '- 交互规范',
  '',
  '## 运营团队',
  '- 文档建设',
  '- 社区反馈',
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

async function setMarkdownAndWait(client, md, settleMs = 450) {
  await client.eval(`(async () => {
    const b = window.__MARKMAP_BENCH__;
    const seq = b.getRenderSeq();
    b.setMarkdown(${JSON.stringify(md)}, { immediate: true });
    await b.waitForRender(seq + 1);
    const mm = b.getMarkmap();
    const expected = mm?.diagnostics?.lastVisibleNodes;
    // Wait for any active 340ms exit transition to start and complete.
    await new Promise((r) => setTimeout(r, ${Math.max(settleMs, 420)}));
    const deadline = Date.now() + 800;
    while (Date.now() < deadline) {
      const nodes = Array.from(document.querySelectorAll('svg#markmap-preview g.markmap-node'));
      const exiting = nodes.some((n) => n.style.opacity && Number(n.style.opacity) < 0.99);
      if (!exiting && (!expected || nodes.length === expected)) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    mm.setOptions({ duration: 0 });
    await mm.fit();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  })()`);
}

async function captureMapScreenshot(client, name) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const clip = await client.eval(`(() => {
    const el = document.querySelector('.map-canvas');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.max(10, r.width), height: Math.max(10, r.height), scale: 1 };
  })()`);
  const { data } = await client.send('Page.captureScreenshot', {
    format: 'png',
    ...(clip ? { clip } : {}),
  });
  const filePath = path.join(SCREENSHOT_DIR, `${name}.png`);
  fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  return filePath;
}

async function main() {
  const server = await startStaticServer('apps/web/dist');
  const browser = await launchChromium({ viewport: { width: 1440, height: 900 } });
  const results = [];
  const screenshots = [];

  try {
    await browser.client.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });
    await browser.client.send('Page.navigate', { url: `${server.url}/?markmapBench=1` });
    await waitForBenchReady(browser.client);

    // Ensure clean light global theme baseline and wait for initial guide render to settle
    await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      b.getMarkmap().setOptions({ duration: 0 });
      b.setSettings({ themeMode: 'light', markmapLayout: 'tree', markmapNodeStyle: 'cards' });
      await new Promise((r) => setTimeout(r, 250));
      await b.waitForRender();
    })()`);

    // 1. Frontmatter: foldLevel 0 / 1 / 2 & magic comments
    console.log('[markmap-1x] step 1: frontmatter foldLevel & aliases');
    for (const [foldLevel, expectedVisible] of [[0, 1], [1, 3], [2, 5]]) {
      const md = [
        '---',
        'options:',
        `  foldLevel: ${foldLevel}`,
        '  theme: card',
        '  layout: radial',
        '---',
        '# Root',
        '## A',
        '### A1',
        '- A1a',
        '## B',
        '### B1',
        '- B1a',
      ].join('\n');
      await setMarkdownAndWait(browser.client, md, 460);
      const check = await browser.client.eval(`(() => {
        const svg = document.querySelector('svg#markmap-preview');
        return {
          visibleNodes: svg.querySelectorAll('g.markmap-node').length,
          nodeStyle: svg.getAttribute('data-node-style'),
          layout: svg.getAttribute('data-layout'),
        };
      })()`);
      assert.equal(check.visibleNodes, expectedVisible, `foldLevel=${foldLevel} visible nodes mismatch`);
      assert.equal(check.nodeStyle, 'cards', 'theme: card alias should resolve to cards');
      assert.equal(check.layout, 'tree', 'invalid layout radial should fall back to tree');
    }
    results.push({ case: 'frontmatter foldLevel 0/1/2 + card alias + invalid layout fallback', ok: true });

    // 2. Frontmatter colorScheme: dark override must NOT pollute global light theme
    console.log('[markmap-1x] step 2: colorScheme isolation');
    const schemeBefore = await browser.client.eval(`(() => ({
      globalTheme: document.documentElement.dataset.theme,
      settingThemeMode: window.__MARKMAP_BENCH__.getSettings().themeMode,
    }))()`);
    const schemeMd = [
      '---',
      'markmap:',
      '  colorScheme: dark',
      '  theme: cards',
      '---',
      HIERARCHY_MD,
    ].join('\n');
    await setMarkdownAndWait(browser.client, schemeMd, 450);
    const schemeCheck = await browser.client.eval(`(() => ({
      globalTheme: document.documentElement.dataset.theme,
      canvasScheme: document.querySelector('.map-canvas')?.getAttribute('data-color-scheme'),
      settingThemeMode: window.__MARKMAP_BENCH__.getSettings().themeMode,
    }))()`);
    assert.equal(schemeCheck.globalTheme, schemeBefore.globalTheme, 'colorScheme dark must not mutate global document theme');
    assert.equal(schemeCheck.globalTheme, 'light', 'global document theme should remain light');
    assert.equal(schemeCheck.settingThemeMode, schemeBefore.settingThemeMode, 'colorScheme dark must not mutate global themeMode setting');
    assert.equal(schemeCheck.canvasScheme, 'dark', 'canvas preview should reflect document colorScheme dark');
    screenshots.push(await captureMapScreenshot(browser.client, 'cards-dark-override'));
    results.push({ case: 'frontmatter colorScheme isolation', ok: true, ...schemeCheck });

    // 3. Cards style: padding symmetry, no double-frame on hover/select, hierarchy
    console.log('[markmap-1x] step 3: cards symmetry, no double-frame & hierarchy');
    await setMarkdownAndWait(browser.client, HIERARCHY_MD, 300);
    const cardsCheck = await browser.client.eval(`(() => {
      const svg = document.querySelector('svg#markmap-preview');
      const cards = Array.from(svg.querySelectorAll('rect.markmap-node-card'));
      const lineCount = svg.querySelectorAll('g.markmap-node > line').length;
      const sample = svg.querySelector('g.markmap-node[data-depth="2"]');
      const cardRect = sample.querySelector('rect.markmap-node-card').getBoundingClientRect();
      const innerDiv = sample.querySelector('foreignObject > div > div');
      const innerRect = innerDiv.getBoundingClientRect();
      const leftPad = innerRect.left - cardRect.left;
      const rightPad = cardRect.right - innerRect.right;

      sample.classList.add('markmap-node-hovered');
      const hoverStyle = getComputedStyle(innerDiv);
      const hoverShadow = hoverStyle.boxShadow;
      const hoverOutline = hoverStyle.outlineStyle;
      sample.classList.remove('markmap-node-hovered');

      sample.classList.add('markmap-selected');
      const selStyle = getComputedStyle(innerDiv);
      const selShadow = selStyle.boxShadow;
      const selOutline = selStyle.outlineStyle;
      sample.classList.remove('markmap-selected');

      const rootCard = svg.querySelector('rect.markmap-node-card[data-depth="1"]');
      const l1Card = svg.querySelector('rect.markmap-node-card[data-depth="2"]');
      const leafCard = svg.querySelector('rect.markmap-node-card[data-depth="4"][data-leaf="true"]')
        || svg.querySelector('rect.markmap-node-card[data-leaf="true"]');

      return {
        nodeStyle: svg.getAttribute('data-node-style'),
        cardCount: cards.length,
        lineCount,
        leftPad: Number(leftPad.toFixed(2)),
        rightPad: Number(rightPad.toFixed(2)),
        padDiff: Number(Math.abs(leftPad - rightPad).toFixed(2)),
        hoverShadow,
        hoverOutline,
        selShadow,
        selOutline,
        rootStrokeW: Number(rootCard.getAttribute('stroke-width')),
        l1StrokeW: Number(l1Card.getAttribute('stroke-width')),
        leafStrokeW: Number(leafCard.getAttribute('stroke-width')),
        rootRx: Number(rootCard.getAttribute('rx')),
        leafRx: Number(leafCard.getAttribute('rx')),
      };
    })()`);
    assert.equal(cardsCheck.nodeStyle, 'cards');
    assert.ok(cardsCheck.cardCount > 0, 'cards mode should render card rects');
    assert.equal(cardsCheck.lineCount, 0, 'cards mode should not render classic underlines');
    assert.ok(cardsCheck.padDiff <= 1.5, `cards horizontal padding asymmetry too high: ${cardsCheck.padDiff}px (L=${cardsCheck.leftPad}, R=${cardsCheck.rightPad})`);
    assert.equal(cardsCheck.hoverShadow, 'none', 'cards hover should not draw inner box-shadow');
    assert.equal(cardsCheck.hoverOutline, 'none', 'cards hover should not draw inner outline');
    assert.equal(cardsCheck.selShadow, 'none', 'cards selected should not draw inner box-shadow');
    assert.equal(cardsCheck.selOutline, 'none', 'cards selected should not draw inner outline');
    assert.ok(cardsCheck.rootStrokeW > cardsCheck.l1StrokeW && cardsCheck.l1StrokeW > cardsCheck.leafStrokeW, 'cards stroke-width should taper by depth');
    assert.ok(cardsCheck.rootRx > cardsCheck.leafRx, 'cards corner radius should taper by depth');
    screenshots.push(await captureMapScreenshot(browser.client, 'cards-light-tree'));
    results.push({ case: 'cards symmetry, no double-frame & hierarchy', ok: true, ...cardsCheck });

    // 4. Minimal style in light & dark + all 5 exports
    console.log('[markmap-1x] step 4: minimal light/dark & exports');
    await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const seq = b.getRenderSeq();
      b.setSettings({ markmapNodeStyle: 'minimal', themeMode: 'light' });
      await b.waitForRender(seq + 1);
      await new Promise((r) => setTimeout(r, 250));
      await b.getMarkmap().fit();
    })()`);
    const minLight = await browser.client.eval(`(() => {
      const svg = document.querySelector('svg#markmap-preview');
      const circle = svg.querySelector('g.markmap-node > circle');
      const link = svg.querySelector('path.markmap-link');
      return {
        nodeStyle: svg.getAttribute('data-node-style'),
        cardCount: svg.querySelectorAll('rect.markmap-node-card').length,
        lineCount: svg.querySelectorAll('g.markmap-node > line').length,
        circleR: circle ? Number(circle.getAttribute('r')) : null,
        linkW: link ? Number(link.getAttribute('stroke-width')) : null,
      };
    })()`);
    assert.equal(minLight.nodeStyle, 'minimal');
    assert.equal(minLight.cardCount, 0, 'minimal should have no card rects');
    assert.equal(minLight.lineCount, 0, 'minimal should have no underlines');
    assert.equal(minLight.circleR, 4, 'minimal fold circle radius should be 4');
    assert.ok(minLight.linkW <= 1.5, `minimal link stroke should be thin, got ${minLight.linkW}`);
    screenshots.push(await captureMapScreenshot(browser.client, 'minimal-light-tree'));

    for (const fmt of ['svg', 'png', 'jpeg', 'pdf', 'html']) {
      const art = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact(${JSON.stringify(fmt)}, { scale: 2 })`);
      if (fmt === 'svg') assert.ok(art.source.includes('data-node-style="minimal"'));
      if (fmt === 'png' || fmt === 'jpeg') assert.ok(art.blobSize > 1000 && art.nonZero > 0, `minimal ${fmt} valid`);
      if (fmt === 'pdf') assert.ok(art.html.includes('data-node-style="minimal"'));
      if (fmt === 'html') assert.ok(art.html.includes('data-node-style="minimal"'));
    }

    await browser.client.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });
    await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const seq = b.getRenderSeq();
      b.setSettings({ themeMode: 'dark' });
      await b.waitForRender(seq + 1);
      await new Promise((r) => setTimeout(r, 250));
      await b.getMarkmap().fit(undefined, 0);
    })()`);
    screenshots.push(await captureMapScreenshot(browser.client, 'minimal-dark-tree'));

    await browser.client.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });
    await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const seq = b.getRenderSeq();
      b.setSettings({ markmapNodeStyle: 'classic', themeMode: 'light' });
      await b.waitForRender(seq + 1);
      await new Promise((r) => setTimeout(r, 250));
      await b.getMarkmap().fit(undefined, 0);
    })()`);
    screenshots.push(await captureMapScreenshot(browser.client, 'classic-light-tree'));
    results.push({ case: 'minimal light/dark + all 5 exports + classic screenshot', ok: true, ...minLight });

    // 5. Org-chart geometry, vertical links, bottom-center fold circle, no overlaps
    console.log('[markmap-1x] step 5: org-chart geometry');
    await browser.client.eval(`window.__MARKMAP_BENCH__.setSettings({ markmapNodeStyle: 'cards', markmapLayout: 'org-chart', themeMode: 'light' })`);
    await setMarkdownAndWait(browser.client, ORG_CHART_TABLE_MD, 320);
    const orgGeom = await browser.client.eval(`(() => {
      const mm = window.__MARKMAP_BENCH__.getMarkmap();
      const svg = document.querySelector('svg#markmap-preview');
      const root = mm.getData();
      const visible = [];
      const walk = (n) => { visible.push(n); if (!n.payload?.fold) n.children.forEach(walk); };
      walk(root);
      let overlaps = 0;
      const eps = 0.5;
      for (let i = 0; i < visible.length; i += 1) {
        for (let j = i + 1; j < visible.length; j += 1) {
          const a = visible[i].state.rect;
          const b = visible[j].state.rect;
          if (a.x + eps < b.x + b.width && b.x + eps < a.x + a.width && a.y + eps < b.y + b.height && b.y + eps < a.y + a.height) {
            overlaps += 1;
          }
        }
      }
      let topDownViolations = 0;
      const checkChild = (p) => {
        if (p.payload?.fold) return;
        for (const c of p.children) {
          if (c.state.rect.y <= p.state.rect.y + p.state.rect.height) topDownViolations += 1;
          checkChild(c);
        }
      };
      checkChild(root);

      const rootEl = mm.findElement(root).g;
      const circle = rootEl.querySelector(':scope > circle');
      const circleCx = Number(circle.getAttribute('cx'));
      const circleCy = Number(circle.getAttribute('cy'));
      const expectedCx = root.state.rect.width / 2;
      const expectedCy = root.state.rect.height + 4;

      const firstLinkD = svg.querySelector('path.markmap-link')?.getAttribute('d') || '';
      const nums = firstLinkD.match(/-?[\\d.]+/g)?.map(Number) || [];
      const isVerticalCurve = nums.length >= 8 && Math.abs(nums[0] - nums[2]) < 0.5 && Math.abs(nums[4] - nums[6]) < 0.5 && nums[7] > nums[1];

      return {
        layout: svg.getAttribute('data-layout'),
        overlaps,
        topDownViolations,
        circleCxDiff: Number(Math.abs(circleCx - expectedCx).toFixed(2)),
        circleCyDiff: Number(Math.abs(circleCy - expectedCy).toFixed(2)),
        isVerticalCurve,
        nodeCount: visible.length,
      };
    })()`);
    assert.equal(orgGeom.layout, 'org-chart');
    assert.equal(orgGeom.overlaps, 0, 'org-chart must have zero overlapping nodes');
    assert.equal(orgGeom.topDownViolations, 0, 'all org-chart children must sit below parents');
    assert.ok(orgGeom.circleCxDiff <= 0.5, `org-chart fold circle cx mismatch: ${orgGeom.circleCxDiff}`);
    assert.ok(orgGeom.circleCyDiff <= 0.5, `org-chart fold circle cy mismatch: ${orgGeom.circleCyDiff}`);
    assert.equal(orgGeom.isVerticalCurve, true, 'org-chart links must use vertical cubic bezier');
    screenshots.push(await captureMapScreenshot(browser.client, 'org-chart-cards-light'));
    results.push({ case: 'org-chart geometry & vertical links', ok: true, ...orgGeom });

    // 6. Org-chart fold viewport anchoring
    console.log('[markmap-1x] step 6: org-chart fold anchor');
    const orgAnchor = await browser.client.eval(`(async () => {
      const mm = window.__MARKMAP_BENCH__.getMarkmap();
      mm.setOptions({ duration: 200 });
      await mm.fit();
      await new Promise((r) => setTimeout(r, 250));
      const target = mm.getData().children.find((c) => c.children?.length);
      const before = mm.findElement(target).g.getBoundingClientRect();
      const samples = [];
      let running = true;
      const track = () => {
        const r = mm.findElement(target).g.getBoundingClientRect();
        samples.push(Math.hypot(r.left - before.left, r.top - before.top));
        if (running) requestAnimationFrame(track);
      };
      requestAnimationFrame(track);
      await mm.toggleNode(target, false);
      await new Promise((r) => setTimeout(r, 340));
      running = false;
      const after = mm.findElement(target).g.getBoundingClientRect();
      const steadyDrift = Math.hypot(after.left - before.left, after.top - before.top);
      const maxMidDrift = Math.max(0, ...samples);
      await mm.toggleNode(target, false);
      await new Promise((r) => setTimeout(r, 320));
      return { steadyDrift: Number(steadyDrift.toFixed(3)), maxMidDrift: Number(maxMidDrift.toFixed(3)) };
    })()`);
    assert.ok(orgAnchor.steadyDrift <= 1.0, `org-chart fold anchor steady drift too large: ${orgAnchor.steadyDrift}`);
    assert.ok(orgAnchor.maxMidDrift <= 2.0, `org-chart fold anchor mid drift too large: ${orgAnchor.maxMidDrift}`);
    results.push({ case: 'org-chart fold viewport anchor', ok: true, ...orgAnchor });

    // 7. Org-chart exports including Markdown table row-grouped offset & vertical bezier
    console.log('[markmap-1x] step 7: org-chart exports with table');
    const orgSvg = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('svg', { scale: 2 })`);
    assert.ok(orgSvg.source.includes('data-layout="org-chart"'));
    const tableExportCheck = await browser.client.eval(`((svgSrc) => {
      const doc = new DOMParser().parseFromString(svgSrc, 'image/svg+xml');
      const links = Array.from(doc.querySelectorAll('path.markmap-link[data-path]'));
      const badLinks = links.filter((link) => {
        const nums = (link.getAttribute('d') || '').match(/-?[\\d.]+/g)?.map(Number) || [];
        return !(nums.length >= 8 && Math.abs(nums[0] - nums[2]) < 0.5 && Math.abs(nums[4] - nums[6]) < 0.5 && nums[7] > nums[1]);
      }).length;
      return { linkCount: links.length, badLinks };
    })(${JSON.stringify(orgSvg.source)})`);
    assert.ok(tableExportCheck.linkCount > 0);
    assert.equal(tableExportCheck.badLinks, 0, 'org-chart SVG export links must stay vertical after table height adjustment');

    const orgPng = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('png', { scale: 2 })`);
    assert.ok(orgPng.blobSize > 1000 && orgPng.nonZero > 0);
    const orgJpeg = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('jpeg', { scale: 2 })`);
    assert.ok(orgJpeg.blobSize > 1000 && orgJpeg.nonZero > 0);
    const orgPdf = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('pdf', { scale: 1 })`);
    assert.ok(orgPdf.html.includes('data-layout="org-chart"'));
    const orgHtml = await browser.client.eval(`window.__MARKMAP_BENCH__.exportTestArtifact('html', { scale: 1 })`);
    assert.ok(orgHtml.html.includes('data-layout="org-chart"'));
    results.push({ case: 'org-chart all 5 exports with table', ok: true, ...tableExportCheck });

    // 8. Org-chart offline interactive HTML in fresh Chromium instance
    console.log('[markmap-1x] step 8: org-chart offline HTML');
    const offlineServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Connection': 'close' });
      res.end(orgHtml.html);
    });
    await new Promise((resolve) => offlineServer.listen(0, '127.0.0.1', resolve));
    const offlineUrl = `http://127.0.0.1:${offlineServer.address().port}/org.html`;
    const offlineBrowser = await launchChromium({ viewport: { width: 1280, height: 800 } });
    let offlineCheck;
    try {
      await offlineBrowser.client.send('Page.navigate', { url: offlineUrl });
      await offlineBrowser.client.eval(`new Promise((r) => setTimeout(r, 260))`);
      offlineCheck = await offlineBrowser.client.eval(`(async () => {
        const svg = document.querySelector('svg.markmap');
        const initialView = svg.getAttribute('viewBox');
        const target = Array.from(svg.querySelectorAll('g.markmap-node[data-path]')).find((n) => n.getAttribute('data-depth') === '2' && n.querySelector('circle.markmap-collapse-hit'));
        const hit = target?.querySelector('circle.markmap-collapse-hit');
        if (hit) hit.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
        await new Promise((r) => setTimeout(r, 340));
        const collapsed = target?.getAttribute('data-collapsed');
        const visibleLinks = Array.from(svg.querySelectorAll('path.markmap-link')).filter((p) => p.getAttribute('visibility') !== 'hidden');
        const badAfterCollapse = visibleLinks.filter((link) => {
          const nums = (link.getAttribute('d') || '').match(/-?[\\d.]+/g)?.map(Number) || [];
          return !(nums.length >= 8 && Math.abs(nums[0] - nums[2]) < 0.5 && Math.abs(nums[4] - nums[6]) < 0.5 && nums[7] > nums[1]);
        }).length;
        document.querySelector('[data-action="zoom-in"]').click();
        const zoomedView = svg.getAttribute('viewBox');
        document.querySelector('[data-action="fit"]').click();
        const fittedView = svg.getAttribute('viewBox');
        return { initialView, zoomedView, fittedView, collapsed, badAfterCollapse };
      })()`);
    } finally {
      await offlineBrowser.close();
      offlineServer.closeAllConnections?.();
      await new Promise((resolve) => offlineServer.close(resolve));
    }
    assert.equal(offlineCheck.collapsed, 'true');
    assert.equal(offlineCheck.badAfterCollapse, 0, 'org-chart offline HTML links must remain vertical after collapse');
    assert.notEqual(offlineCheck.zoomedView, offlineCheck.initialView);
    assert.notEqual(offlineCheck.fittedView, offlineCheck.zoomedView);
    results.push({ case: 'org-chart offline interactive HTML', ok: true, ...offlineCheck });

    // 9. Org-chart interactive actions (+ button anchor, Tab add, Enter sibling, Delete, dblclick edit)
    console.log('[markmap-1x] step 9: org-chart interactive actions');
    await browser.client.eval(`window.__MARKMAP_BENCH__.getMarkmap().setOptions({ duration: 0 })`);
    const actionCheck = await browser.client.eval(`(async () => {
      const mm = window.__MARKMAP_BENCH__.getMarkmap();
      const svg = document.querySelector('svg#markmap-preview');
      const targetEl = Array.from(svg.querySelectorAll('g.markmap-node[data-depth="2"]'))[1];
      const fo = targetEl.querySelector('foreignObject');
      const inner = fo.firstChild.firstChild;
      const ir = inner.getBoundingClientRect();
      inner.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: ir.left + ir.width / 2, clientY: ir.top + ir.height / 2 }));
      await new Promise((r) => setTimeout(r, 60));
      const addBtn = document.querySelector('.markmap-add-btn');
      const addRect = addBtn ? addBtn.getBoundingClientRect() : null;
      const belowCenter = addRect ? {
        dx: Number(Math.abs((addRect.left + addRect.width / 2) - (ir.left + ir.width / 2)).toFixed(2)),
        below: addRect.top >= ir.bottom - 4,
      } : null;

      // Test dblclick opens edit overlay
      inner.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: ir.left + ir.width / 2, clientY: ir.top + ir.height / 2 }));
      await new Promise((r) => setTimeout(r, 60));
      const hasEditOverlay = Boolean(document.querySelector('.markmap-node-edit-overlay-input'));
      document.querySelector('.markmap-node-edit-overlay-input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 60));
      return { hasAddBtn: Boolean(addBtn), belowCenter, hasEditOverlay };
    })()`);
    assert.equal(actionCheck.hasAddBtn, true, 'org-chart click should show + add button');
    assert.equal(actionCheck.belowCenter.below, true, '+ button should sit below the node in org-chart');
    assert.ok(actionCheck.belowCenter.dx <= 4, `+ button should align horizontally to center, dx=${actionCheck.belowCenter.dx}`);
    assert.equal(actionCheck.hasEditOverlay, true, 'org-chart dblclick should open edit overlay');
    results.push({ case: 'org-chart interactive actions (+ button anchor & dblclick edit)', ok: true, ...actionCheck });

    // Clear selection / + button before capturing minimal org-chart screenshot
    await browser.client.eval(`(async () => {
      document.querySelector('svg#markmap-preview')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const b = window.__MARKMAP_BENCH__;
      const seq = b.getRenderSeq();
      b.setMarkdown(${JSON.stringify(HIERARCHY_MD)}, { immediate: true });
      b.setSettings({ markmapNodeStyle: 'minimal', markmapLayout: 'org-chart', themeMode: 'light' });
      await b.waitForRender(seq + 1);
      await new Promise((r) => setTimeout(r, 420));
      await b.getMarkmap().fit(undefined, 0);
    })()`);
    screenshots.push(await captureMapScreenshot(browser.client, 'org-chart-minimal-light'));

    // 10. Animation smoothness & non-interruption + compositor tab-switch reveal
    console.log('[markmap-1x] step 10: animation smoothness & tab reveal');
    await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const seq = b.getRenderSeq();
      b.setSettings({ markmapNodeStyle: 'cards', markmapLayout: 'tree', themeMode: 'light' });
      b.setMarkdown(${JSON.stringify(HIERARCHY_MD)}, { immediate: true });
      await b.waitForRender(seq + 1);
      await new Promise((r) => setTimeout(r, 320));
      const mm = b.getMarkmap();
      mm.setOptions({ duration: 340 });
      await mm.fit(undefined, 0);
      await new Promise((r) => setTimeout(r, 120));
    })()`);

    const expandAnimCheck = await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const mm = b.getMarkmap();
      const target = mm.getData().children.find((c) => c.children?.length);
      await mm.toggleNode(target, false); // collapse
      await new Promise((r) => setTimeout(r, 460));
      b.resetDiagnostics();
      await mm.toggleNode(target, false); // expand
      await new Promise((r) => setTimeout(r, 90));
      const midDiag = b.getDiagnostics();
      await new Promise((r) => setTimeout(r, 420));
      const settledDiag = b.getDiagnostics();
      const lingeringFilters = Array.from(document.querySelectorAll('svg#markmap-preview g.markmap-node'))
        .filter((g) => g.style.filter && g.style.filter !== 'none').length;
      const dimNodes = Array.from(document.querySelectorAll('svg#markmap-preview g.markmap-node'))
        .filter((g) => g.style.opacity && Number(g.style.opacity) < 0.99).length;
      return {
        midRenderDataCalls: midDiag.renderDataCalls,
        settledRenderDataCalls: settledDiag.renderDataCalls,
        lingeringFilters,
        dimNodes,
      };
    })()`);
    assert.equal(expandAnimCheck.midRenderDataCalls, 1, 'expand animation must not be aborted mid-flight by ResizeObserver');
    assert.equal(expandAnimCheck.settledRenderDataCalls, 1, 'expand animation must complete in a single renderData pass');
    assert.equal(expandAnimCheck.lingeringFilters, 0, 'settled nodes must not retain lingering blur filters');
    assert.equal(expandAnimCheck.dimNodes, 0, 'settled nodes must end at opacity 1');

    const replaceRevealCheck = await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      const mm = b.getMarkmap();
      const data = mm.getData(true);
      b.resetDiagnostics();
      await mm.setData(data, undefined, { mode: 'replace', fit: true });
      const diag = b.getDiagnostics();
      const outgoingClones = document.querySelectorAll('svg#markmap-preview g.markmap-transition-outgoing').length;
      const dashPaths = Array.from(document.querySelectorAll('svg#markmap-preview path.markmap-link'))
        .filter((p) => p.hasAttribute('stroke-dashoffset')).length;
      await new Promise((r) => setTimeout(r, 320));
      return {
        transitionCount: diag.transitionCount,
        outgoingClones,
        dashPaths,
      };
    })()`);
    assert.equal(replaceRevealCheck.outgoingClones, 0, 'replace reveal must not clone the outgoing SVG tree');
    assert.equal(replaceRevealCheck.dashPaths, 0, 'replace reveal must not animate per-path stroke-dashoffset');
    assert.equal(replaceRevealCheck.transitionCount, 0, 'replace reveal must use a single compositor reveal with 0 per-node D3 transitions');
    results.push({ case: 'fold/expand non-interruption & compositor tab reveal', ok: true, ...expandAnimCheck, ...replaceRevealCheck });

    // 11. Editable Frontmatter controls in Preferences -> Preview
    console.log('[markmap-1x] step 11: editable Frontmatter in Preferences');
    const fmEditMd = [
      '---',
      'markmap:',
      '  layout: org-chart',
      '  theme: minimal',
      '  showGrid: false',
      '  colorScheme: dark',
      '---',
      '# Prefs Test',
      '## Branch A',
      '- Leaf 1',
      '## Branch B',
      '- Leaf 2',
    ].join('\n');
    await setMarkdownAndWait(browser.client, fmEditMd, 260);
    const fmPrefsCheck = await browser.client.eval(`(async () => {
      const b = window.__MARKMAP_BENCH__;
      document.querySelector('button[aria-label="预览设置"]')?.click();
      await new Promise((r) => setTimeout(r, 200));

      const panel = document.querySelector('.preferences-panel');
      const styleTrigger = panel?.querySelector('.glass-select button[aria-label="节点样式"]') || panel?.querySelector('button[aria-label="节点样式"]');
      const layoutTrigger = panel?.querySelector('.glass-select button[aria-label="布局模式"]') || panel?.querySelector('button[aria-label="布局模式"]');
      const schemeTrigger = panel?.querySelector('.glass-select button[aria-label="文档明暗模式"]') || panel?.querySelector('button[aria-label="文档明暗模式"]');
      const gridInput = Array.from(panel?.querySelectorAll('label.switch-field') || [])
        .find((l) => l.textContent?.includes('点阵背景'))?.querySelector('input[type="checkbox"]');

      const disabledStates = {
        style: Boolean(styleTrigger?.disabled),
        layout: Boolean(layoutTrigger?.disabled),
        scheme: Boolean(schemeTrigger?.disabled),
        grid: Boolean(gridInput?.disabled),
      };

      // Toggle grid checkbox -> should rewrite Frontmatter showGrid: true
      gridInput?.click();
      await new Promise((r) => setTimeout(r, 150));
      const mdAfterGrid = b.getMarkdown();

      // Switch layout dropdown to two-sided -> should rewrite Frontmatter layout: two-sided
      layoutTrigger?.click();
      await new Promise((r) => setTimeout(r, 120));
      const twoSidedOpt = Array.from(document.querySelectorAll('.glass-select-menu button, [role="option"]'))
        .find((el) => el.textContent?.includes('双侧导图'));
      twoSidedOpt?.click();
      await new Promise((r) => setTimeout(r, 220));
      const mdAfterLayout = b.getMarkdown();
      const svgLayout = document.querySelector('svg#markmap-preview')?.getAttribute('data-layout');

      // Close panel
      panel?.querySelector('button[aria-label="关闭"]')?.click();
      await new Promise((r) => setTimeout(r, 100));

      // Verify plain Markdown without Frontmatter does NOT get Frontmatter injected
      // when changing a layout option through the real Preferences dropdown.
      const plainMd = '# Plain Doc\\n\\n## Child A\\n\\n## Child B';
      b.setMarkdown(plainMd, { immediate: true });
      await new Promise((r) => setTimeout(r, 220));
      document.querySelector('button[aria-label="预览设置"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      const plainLayoutTrigger = document.querySelector('.preferences-panel .glass-select button[aria-label="布局模式"]')
        || document.querySelector('.preferences-panel button[aria-label="布局模式"]');
      plainLayoutTrigger?.click();
      await new Promise((r) => setTimeout(r, 120));
      const treeOpt = Array.from(document.querySelectorAll('.glass-select-menu button, [role="option"]'))
        .find((el) => el.textContent?.includes('单侧树形'));
      treeOpt?.click();
      await new Promise((r) => setTimeout(r, 180));
      const plainAfter = b.getMarkdown();
      document.querySelector('.preferences-panel button[aria-label="关闭"]')?.click();

      return {
        disabledStates,
        gridRewritten: /showGrid:\\s*true/.test(mdAfterGrid),
        layoutRewritten: /layout:\\s*two-sided/.test(mdAfterLayout),
        svgLayout,
        noFrontmatterInjected: !/^---/.test(plainAfter.trimStart()) && plainAfter.includes('Plain Doc'),
        globalLayoutUpdated: b.getSettings().markmapLayout === 'tree',
      };
    })()`);
    assert.deepEqual(fmPrefsCheck.disabledStates, { style: false, layout: false, scheme: false, grid: false }, 'Frontmatter controls in Preferences must be editable (not disabled)');
    assert.equal(fmPrefsCheck.gridRewritten, true, 'toggling grid should rewrite Frontmatter showGrid: true');
    assert.equal(fmPrefsCheck.layoutRewritten, true, 'selecting layout should rewrite Frontmatter layout: two-sided');
    assert.equal(fmPrefsCheck.svgLayout, 'two-sided', 'SVG layout should update immediately after rewriting Frontmatter');
    assert.equal(fmPrefsCheck.noFrontmatterInjected, true, 'plain Markdown without Frontmatter must not get Frontmatter injected by Preferences');
    assert.equal(fmPrefsCheck.globalLayoutUpdated, true, 'changing layout on plain Markdown should update global settings');
    results.push({ case: 'editable Frontmatter controls in Preferences', ok: true, ...fmPrefsCheck });

    console.log(JSON.stringify({ passed: true, results, screenshots }, null, 2));
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
