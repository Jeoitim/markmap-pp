/**
 * Deterministic, zero-network fixture generators for Markmap++ rendering,
 * layout, export, and performance benchmarks.
 */

export const FIXTURE_SEED = 42;

const INLINE_SVG_DATA_URI =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48" viewBox="0 0 96 48">' +
      '<rect width="96" height="48" rx="8" fill="#4f46e5"/>' +
      '<circle cx="24" cy="24" r="10" fill="#a5b4fc"/>' +
      '<rect x="44" y="16" width="38" height="6" rx="3" fill="#ffffff"/>' +
      '<rect x="44" y="27" width="24" height="5" rx="2.5" fill="#c7d2fe"/>' +
      '</svg>',
  );

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LABELS = [
  '架构设计',
  'Rendering pipeline',
  '布局计算',
  'Viewport anchoring',
  '导出保护',
  '尺寸缓存',
  '主题配色',
  'Interactive controls',
  '双向同步',
  'Performance budget',
  '节点测量',
  'SVG transitions',
];

function pickLabel(rng, index, shape) {
  const base = LABELS[Math.floor(rng() * LABELS.length)];
  return `${base} ${shape}-${index}`;
}

/**
 * Generates a Markdown document whose Markmap tree has an exact visible node
 * count matching `targetNodes` (root counts as 1).
 *
 * Supported shapes:
 * - `shallow-wide`: broad branching at depth 1-2
 * - `deep-narrow`: long vertical chains of depth ~10-16
 * - `mixed`: balanced mix of headings, sub-branches, and leaf lists
 */
export function generateTreeMarkdown(targetNodes, shape = 'mixed', seed = FIXTURE_SEED) {
  if (!Number.isInteger(targetNodes) || targetNodes < 1) {
    throw new Error(`targetNodes must be a positive integer, got ${targetNodes}`);
  }
  const rng = mulberry32(seed ^ (targetNodes * 2654435761) ^ shape.length);
  const lines = [`# Markmap Benchmark (${shape} / ${targetNodes})`];
  let count = 1;

  const pushBullet = (depth, text) => {
    lines.push(`${'  '.repeat(Math.max(0, depth - 1))}- ${text}`);
    count += 1;
  };

  if (shape === 'shallow-wide') {
    const branches = Math.max(1, Math.min(24, Math.ceil(Math.sqrt(targetNodes))));
    let remaining = targetNodes - count;
    for (let b = 0; b < branches && remaining > 0; b += 1) {
      lines.push('');
      lines.push(`## ${pickLabel(rng, count, 'b')}`);
      count += 1;
      remaining -= 1;
      const leavesForBranch = Math.ceil(remaining / (branches - b));
      for (let i = 0; i < leavesForBranch && remaining > 0; i += 1) {
        pushBullet(1, pickLabel(rng, count, 'n'));
        remaining -= 1;
      }
    }
  } else if (shape === 'deep-narrow') {
    const chainDepth = Math.max(3, Math.min(18, Math.round(Math.log2(targetNodes + 1) * 1.6)));
    while (count < targetNodes) {
      lines.push('');
      lines.push(`## ${pickLabel(rng, count, 'c')}`);
      count += 1;
      for (let d = 1; d <= chainDepth && count < targetNodes; d += 1) {
        pushBullet(d, pickLabel(rng, count, 'd'));
        if (count < targetNodes && rng() > 0.72) {
          pushBullet(d, pickLabel(rng, count, 's'));
        }
      }
    }
  } else {
    // mixed: 4-8 top-level headings, nested level-3 headings, and varied bullet depth
    const topBranches = Math.max(2, Math.min(8, Math.round(Math.log10(targetNodes + 10) * 3)));
    let remaining = targetNodes - count;
    for (let b = 0; b < topBranches && remaining > 0; b += 1) {
      lines.push('');
      lines.push(`## ${pickLabel(rng, count, 'H')}`);
      count += 1;
      remaining -= 1;
      const budget = Math.ceil(remaining / (topBranches - b));
      let used = 0;
      while (used < budget && remaining > 0) {
        if (remaining >= 2 && used + 1 < budget) {
          lines.push('');
          lines.push(`### ${pickLabel(rng, count, 'S')}`);
          count += 1;
          remaining -= 1;
          used += 1;
          const subCount = Math.min(budget - used, remaining, 2 + Math.floor(rng() * 8));
          let prevDepth = 1;
          for (let k = 0; k < subCount && remaining > 0; k += 1) {
            const depth = k > 0 && rng() > 0.62 ? 2 : 1;
            const subDepth = depth === 2 && k > 1 && prevDepth >= 2 && rng() > 0.72 ? 3 : depth;
            prevDepth = subDepth;
            pushBullet(subDepth, pickLabel(rng, count, 'L'));
            remaining -= 1;
            used += 1;
          }
        } else {
          pushBullet(1, pickLabel(rng, count, 'L'));
          remaining -= 1;
          used += 1;
        }
      }
    }
  }

  return lines.join('\n') + '\n';
}

