import { describe, expect, it } from 'vitest';
import { INode } from 'markmap-common';
import {
  computeMindmapLayout,
  countSubtreeLeaves,
  partitionTwoSidedBranches,
} from '../src/layout';
import {
  deriveOptions,
  foldLevelToExpandLevel,
  normalizeColorScheme,
  normalizeLayout,
  normalizeNodeStyle,
} from '../src/util';
import { initializeNodeTree } from '../src/view';

let nextId = 1;
function makeNode(
  content: string,
  children: INode[] = [],
  size: [number, number] = [100, 28],
  payload: Record<string, unknown> = {},
): INode {
  const id = nextId++;
  return {
    content,
    children,
    payload,
    state: {
      id,
      depth: 1,
      key: String(id),
      path: String(id),
      rect: { x: 0, y: 0, width: 0, height: 0 },
      size,
    },
  };
}

function assignDepth(node: INode, depth = 1) {
  node.state.depth = depth;
  node.children.forEach((c) => assignDepth(c, depth + 1));
  return node;
}

const baseOpts = {
  lineWidth: () => 2,
  paddingX: 12,
  spacingHorizontal: 68,
  spacingVertical: 10,
};

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  const eps = 0.01;
  return (
    a.x + eps < b.x + b.width &&
    b.x + eps < a.x + a.width &&
    a.y + eps < b.y + b.height &&
    b.y + eps < a.y + a.height
  );
}

describe('deriveOptions layout, theme, colorScheme, and foldLevel validation', () => {
  it('accepts tree, two-sided, and org-chart and ignores invalid layout values', () => {
    expect(deriveOptions({ layout: 'tree' }).layout).toBe('tree');
    expect(deriveOptions({ layout: 'two-sided' }).layout).toBe('two-sided');
    expect(deriveOptions({ layout: 'org-chart' }).layout).toBe('org-chart');
    expect(deriveOptions({ layout: '  ORG-CHART ' as any }).layout).toBe('org-chart');
    expect(deriveOptions({ layout: 'radial' as any }).layout).toBeUndefined();
    expect(deriveOptions({ layout: '' as any }).layout).toBeUndefined();
    expect(normalizeLayout('radial')).toBeUndefined();
  });

  it('normalizes node style themes and preserves card -> cards alias', () => {
    expect(normalizeNodeStyle('classic')).toBe('classic');
    expect(normalizeNodeStyle('cards')).toBe('cards');
    expect(normalizeNodeStyle('card')).toBe('cards');
    expect(normalizeNodeStyle('minimal')).toBe('minimal');
    expect(normalizeNodeStyle('  CARD ')).toBe('cards');
    expect(normalizeNodeStyle('neon')).toBeUndefined();
    expect(deriveOptions({ theme: 'card' }).nodeStyle).toBe('cards');
    expect(deriveOptions({ theme: 'minimal' }).nodeStyle).toBe('minimal');
    expect(deriveOptions({ theme: 'unknown' as any }).nodeStyle).toBeUndefined();
  });

  it('normalizes colorScheme values', () => {
    expect(normalizeColorScheme('light')).toBe('light');
    expect(normalizeColorScheme('dark')).toBe('dark');
    expect(normalizeColorScheme('auto')).toBe('auto');
    expect(normalizeColorScheme('sepia')).toBeUndefined();
  });

  it('converts 0-based foldLevel to 1-based initialExpandLevel without off-by-one', () => {
    expect(foldLevelToExpandLevel(-1)).toBe(-1);
    expect(foldLevelToExpandLevel(0)).toBe(1);
    expect(foldLevelToExpandLevel(1)).toBe(2);
    expect(foldLevelToExpandLevel(2)).toBe(3);
    expect(deriveOptions({ foldLevel: 0 }).initialExpandLevel).toBe(1);
    expect(deriveOptions({ foldLevel: 1 }).initialExpandLevel).toBe(2);
    expect(deriveOptions({ foldLevel: 2 }).initialExpandLevel).toBe(3);
    expect(deriveOptions({ foldLevel: -1 }).initialExpandLevel).toBe(-1);
  });

  it('applies foldLevel 0 / 1 / 2 and magic comments accurately in initializeNodeTree', () => {
    const buildTree = () => ({
      content: 'Root',
      children: [
        {
          content: 'L1-A',
          children: [
            {
              content: 'L2-A1',
              children: [{ content: 'L3-A1a', children: [] }],
            },
          ],
        },
        {
          content: 'L1-B',
          payload: { fold: 2 },
          children: [
            {
              content: 'L2-B1',
              children: [{ content: 'L3-B1a', children: [] }],
            },
          ],
        },
      ],
    });
    const noopColor = () => '#000';

    // foldLevel 0 -> initialExpandLevel 1: Root (depth=1) is folded
    const f0 = initializeNodeTree(buildTree(), {
      color: noopColor,
      initialExpandLevel: foldLevelToExpandLevel(0),
    });
    expect(f0.state.depth).toBe(1);
    expect(f0.payload?.fold).toBe(1);

    // foldLevel 1 -> initialExpandLevel 2: Root expanded, L1 (depth=2) folded
    const f1 = initializeNodeTree(buildTree(), {
      color: noopColor,
      initialExpandLevel: foldLevelToExpandLevel(1),
    });
    expect(f1.payload?.fold).toBeUndefined();
    expect(f1.children[0].state.depth).toBe(2);
    expect(f1.children[0].payload?.fold).toBe(1);

    // foldLevel 2 -> initialExpandLevel 3: Root & L1 expanded, L2 (depth=3) folded
    const f2 = initializeNodeTree(buildTree(), {
      color: noopColor,
      initialExpandLevel: foldLevelToExpandLevel(2),
    });
    expect(f2.payload?.fold).toBeUndefined();
    expect(f2.children[0].payload?.fold).toBeUndefined();
    expect(f2.children[0].children[0].state.depth).toBe(3);
    expect(f2.children[0].children[0].payload?.fold).toBe(1);
    // foldAll (fold: 2) on L1-B recursively folds descendants even when foldLevel is 2
    expect(f2.children[1].payload?.fold).toBe(2);
    expect(f2.children[1].children[0].payload?.fold).toBe(1);
    expect(f2.children[1].children[0].children[0].payload?.fold).toBe(1);
  });
});

