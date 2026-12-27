import { describe, expect, it } from 'vitest';
import { INode } from 'markmap-common';
import {
  computeMindmapLayout,
  countSubtreeLeaves,
  partitionTwoSidedBranches,
} from '../src/layout';
import { deriveOptions } from '../src/util';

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

describe('deriveOptions layout validation', () => {
  it('accepts tree and two-sided and ignores invalid layout values', () => {
    expect(deriveOptions({ layout: 'tree' }).layout).toBe('tree');
    expect(deriveOptions({ layout: 'two-sided' }).layout).toBe('two-sided');
    expect(deriveOptions({ layout: 'radial' as any }).layout).toBeUndefined();
    expect(deriveOptions({ layout: '' as any }).layout).toBeUndefined();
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
});
