import { max, min } from 'd3';
import { flextree } from 'd3-flextree';
import { INode } from 'markmap-common';
import { IMarkmapLayout, IMarkmapSide } from './types';

export interface MindmapBounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ComputeLayoutOptions {
  layout: IMarkmapLayout;
  lineWidth: (node: INode) => number;
  paddingX: number;
  spacingHorizontal: number;
  spacingVertical: number;
}

export interface ComputeLayoutResult {
  rect: MindmapBounds;
  sides: WeakMap<INode, IMarkmapSide>;
  effectiveLayout: IMarkmapLayout;
}

/**
 * Counts leaf nodes in the FULL subtree regardless of `payload.fold`, so
 * collapsing/expanding branches never causes top-level branches to swap sides.
 */
export function countSubtreeLeaves(node: INode): number {
  const children = node.children || [];
  if (children.length === 0) return 1;
  let total = 0;
  for (let i = 0; i < children.length; i += 1) {
    total += countSubtreeLeaves(children[i]);
  }
  return total;
}

/**
 * Partitions top-level branches in their original Markdown order into
 * `[rightChildren, leftChildren]` by choosing a single split index
 * `s in [1, k - 1]` minimizing `|rightLeaves - leftLeaves|`.
 *
 * Right receives `[0 .. s-1]` and left receives `[s .. k-1]`.
 * On a tie, chooses the larger `s` so the right side gets one more branch.
 */
export function partitionTwoSidedBranches(
  children: INode[],
): { right: INode[]; left: INode[]; splitIndex: number } {
  const k = children.length;
  if (k <= 1) return { right: children.slice(), left: [], splitIndex: k };

  const weights = children.map(countSubtreeLeaves);
  const total = weights.reduce((sum, w) => sum + w, 0);

  let prefix = 0;
  let bestSplit = 1;
  let bestDiff = Number.POSITIVE_INFINITY;

  for (let s = 1; s < k; s += 1) {
    prefix += weights[s - 1];
    const rightWeight = prefix;
    const leftWeight = total - prefix;
    const diff = Math.abs(rightWeight - leftWeight);
    // `<=` breaks ties in favor of larger `s` (right side gets more branches).
    if (diff <= bestDiff) {
      bestDiff = diff;
      bestSplit = s;
    }
  }

  return {
    right: children.slice(0, bestSplit),
    left: children.slice(bestSplit),
    splitIndex: bestSplit,
  };
}

function getEffectiveSH(node: INode, spacingHorizontal: number): number {
  if (node.payload?.fold) return spacingHorizontal;
  const childCount = (node.children || []).length;
  return childCount === 1
    ? Math.round(spacingHorizontal / 2)
    : spacingHorizontal;
}

function buildFlextree(
  opts: ComputeLayoutOptions,
  childrenAccessor?: (node: INode) => INode[] | undefined,
) {
  return flextree<INode>({})
    .children(
      childrenAccessor ||
        ((d) => {
          if (!d.payload?.fold) return d.children;
        }),
    )
    .nodeSize((node) => {
      const [width, height] = node.data.state.size;
      const sh = getEffectiveSH(node.data, opts.spacingHorizontal);
      return [height, width + (width ? opts.paddingX * 2 : 0) + sh];
    })
    .spacing((a, b) => {
      return (
        (a.parent === b.parent
          ? opts.spacingVertical
          : opts.spacingVertical * 2) + opts.lineWidth(a.data)
      );
    });
}

function markSubtreeSide(
  node: INode,
  side: IMarkmapSide,
  sides: WeakMap<INode, IMarkmapSide>,
) {
  sides.set(node, side);
  const children = node.children || [];
  for (let i = 0; i < children.length; i += 1) {
    markSubtreeSide(children[i], side, sides);
  }
}

/**
 * Pure layout calculation decoupled from DOM measurement.
 *
 * - `'tree'`: exact existing single-sided `d3-flextree` layout.
 * - `'two-sided'`: balances top-level branches by full-subtree leaf count,
 *   runs `d3-flextree` independently for right and left sides anchored at the
 *   same root `(0, 0)`, and mirrors left-side x-coordinates without flipping text.
 * - `'org-chart'`: top-down vertical `d3-flextree` layout where parents sit
 *   centered above their children with clean horizontal sibling & vertical level gaps.
 */