/**
 * Rich mixed document exercising duplicate nodes, long CJK text, fenced code,
 * GFM tables, KaTeX inline & block formulas, inline data-URI image, Mermaid
 * diagram block, hyperlinks, and task checkboxes.
 */
export function generateRichMixedMarkdown() {
  return [
    '# 混合文档渲染与导出基准 Rich Mixed Fixture',
    '',
    '## 重复与长文本节点',
    '- 重复节点文本',
    '- 重复节点文本',
    '- 这是一段用于验证自动换行、字体回退、CJK 标点间距与 foreignObject 尺寸测量稳定性的长中文说明文本，包含 English tokens 和数字 1234567890。',
    '- [x] 已完成的检查项：保留 D3 SVG/foreignObject 架构',
    '- [ ] 待完成的检查项：验证位图导出尺寸保护与降档提示',
    '- [相关文档链接](https://example.com/markmap-pp)',
    '',
    '## 数学公式 KaTeX',
    '- 行内公式：$E = mc^2$ 与 $\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$',
    '- $$\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$',
    '',
    '## 表格与代码',
    '- | 阶段 | 目标 | 状态 |',
    '  | --- | --- | --- |',
    '  | Phase 0 | 基线与测量 | Ready |',
    '  | Phase 1 | 位图保护 | Planned |',
    '  | Phase 2 | 渲染调度 | Planned |',
    '- ```ts',
    '  export function clamp(value: number, min: number, max: number) {',
    '    return Math.min(max, Math.max(min, value));',
    '  }',
    '  ```',
    '',
    '## 图片与 Mermaid',
    `- ![示例图标](${INLINE_SVG_DATA_URI})`,
    '- ```mermaid',
    '  flowchart LR',
    '    A[Markdown] --> B[Transformer]',
    '    B --> C[Markmap SVG]',
    '  ```',
    '',
  ].join('\n');
}

/**
 * Generates an extreme aspect-ratio document useful for testing bitmap edge/pixel
 * downscaling guards in real browsers.
 */
export function generateTallMarkdown(leafCount = 180) {
  const lines = ['# Ultra Tall Export Fixture', '', '## Long Vertical Branch'];
  for (let i = 1; i <= leafCount; i += 1) {
    lines.push(`- 纵向导出测试节点 ${i} — Tall bitmap safety verification row`);
  }
  return lines.join('\n') + '\n';
}

export function generateWideMarkdown(depth = 28) {
  const lines = ['# Ultra Wide Export Fixture'];
  for (let i = 1; i <= depth; i += 1) {
    lines.push(`${'  '.repeat(i - 1)}- 横向层级节点 ${i} Wide segment`);
  }
  return lines.join('\n') + '\n';
}

export const BENCH_FIXTURES = [
  { id: 'mixed-100', nodeCount: 100, shape: 'mixed' },
  { id: 'mixed-500', nodeCount: 500, shape: 'mixed' },
  { id: 'mixed-1000', nodeCount: 1000, shape: 'mixed' },
  { id: 'mixed-3000', nodeCount: 3000, shape: 'mixed' },
  { id: 'shallow-wide-500', nodeCount: 500, shape: 'shallow-wide' },
  { id: 'deep-narrow-500', nodeCount: 500, shape: 'deep-narrow' },
  { id: 'rich-mixed', nodeCount: 0, shape: 'rich-mixed' },
];

export function buildFixtureMarkdown(id) {
  if (id === 'rich-mixed') return generateRichMixedMarkdown();
  if (id === 'tall-export') return generateTallMarkdown(180);
  if (id === 'wide-export') return generateWideMarkdown(28);
  const spec = BENCH_FIXTURES.find((item) => item.id === id);
  if (!spec) throw new Error(`Unknown fixture id: ${id}`);
  return generateTreeMarkdown(spec.nodeCount, spec.shape);
}