describe('partitionTwoSidedBranches', () => {
  it('breaks ties in favor of the right side having one more branch', () => {
    const b1 = makeNode('b1');
    const b2 = makeNode('b2');
    const b3 = makeNode('b3');
    // Weights [1, 1, 1]: split 1 gives |1-2|=1, split 2 gives |2-1|=1 -> tie chooses split 2 (right=2, left=1)
    const result = partitionTwoSidedBranches([b1, b2, b3]);
    expect(result.splitIndex).toBe(2);
    expect(result.right).toEqual([b1, b2]);
    expect(result.left).toEqual([b3]);
  });

  it('balances skewed subtrees by full-subtree leaf count ignoring fold', () => {
    const heavy = makeNode(
      'heavy',
      [makeNode('h1'), makeNode('h2'), makeNode('h3'), makeNode('h4')],
      [100, 28],
      { fold: 1 }, // folded! Must still count 4 leaves
    );
    const l1 = makeNode('l1');
    const l2 = makeNode('l2');
    const l3 = makeNode('l3');
    expect(countSubtreeLeaves(heavy)).toBe(4);
    const result = partitionTwoSidedBranches([heavy, l1, l2, l3]);
    // Weights [4, 1, 1, 1]: split 1 gives |4-3|=1 (minimal!)
    expect(result.splitIndex).toBe(1);
    expect(result.right).toEqual([heavy]);
    expect(result.left).toEqual([l1, l2, l3]);
  });
});