export function computeMindmapLayout(
  root: INode,
  opts: ComputeLayoutOptions,
): ComputeLayoutResult {
  const sides = new WeakMap<INode, IMarkmapSide>();

  if (opts.layout === 'org-chart') {
    markSubtreeSide(root, 'right', sides);
    const levelGap = Math.max(40, Math.round(opts.spacingHorizontal * 0.65));
    const siblingGap = Math.max(20, opts.spacingVertical * 2 + 6);
    const cousinGap = Math.max(32, opts.spacingVertical * 3 + 12);
    const layout = flextree<INode>({})
      .children((d) => (!d.payload?.fold ? d.children : undefined))
      .nodeSize((node) => {
        const [width, height] = node.data.state.size;
        const boxWidth = width + (width ? opts.paddingX * 2 : 0);
        return [boxWidth, height + levelGap];
      })
      .spacing((a, b) => (a.parent === b.parent ? siblingGap : cousinGap));
    const tree = layout.hierarchy(root);
    layout(tree);
    const fnodes = tree.descendants();
    fnodes.forEach((fnode) => {
      const node = fnode.data;
      node.state.rect = {
        x: fnode.x - fnode.xSize / 2,
        y: fnode.y,
        width: fnode.xSize,
        height: fnode.ySize - levelGap,
      };
    });
    const rect: MindmapBounds = {
      x1: min(fnodes, (fnode) => fnode.data.state.rect.x) ?? 0,
      y1: min(fnodes, (fnode) => fnode.data.state.rect.y) ?? 0,
      x2:
        max(
          fnodes,
          (fnode) => fnode.data.state.rect.x + fnode.data.state.rect.width,
        ) ?? 0,
      y2:
        max(
          fnodes,
          (fnode) => fnode.data.state.rect.y + fnode.data.state.rect.height,
        ) ?? 0,
    };
    return { rect, sides, effectiveLayout: 'org-chart' };
  }

  const requestedTwoSided = opts.layout === 'two-sided';
  const canSplit =
    requestedTwoSided && !root.payload?.fold && (root.children || []).length > 1;

  if (!canSplit) {
    markSubtreeSide(root, 'right', sides);
    const layout = buildFlextree(opts);
    const tree = layout.hierarchy(root);
    layout(tree);
    const fnodes = tree.descendants();
    fnodes.forEach((fnode) => {
      const node = fnode.data;
      const sh = getEffectiveSH(node, opts.spacingHorizontal);
      node.state.rect = {
        x: fnode.y,
        y: fnode.x - fnode.xSize / 2,
        width: fnode.ySize - sh,
        height: fnode.xSize,
      };
    });
    const rect: MindmapBounds = {
      x1: min(fnodes, (fnode) => fnode.data.state.rect.x) ?? 0,
      y1: min(fnodes, (fnode) => fnode.data.state.rect.y) ?? 0,
      x2:
        max(
          fnodes,
          (fnode) => fnode.data.state.rect.x + fnode.data.state.rect.width,
        ) ?? 0,
      y2:
        max(
          fnodes,
          (fnode) => fnode.data.state.rect.y + fnode.data.state.rect.height,
        ) ?? 0,
    };
    return { rect, sides, effectiveLayout: 'tree' };
  }

  // Assign sides on the FULL tree (ignoring fold) so folding never swaps sides.
  const { right, left } = partitionTwoSidedBranches(root.children || []);
  sides.set(root, 'right');
  right.forEach((child) => markSubtreeSide(child, 'right', sides));
  left.forEach((child) => markSubtreeSide(child, 'left', sides));

  const rightSet = new Set(right);
  const leftSet = new Set(left);

  // Lay out right side with exact same flextree parameters.
  const rightLayout = buildFlextree(opts, (d) => {
    if (d.payload?.fold) return undefined;
    if (d === root) return d.children.filter((c) => rightSet.has(c));
    return d.children;
  });
  const rightTree = rightLayout.hierarchy(root);
  rightLayout(rightTree);
  const rightNodes = rightTree.descendants();
  const rootRightSH = getEffectiveSH(root, opts.spacingHorizontal);
  const rootWidth = root.state.size[0] + (root.state.size[0] ? opts.paddingX * 2 : 0);
  const rootHeight = root.state.size[1];

  const allNodes: INode[] = [root];
  root.state.rect = {
    x: 0,
    y: -rootHeight / 2,
    width: rootWidth,
    height: rootHeight,
  };

  // Shift right subtree relative to root positioned at (0, -rootHeight/2).
  const rootRightOriginY = rightTree.x;
  const rootRightOriginX = rightTree.y;
  for (const fnode of rightNodes) {
    if (fnode.data === root) continue;
    const node = fnode.data;
    const sh = getEffectiveSH(node, opts.spacingHorizontal);
    const width = fnode.ySize - sh;
    node.state.rect = {
      x: fnode.y - rootRightOriginX,
      y: fnode.x - rootRightOriginY - fnode.xSize / 2,
      width,
      height: fnode.xSize,
    };
    allNodes.push(node);
  }

  // Lay out left side independently with exact same root box, then mirror x
  // around the root card: mirroredX = rootWidth - uX - nodeWidth.
  const leftLayout = buildFlextree(opts, (d) => {
    if (d.payload?.fold) return undefined;
    if (d === root) return d.children.filter((c) => leftSet.has(c));
    return d.children;
  });
  const leftTree = leftLayout.hierarchy(root);
  leftLayout(leftTree);
  const leftNodes = leftTree.descendants();
  const rootLeftOriginY = leftTree.x;
  const rootLeftOriginX = leftTree.y;

  // Keep root width consistent with right-side spacing calculation even when
  // left branch count is 1 vs right branch count > 1.
  void rootRightSH;

  for (const fnode of leftNodes) {
    if (fnode.data === root) continue;
    const node = fnode.data;
    const sh = getEffectiveSH(node, opts.spacingHorizontal);
    const width = fnode.ySize - sh;
    const unmirroredX = fnode.y - rootLeftOriginX;
    const mirroredX = rootWidth - unmirroredX - width;
    node.state.rect = {
      x: mirroredX,
      y: fnode.x - rootLeftOriginY - fnode.xSize / 2,
      width,
      height: fnode.xSize,
    };
    allNodes.push(node);
  }

  const rect: MindmapBounds = {
    x1: min(allNodes, (node) => node.state.rect.x) ?? 0,
    y1: min(allNodes, (node) => node.state.rect.y) ?? 0,
    x2: max(allNodes, (node) => node.state.rect.x + node.state.rect.width) ?? 0,
    y2: max(allNodes, (node) => node.state.rect.y + node.state.rect.height) ?? 0,
  };

  return { rect, sides, effectiveLayout: 'two-sided' };
}
