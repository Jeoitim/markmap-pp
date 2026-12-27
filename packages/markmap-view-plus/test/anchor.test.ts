import { describe, expect, it } from 'vitest';
import { zoomIdentity } from 'd3';
import { INode } from 'markmap-common';
import {
  computeAnchorZoomTransform,
  parseTranslate,
  resolveVisibleAnchor,
} from '../src/anchor';

function makeNode(id: number, children: INode[] = []): INode {
  return {
    content: `node-${id}`,
    children,
    payload: {},
    state: {
      id,
      depth: 1,
      key: String(id),
      path: String(id),
      rect: { x: 0, y: 0, width: 100, height: 30 },
      size: [100, 30],
    },
  };
}

describe('parseTranslate', () => {
  it('parses comma, space, negative, decimal, scientific, and single-arg forms', () => {
    expect(parseTranslate('translate(120, -45.5)')).toEqual({ x: 120, y: -45.5 });
    expect(parseTranslate('translate(-12.25 88)')).toEqual({ x: -12.25, y: 88 });
    expect(parseTranslate('translate(40)')).toEqual({ x: 40, y: 0 });
    expect(parseTranslate('translate(1.5e2, -2e1)')).toEqual({ x: 150, y: -20 });
    expect(parseTranslate('translate(0,0)')).toEqual({ x: 0, y: 0 });
  });

  it('returns null for missing or malformed transforms', () => {
    expect(parseTranslate(null)).toBeNull();
    expect(parseTranslate(undefined)).toBeNull();
    expect(parseTranslate('')).toBeNull();
    expect(parseTranslate('scale(2)')).toBeNull();
    expect(parseTranslate('translate(NaN, 10)')).toBeNull();
  });
});

describe('computeAnchorZoomTransform', () => {
  it('keeps anchor screen coordinates invariant across non-1x zoom scales and pan offsets', () => {
    for (const k of [0.35, 1, 2.5]) {
      const current = zoomIdentity.translate(145.5, -63.25).scale(k);
      const prevWorld = { x: 200, y: 310 };
      const nextWorld = { x: 214, y: 128 };
      const prevScreen = { x: prevWorld.x * current.k + current.x, y: prevWorld.y * current.k + current.y };

      const next = computeAnchorZoomTransform(prevWorld, nextWorld, current);
      const nextScreen = { x: nextWorld.x * next.k + next.x, y: nextWorld.y * next.k + next.y };

      expect(next.k).toBeCloseTo(k, 8);
      expect(nextScreen.x).toBeCloseTo(prevScreen.x, 8);
      expect(nextScreen.y).toBeCloseTo(prevScreen.y, 8);
    }
  });

  it('produces zero compensation when anchor does not move', () => {
    const current = zoomIdentity.translate(50, 80).scale(1.4);
    const next = computeAnchorZoomTransform({ x: 10, y: 20 }, { x: 10, y: 20 }, current);
    expect(next.x).toBeCloseTo(current.x, 8);
    expect(next.y).toBeCloseTo(current.y, 8);
    expect(next.k).toBeCloseTo(current.k, 8);
  });

  it('supports retargeting from mid-flight visual coordinates', () => {
    const current = zoomIdentity.translate(-20, 40).scale(1.2);
    const midFlight = parseTranslate('translate(185, 220)')!;
    const finalTarget = { x: 200, y: 340 };
    const next = computeAnchorZoomTransform(midFlight, finalTarget, current);
    expect(finalTarget.x * next.k + next.x).toBeCloseTo(midFlight.x * current.k + current.x, 8);
    expect(finalTarget.y * next.k + next.y).toBeCloseTo(midFlight.y * current.k + current.y, 8);
  });
});

describe('resolveVisibleAnchor', () => {
  it('returns the anchor itself when visible, otherwise walks up to nearest visible ancestor', () => {
    const root = makeNode(1);
    const branch = makeNode(2);
    const leaf = makeNode(3);
    const parentMap = new Map<INode, INode>([
      [branch, root],
      [leaf, branch],
    ]);

    expect(resolveVisibleAnchor(leaf, new Set([root, branch, leaf]), parentMap)).toBe(leaf);
    expect(resolveVisibleAnchor(leaf, new Set([root, branch]), parentMap)).toBe(branch);
    expect(resolveVisibleAnchor(leaf, new Set([root]), parentMap)).toBe(root);
    expect(resolveVisibleAnchor(leaf, new Set(), parentMap)).toBeNull();
    expect(resolveVisibleAnchor(undefined, new Set([root]), parentMap)).toBeNull();
  });
});