describe('computeMindmapLayout', () => {
  it('falls back to single-sided tree for empty, single child, or folded root', () => {
    const empty = assignDepth(makeNode('root'));
    expect(computeMindmapLayout(empty, { ...baseOpts, layout: 'two-sided' }).effectiveLayout).toBe('tree');

    const single = assignDepth(makeNode('root', [makeNode('only')]));
    expect(computeMindmapLayout(single, { ...baseOpts, layout: 'two-sided' }).effectiveLayout).toBe('tree');

    const foldedRoot = assignDepth(
      makeNode('root', [makeNode('a'), makeNode('b')], [100, 28], { fold: 1 }),
    );
    expect(computeMindmapLayout(foldedRoot, { ...baseOpts, layout: 'two-sided' }).effectiveLayout).toBe('tree');
  });

  it('lays out two-sided branches symmetrically with negative x, accurate bounds, zero overlaps, and stable order', () => {
    const root = assignDepth(
      makeNode(
        'root',
        [
          makeNode('dup', [makeNode('r1'), makeNode('r2')], [140, 32]),
          makeNode('dup', [makeNode('r3')], [90, 26]),
          makeNode('leftA', [makeNode('l1'), makeNode('l2', [makeNode('l2a'), makeNode('l2b')])], [120, 36]),
          makeNode('leftB', [makeNode('l3')], [110, 28]),
        ],
        [130, 40],
      ),
    );
    const originalOrder = root.children.map((c) => c.state.id);
    const { rect, sides, effectiveLayout } = computeMindmapLayout(root, {
      ...baseOpts,
      layout: 'two-sided',
    });

    expect(effectiveLayout).toBe('two-sided');
    expect(root.children.map((c) => c.state.id)).toEqual(originalOrder);
    expect(rect.x1).toBeLessThan(0);
    expect(rect.x2).toBeGreaterThan(root.state.rect.width);

    const visible: INode[] = [];
    const walk = (n: INode) => {
      visible.push(n);
      if (!n.payload?.fold) n.children.forEach(walk);
    };
    walk(root);

    for (const node of visible) {
      expect(node.state.rect.x).toBeGreaterThanOrEqual(rect.x1 - 0.01);
      expect(node.state.rect.y).toBeGreaterThanOrEqual(rect.y1 - 0.01);
      expect(node.state.rect.x + node.state.rect.width).toBeLessThanOrEqual(rect.x2 + 0.01);
      expect(node.state.rect.y + node.state.rect.height).toBeLessThanOrEqual(rect.y2 + 0.01);
      const side = sides.get(node);
      if (node !== root) {
        if (side === 'right') {
          expect(node.state.rect.x).toBeGreaterThan(root.state.rect.x + root.state.rect.width);
        } else {
          expect(node.state.rect.x + node.state.rect.width).toBeLessThan(root.state.rect.x);
        }
      }
    }

    // Zero pairwise overlaps across all visible nodes
    for (let i = 0; i < visible.length; i += 1) {
      for (let j = i + 1; j < visible.length; j += 1) {
        expect(rectsOverlap(visible[i].state.rect, visible[j].state.rect)).toBe(false);
      }
    }
  });

  it('never swaps a branch side when folding deep descendants', () => {
    const b1 = makeNode('b1', [makeNode('c1'), makeNode('c2'), makeNode('c3')]);
    const b2 = makeNode('b2', [makeNode('c4')]);
    const b3 = makeNode('b3', [makeNode('c5'), makeNode('c6')]);
    const root = assignDepth(makeNode('root', [b1, b2, b3]));

    const before = computeMindmapLayout(root, { ...baseOpts, layout: 'two-sided' });
    const sideBefore = [b1, b2, b3].map((b) => before.sides.get(b));

    b1.payload = { fold: 1 };
    const after = computeMindmapLayout(root, { ...baseOpts, layout: 'two-sided' });
    const sideAfter = [b1, b2, b3].map((b) => after.sides.get(b));
    expect(sideAfter).toEqual(sideBefore);
  });

  it('keeps single-sided tree layout identical to baseline geometry', () => {
    const root = assignDepth(
      makeNode('root', [makeNode('a'), makeNode('b', [makeNode('b1')])], [100, 28]),
    );
    const result = computeMindmapLayout(root, { ...baseOpts, layout: 'tree' });
    expect(result.effectiveLayout).toBe('tree');
    expect(result.rect.x1).toBe(0);
    expect(root.children[0].state.rect.x).toBe(
      root.state.rect.width + baseOpts.spacingHorizontal,
    );
    // Single child b1 uses halved spacingHorizontal (34px)
    expect(root.children[1].children[0].state.rect.x).toBe(
      root.children[1].state.rect.x +
        root.children[1].state.rect.width +
        Math.round(baseOpts.spacingHorizontal / 2),
    );
  });

  it('lays out org-chart top-down with centered parents, zero overlaps, and accurate bounds', () => {
    const root = assignDepth(
      makeNode(
        'CEO',
        [
          makeNode(
            'VP Eng',
            [
              makeNode('Frontend Lead', [makeNode('FE 1'), makeNode('FE 2')], [120, 30]),
              makeNode('Backend Lead', [makeNode('BE 1')], [140, 38]),
            ],
            [110, 32],
          ),
          makeNode('VP Design', [makeNode('UX Research', [], [130, 34])], [105, 30]),
          makeNode('VP Ops', [], [90, 28]),
        ],
        [140, 42],
      ),
    );

    const { rect, effectiveLayout } = computeMindmapLayout(root, {
      ...baseOpts,
      layout: 'org-chart',
    });

    expect(effectiveLayout).toBe('org-chart');

    const visible: INode[] = [];
    const walk = (n: INode) => {
      visible.push(n);
      if (!n.payload?.fold) n.children.forEach(walk);
    };
    walk(root);

    // Every child sits strictly below its parent with a positive vertical gap
    const checkDepth = (parent: INode) => {
      if (parent.payload?.fold) return;
      for (const child of parent.children) {
        expect(child.state.rect.y).toBeGreaterThan(
          parent.state.rect.y + parent.state.rect.height + 20,
        );
        checkDepth(child);
      }
    };
    checkDepth(root);

    // Bounds tightly enclose all visible nodes
    for (const node of visible) {
      expect(node.state.rect.x).toBeGreaterThanOrEqual(rect.x1 - 0.01);
      expect(node.state.rect.y).toBeGreaterThanOrEqual(rect.y1 - 0.01);
      expect(node.state.rect.x + node.state.rect.width).toBeLessThanOrEqual(rect.x2 + 0.01);
      expect(node.state.rect.y + node.state.rect.height).toBeLessThanOrEqual(rect.y2 + 0.01);
    }

    // Zero pairwise overlaps across all visible nodes
    for (let i = 0; i < visible.length; i += 1) {
      for (let j = i + 1; j < visible.length; j += 1) {
        expect(rectsOverlap(visible[i].state.rect, visible[j].state.rect)).toBe(false);
      }
    }

    // Siblings under VP Eng are ordered left-to-right and share the same row y
    const vpEng = root.children[0];
    expect(vpEng.children[0].state.rect.y).toBeCloseTo(vpEng.children[1].state.rect.y, 2);
    expect(vpEng.children[0].state.rect.x + vpEng.children[0].state.rect.width).toBeLessThan(
      vpEng.children[1].state.rect.x,
    );
  });

  it('keeps org-chart effectiveLayout for single-child and folded branches', () => {
    const single = assignDepth(makeNode('root', [makeNode('only')]));
    const singleRes = computeMindmapLayout(single, { ...baseOpts, layout: 'org-chart' });
    expect(singleRes.effectiveLayout).toBe('org-chart');
    expect(single.children[0].state.rect.y).toBeGreaterThan(
      single.state.rect.y + single.state.rect.height,
    );

    const folded = assignDepth(
      makeNode('root', [makeNode('a', [makeNode('hidden')], [100, 28], { fold: 1 })]),
    );
    const foldedRes = computeMindmapLayout(folded, { ...baseOpts, layout: 'org-chart' });
    expect(foldedRes.effectiveLayout).toBe('org-chart');
    expect(foldedRes.rect.y2).toBeCloseTo(
      folded.children[0].state.rect.y + folded.children[0].state.rect.height,
      2,
    );
  });
});
