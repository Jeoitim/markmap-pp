import { ZoomTransform, zoomIdentity } from 'd3';
import { INode } from 'markmap-common';

export interface WorldPoint {
  x: number;
  y: number;
}

/**
 * Parses a SVG `translate(x, y)` or `translate(x y)` attribute safely.
 * Returns null if the attribute is empty, malformed, or non-finite.
 */
export function parseTranslate(
  transformAttr: string | null | undefined,
): WorldPoint | null {
  if (!transformAttr) return null;
  const match = transformAttr.match(
    /translate\(\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?:[\s,]+(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?))?\s*\)/i,
  );
  if (!match) return null;
  const x = Number(match[1]);
  const y = match[2] !== undefined ? Number(match[2]) : 0;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

/**
 * Computes a new `ZoomTransform` that preserves the anchor node's exact screen
 * position when its world-space coordinate shifts from `prevWorld` to `nextWorld`.
 *
 * Math:
 *   screen = world * k + t
 *   prevWorld * k + prevT = nextWorld * k + nextT
 *   nextT = prevT - (nextWorld - prevWorld) * k
 */
export function computeAnchorZoomTransform(
  prevWorld: WorldPoint,
  nextWorld: WorldPoint,
  current: Pick<ZoomTransform, 'x' | 'y' | 'k'>,
): ZoomTransform {
  const k = current.k;
  const dx = nextWorld.x - prevWorld.x;
  const dy = nextWorld.y - prevWorld.y;
  if (!Number.isFinite(k) || k <= 0 || !Number.isFinite(dx) || !Number.isFinite(dy)) {
    return zoomIdentity.translate(current.x, current.y).scale(k > 0 ? k : 1);
  }
  return zoomIdentity
    .translate(current.x - dx * k, current.y - dy * k)
    .scale(k);
}

/**
 * Resolves the anchor node itself if visible, or walks up `parentMap` to find
 * its nearest visible ancestor. Returns null if no visible anchor exists.
 */
export function resolveVisibleAnchor(
  anchor: INode | undefined,
  visibleSet: Set<INode>,
  parentMap: Map<INode, INode>,
): INode | null {
  let cursor = anchor;
  const visited = new Set<INode>();
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    if (visibleSet.has(cursor)) return cursor;
    cursor = parentMap.get(cursor);
  }
  return null;
}
