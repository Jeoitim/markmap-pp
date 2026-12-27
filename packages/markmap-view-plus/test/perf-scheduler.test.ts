import { describe, expect, it, vi } from 'vitest';
import {
  CoalescedScheduler,
  LARGE_GRAPH_NODE_THRESHOLD,
  MeasureCache,
  buildMeasureStyleSignature,
  hasSizeChanged,
} from '../src/measure-cache';

describe('MeasureCache', () => {
  const baseStyle = buildMeasureStyleSignature({
    styleText: '.markmap{font-size:16px}',
    fontValue: '400 16px/1.35 sans-serif',
    maxWidth: 0,
    paddingX: 12,
    nodeMinHeight: 16,
    nodeStyle: 'card',
    epoch: 0,
  });

  it('hits for identical content and style (including duplicate nodes) regardless of node ID', () => {
    const cache = new MeasureCache();
    cache.set('<span>重复节点</span>', baseStyle, [120, 28]);
    // Another node with different runtime ID but identical HTML hits cleanly
    expect(cache.get('<span>重复节点</span>', baseStyle)).toEqual([120, 28]);
    // Returned tuple is a copy so caller mutation cannot corrupt cache
    const hit = cache.get('<span>重复节点</span>', baseStyle)!;
    hit[0] = 999;
    expect(cache.get('<span>重复节点</span>', baseStyle)).toEqual([120, 28]);
  });

  it('invalidates on content, style, font, maxWidth, nodeStyle, and epoch changes', () => {
    const cache = new MeasureCache();
    cache.set('<span>A</span>', baseStyle, [40, 20]);

    expect(cache.get('<span>B</span>', baseStyle)).toBeUndefined();

    const fontChanged = buildMeasureStyleSignature({
      styleText: '.markmap{font-size:16px}',
      fontValue: '700 20px/1.35 serif',
      maxWidth: 0,
      paddingX: 12,
      nodeMinHeight: 16,
      nodeStyle: 'card',
      epoch: 0,
    });
    expect(cache.get('<span>A</span>', fontChanged)).toBeUndefined();

    const widthChanged = buildMeasureStyleSignature({
      styleText: '.markmap{font-size:16px}',
      fontValue: '400 16px/1.35 sans-serif',
      maxWidth: 240,
      paddingX: 12,
      nodeMinHeight: 16,
      nodeStyle: 'card',
      epoch: 0,
    });
    expect(cache.get('<span>A</span>', widthChanged)).toBeUndefined();

    const epochBumped = buildMeasureStyleSignature({
      styleText: '.markmap{font-size:16px}',
      fontValue: '400 16px/1.35 sans-serif',
      maxWidth: 0,
      paddingX: 12,
      nodeMinHeight: 16,
      nodeStyle: 'card',
      epoch: 1,
    });
    expect(cache.get('<span>A</span>', epochBumped)).toBeUndefined();
  });

  it('marks dirty HTML entries and clears cleanly on full invalidation', () => {
    const cache = new MeasureCache();
    cache.set('<span>Node</span>', baseStyle, [64, 24]);
    cache.markDirty('<span>Node</span>');
    expect(cache.get('<span>Node</span>', baseStyle)).toBeUndefined();
    // Re-measuring clears dirty flag
    cache.set('<span>Node</span>', baseStyle, [96, 24]);
    expect(cache.get('<span>Node</span>', baseStyle)).toEqual([96, 24]);

    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get('<span>Node</span>', baseStyle)).toBeUndefined();
  });

  it('evicts oldest entries when exceeding limit', () => {
    const cache = new MeasureCache(2);
    cache.set('a', baseStyle, [1, 1]);
    cache.set('b', baseStyle, [2, 2]);
    // Access 'a' so 'b' becomes oldest
    expect(cache.get('a', baseStyle)).toEqual([1, 1]);
    cache.set('c', baseStyle, [3, 3]);
    expect(cache.size).toBe(2);
    expect(cache.get('b', baseStyle)).toBeUndefined();
    expect(cache.get('a', baseStyle)).toEqual([1, 1]);
    expect(cache.get('c', baseStyle)).toEqual([3, 3]);
  });

  it('compares sizes with tolerance to filter no-op ResizeObserver events', () => {
    expect(hasSizeChanged([100, 30], [100.4, 30.2])).toBe(false);
    expect(hasSizeChanged([100, 30], [101.2, 30])).toBe(true);
    expect(hasSizeChanged(undefined, [100, 30])).toBe(true);
    expect(LARGE_GRAPH_NODE_THRESHOLD).toBeGreaterThanOrEqual(500);
  });
});

describe('CoalescedScheduler', () => {
  it('coalesces multiple same-frame schedule calls into one execution', () => {
    const callbacks: Array<() => void> = [];
    const execute = vi.fn();
    const scheduler = new CoalescedScheduler({
      requestFrame: (cb) => {
        callbacks.push(cb);
        return callbacks.length;
      },
      cancelFrame: vi.fn(),
      isEditing: () => false,
      execute,
    });

    scheduler.schedule();
    scheduler.schedule();
    scheduler.schedule();
    expect(callbacks).toHaveLength(1);
    expect(execute).not.toHaveBeenCalled();

    callbacks[0]();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(1);
  });

  it('defers updates while editing and flushes once editing finishes', () => {
    let editing = true;
    const callbacks: Array<() => void> = [];
    const execute = vi.fn();
    const scheduler = new CoalescedScheduler({
      requestFrame: (cb) => {
        callbacks.push(cb);
        return callbacks.length;
      },
      cancelFrame: vi.fn(),
      isEditing: () => editing,
      execute,
    });

    scheduler.schedule();
    expect(callbacks).toHaveLength(0);
    expect(scheduler.hasDeferred).toBe(true);

    editing = false;
    scheduler.flushDeferred();
    expect(callbacks).toHaveLength(1);
    callbacks[0]();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(scheduler.hasDeferred).toBe(false);
  });

  it('cancels pending callbacks and bumps generation on dispose', () => {
    const cancelFrame = vi.fn();
    const execute = vi.fn();
    let cb: (() => void) | null = null;
    const scheduler = new CoalescedScheduler({
      requestFrame: (fn) => {
        cb = fn;
        return 42;
      },
      cancelFrame,
      isEditing: () => false,
      execute,
    });

    scheduler.schedule();
    expect(scheduler.hasPending).toBe(true);
    const genBefore = scheduler.generation;
    scheduler.dispose();
    expect(cancelFrame).toHaveBeenCalledWith(42);
    expect(scheduler.generation).toBeGreaterThan(genBefore);
    // Late callback invocation after dispose is ignored
    cb?.();
    expect(execute).not.toHaveBeenCalled();
    // Subsequent schedules after dispose are ignored
    scheduler.schedule();
    expect(execute).not.toHaveBeenCalled();
  });
});
