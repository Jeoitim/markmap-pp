/**
 * Real Chromium performance benchmark harness for Markmap++.
 * Drives the production-built Web app (apps/web/dist) over CDP using Node 24
 * built-in WebSocket. Zero mocked browser measurements.
 *
 * Usage:
 *   node scripts/perf/run-perf.mjs --output scripts/perf/results/baseline.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { launchChromium, median, percentile, startStaticServer } from './cdp.mjs';
import { buildFixtureMarkdown } from './fixtures.mjs';

function parseArgs(argv) {
  const args = {
    dist: 'apps/web/dist',
    output: 'scripts/perf/results/latest.json',
    iterations: 3,
    warmup: 1,
    fixtures: ['mixed-100', 'mixed-500', 'mixed-1000', 'mixed-3000', 'shallow-wide-500', 'deep-narrow-500', 'rich-mixed'],
    interactionFixtures: ['mixed-100', 'mixed-500', 'mixed-1000', 'mixed-3000'],
    layout: 'tree',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dist') args.dist = argv[++i];
    else if (arg === '--output') args.output = argv[++i];
    else if (arg === '--iterations') args.iterations = Number(argv[++i]);
    else if (arg === '--warmup') args.warmup = Number(argv[++i]);
    else if (arg === '--layout') args.layout = argv[++i];
    else if (arg === '--fixtures') args.fixtures = argv[++i].split(',');
    else if (arg === '--interaction-fixtures') args.interactionFixtures = argv[++i].split(',');
  }
  return args;
}

function getGitSha() {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function summarizeRuns(runs) {
  const keys = Object.keys(runs[0] || {}).filter((k) => typeof runs[0][k] === 'number');
  const summary = {};
  for (const k of keys) {
    const vals = runs.map((r) => r[k]);
    summary[k] = {
      median: Number(median(vals).toFixed(2)),
      min: Number(Math.min(...vals).toFixed(2)),
      max: Number(Math.max(...vals).toFixed(2)),
    };
  }
  return { summary, runs };
}

async function waitForBenchReady(client) {
  await client.eval(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 20000;
    const tick = () => {
      const b = window.__MARKMAP_BENCH__;
      if (b && b.isReady()) { resolve(true); return; }
      if (Date.now() > deadline) { reject(new Error('Bench bridge did not become ready')); return; }
      setTimeout(tick, 50);
    };
    tick();
  })`);
  await client.eval(`document.fonts ? document.fonts.ready.then(() => true) : true`);
}

async function measureInitialRender(client, markdown, layout) {
  return client.eval(`(async () => {
    const bench = window.__MARKMAP_BENCH__;
    // Reset to a tiny doc first so initial render is genuinely measured.
    let seq = bench.getRenderSeq();
    bench.setSettings({ markmapLayout: ${JSON.stringify(layout)} });
    bench.setMarkdown('# reset\\n', { immediate: true });
    await bench.waitForRender(seq + 1);
    await new Promise((r) => setTimeout(r, 260));

    let longTasks = 0;
    let longTaskTotalMs = 0;
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > 50) { longTasks += 1; longTaskTotalMs += entry.duration; }
        }
      });
      observer.observe({ type: 'longtask', buffered: false });
    } catch {}

    bench.resetDiagnostics();
    seq = bench.getRenderSeq();
    const t0 = performance.now();
    bench.setMarkdown(${JSON.stringify(markdown)}, { immediate: true });
    await bench.waitForRender(seq + 1);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const elapsedMs = performance.now() - t0;

    if (observer) observer.disconnect();
    const d = bench.getDiagnostics();
    const visibleNodes = d.lastVisibleNodes || document.querySelectorAll('svg#markmap-preview g.markmap-node').length;
    return {
      elapsedMs,
      visibleNodes,
      renderDataCalls: d.renderDataCalls,
      relayoutCalls: d.relayoutCalls,
      domMeasureCount: d.domMeasureCount,
      cacheHits: d.cacheHits,
      cacheMisses: d.cacheMisses,
      longTasks,
      longTaskTotalMs,
    };
  })()`);
}

async function ensureFixtureLoaded(client, markdown, layout) {
  await client.eval(`(async () => {
    const bench = window.__MARKMAP_BENCH__;
    const seq = bench.getRenderSeq();
    bench.setSettings({ markmapLayout: ${JSON.stringify(layout)} });
    bench.setMarkdown(${JSON.stringify(markdown)}, { immediate: true });
    await bench.waitForRender(seq + 1);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise((r) => setTimeout(r, 240));
    const mm = bench.getMarkmap();
    if (mm) await mm.fit();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  })()`);
}

async function measureTypingBurst(client, baseMarkdown, runTag = '0') {
  return client.eval(`(async () => {
    const bench = window.__MARKMAP_BENCH__;
    const base = ${JSON.stringify(baseMarkdown)};
    const tag = ${JSON.stringify(runTag)};
    const frames = [];
    let running = true;
    let lastTs = performance.now();
    const loop = (ts) => {
      frames.push(ts - lastTs);
      lastTs = ts;
      if (running) requestAnimationFrame(loop);
    };
    let longTasks = 0;
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > 50) longTasks += 1;
        }
      });
      observer.observe({ type: 'longtask', buffered: false });
    } catch {}

    bench.resetDiagnostics();
    const startSeq = bench.getRenderSeq();
    requestAnimationFrame(loop);
    const t0 = performance.now();
    for (let i = 1; i <= 5; i += 1) {
      bench.setMarkdown(base + '\\n- edit-' + tag + '-' + i + '\\n', { immediate: false });
      await new Promise((r) => setTimeout(r, 60));
    }
    await bench.waitForRender(startSeq + 1);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    running = false;
    const totalMs = performance.now() - t0;
    if (observer) observer.disconnect();

    const sorted = frames.slice(1).sort((a, b) => a - b);
    const pick = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] : 0;
    const d = bench.getDiagnostics();
    return {
      totalMs,
      frameCount: sorted.length,
      frameP50Ms: pick(50),
      frameP95Ms: pick(95),
      renderDataCalls: d.renderDataCalls,
      relayoutCalls: d.relayoutCalls,
      domMeasureCount: d.domMeasureCount,
      cacheHits: d.cacheHits,
      cacheMisses: d.cacheMisses,
      longTasks,
    };
  })()`);
}

async function measurePanZoom(client) {
  return client.eval(`(async () => {
    const bench = window.__MARKMAP_BENCH__;
    const mm = bench.getMarkmap();
    const frames = [];
    let longTasks = 0;
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > 50) longTasks += 1;
        }
      });
      observer.observe({ type: 'longtask', buffered: false });
    } catch {}

    bench.resetDiagnostics();
    const t0 = performance.now();
    let lastTs = t0;
    for (let i = 0; i < 40; i += 1) {
      const k = 0.6 + 0.5 * Math.sin(i * 0.25);
      const x = 120 * Math.cos(i * 0.2);
      const y = 80 * Math.sin(i * 0.25);
      bench.setTransform(x, y, k);
      const ts = await new Promise((r) => requestAnimationFrame(r));
      frames.push(ts - lastTs);
      lastTs = ts;
    }
    const totalMs = performance.now() - t0;
    if (observer) observer.disconnect();

    const sorted = frames.slice(1).sort((a, b) => a - b);
    const pick = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] : 0;
    const d = bench.getDiagnostics();
    return {
      totalMs,
      frameCount: sorted.length,
      frameP50Ms: pick(50),
      frameP95Ms: pick(95),
      renderDataCalls: d.renderDataCalls,
      relayoutCalls: d.relayoutCalls,
      zoomEvents: d.zoomEvents,
      longTasks,
    };
  })()`);
}

async function measureFoldExpand(client) {
  return client.eval(`(async () => {
    const bench = window.__MARKMAP_BENCH__;
    const frames = [];
    let running = true;
    let lastTs = performance.now();
    const loop = (ts) => {
      frames.push(ts - lastTs);
      lastTs = ts;
      if (running) requestAnimationFrame(loop);
    };
    let longTasks = 0;
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > 50) longTasks += 1;
        }
      });
      observer.observe({ type: 'longtask', buffered: false });
    } catch {}

    bench.resetDiagnostics();
    requestAnimationFrame(loop);
    const t0 = performance.now();
    await bench.toggleBranchByIndex(0, false);
    await new Promise((r) => setTimeout(r, 280));
    await bench.toggleBranchByIndex(0, false);
    await new Promise((r) => setTimeout(r, 280));
    running = false;
    const totalMs = performance.now() - t0;
    if (observer) observer.disconnect();

    const sorted = frames.slice(1).sort((a, b) => a - b);
    const pick = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] : 0;
    const d = bench.getDiagnostics();
    return {
      totalMs,
      frameCount: sorted.length,
      frameP50Ms: pick(50),
      frameP95Ms: pick(95),
      renderDataCalls: d.renderDataCalls,
      relayoutCalls: d.relayoutCalls,
      domMeasureCount: d.domMeasureCount,
      cacheHits: d.cacheHits,
      cacheMisses: d.cacheMisses,
      longTasks,
    };
  })()`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const server = await startStaticServer(args.dist);
  const browser = await launchChromium({ viewport: { width: 1440, height: 900 } });
  const results = {
    meta: {
      timestamp: new Date().toISOString(),
      gitSha: getGitSha(),
      buildMode: 'production',
      layout: args.layout,
      viewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
      iterations: args.iterations,
      warmup: args.warmup,
      browserVersion: browser.browserVersion,
      platform: `${os.platform()} ${os.release()} ${os.arch()}`,
      cpu: os.cpus()[0]?.model || 'unknown',
      cpuCores: os.cpus().length,
      memoryGB: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
      nodeVersion: process.version,
    },
    initialRender: {},
    typingBurst: {},
    panZoom: {},
    foldExpand: {},
  };

  try {
    await browser.client.send('Page.navigate', { url: `${server.url}/?markmapBench=1` });
    await waitForBenchReady(browser.client);
    // Warm up fonts/styles once
    await browser.client.eval(`window.__MARKMAP_BENCH__.setSettings({ markmapEnhancedTheme: true, previewMermaid: false })`);

    for (const fixtureId of args.fixtures) {
      const md = buildFixtureMarkdown(fixtureId);
      console.log(`[initial-render] ${fixtureId} (${args.layout})`);
      for (let w = 0; w < args.warmup; w += 1) {
        await measureInitialRender(browser.client, md, args.layout);
      }
      const runs = [];
      for (let i = 0; i < args.iterations; i += 1) {
        runs.push(await measureInitialRender(browser.client, md, args.layout));
      }
      results.initialRender[fixtureId] = summarizeRuns(runs);
      const s = results.initialRender[fixtureId].summary;
      console.log(`  nodes=${s.visibleNodes.median} elapsed=${s.elapsedMs.median}ms relayout=${s.relayoutCalls.median} domMeasures=${s.domMeasureCount.median} longTasks=${s.longTasks.median}`);
    }

    for (const fixtureId of args.interactionFixtures) {
      const md = buildFixtureMarkdown(fixtureId);
      await ensureFixtureLoaded(browser.client, md, args.layout);

      console.log(`[typing-burst] ${fixtureId} (${args.layout})`);
      for (let w = 0; w < args.warmup; w += 1) await measureTypingBurst(browser.client, md, `w${w}`);
      const typingRuns = [];
      for (let i = 0; i < args.iterations; i += 1) typingRuns.push(await measureTypingBurst(browser.client, md, `r${i}`));
      results.typingBurst[fixtureId] = summarizeRuns(typingRuns);
      const ts = results.typingBurst[fixtureId].summary;
      console.log(`  p50=${ts.frameP50Ms.median}ms p95=${ts.frameP95Ms.median}ms relayout=${ts.relayoutCalls.median} longTasks=${ts.longTasks.median}`);

      await ensureFixtureLoaded(browser.client, md, args.layout);
      console.log(`[pan-zoom] ${fixtureId} (${args.layout})`);
      for (let w = 0; w < args.warmup; w += 1) await measurePanZoom(browser.client);
      const panRuns = [];
      for (let i = 0; i < args.iterations; i += 1) panRuns.push(await measurePanZoom(browser.client));
      results.panZoom[fixtureId] = summarizeRuns(panRuns);
      const ps = results.panZoom[fixtureId].summary;
      console.log(`  p50=${ps.frameP50Ms.median}ms p95=${ps.frameP95Ms.median}ms relayout=${ps.relayoutCalls.median} longTasks=${ps.longTasks.median}`);

      await ensureFixtureLoaded(browser.client, md, args.layout);
      console.log(`[fold-expand] ${fixtureId} (${args.layout})`);
      for (let w = 0; w < args.warmup; w += 1) await measureFoldExpand(browser.client);
      const foldRuns = [];
      for (let i = 0; i < args.iterations; i += 1) foldRuns.push(await measureFoldExpand(browser.client));
      results.foldExpand[fixtureId] = summarizeRuns(foldRuns);
      const fs = results.foldExpand[fixtureId].summary;
      console.log(`  p50=${fs.frameP50Ms.median}ms p95=${fs.frameP95Ms.median}ms relayout=${fs.relayoutCalls.median} longTasks=${fs.longTasks.median}`);
    }
  } finally {
    await browser.close();
    await server.close();
  }

  const outPath = path.resolve(args.output);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
  console.log(`Saved benchmark results to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
