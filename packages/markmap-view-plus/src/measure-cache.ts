/**
 * Pure measurement cache and coalesced frame scheduler used by Markmap.
 * Zero DOM dependency so cache keying, invalidation, generation superseding,
 * and edit deferral are directly unit-testable in Node.
 */

export const DEFAULT_MEASURE_CACHE_LIMIT = 8192;
export const LARGE_GRAPH_NODE_THRESHOLD = 600;

export interface MeasureStyleParts {
  styleText: string;
  fontValue: string;
  maxWidth: number;
  paddingX: number;
  nodeMinHeight: number;
  nodeStyle: string;
  epoch: number;
}

export function buildMeasureStyleSignature(parts: MeasureStyleParts): string {
  return [
    parts.epoch,
    parts.nodeStyle,
    parts.maxWidth,
    parts.paddingX,
    parts.nodeMinHeight,
    parts.fontValue,
    parts.styleText.length,
    simpleStringHash(parts.styleText),
  ].join('|');
}

function simpleStringHash(str: string): string {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function makeMeasureCacheKey(renderedHtml: string, styleSignature: string): string {
  return `${styleSignature}\0${renderedHtml}`;
}

export function hasSizeChanged(
  prev: readonly [number, number] | undefined,
  next: readonly [number, number],
  tolerance = 1,
): boolean {
  if (!prev) return true;
  return (
    Math.abs(prev[0] - next[0]) >= tolerance ||
    Math.abs(prev[1] - next[1]) >= tolerance
  );
}

/**
 * Bounded LRU-style size cache keyed by rendered HTML + style signature.
 * Intentionally independent of runtime node IDs so insert/delete operations
 * never cause cross-node cache collisions.
 */
export class MeasureCache {
  private _entries = new Map<string, [number, number]>();
  private _dirtyHtml = new Set<string>();

  constructor(private _limit = DEFAULT_MEASURE_CACHE_LIMIT) {}

  get size(): number {
    return this._entries.size;
  }

  get(renderedHtml: string, styleSignature: string): [number, number] | undefined {
    if (this._dirtyHtml.has(renderedHtml)) return undefined;
    const key = makeMeasureCacheKey(renderedHtml, styleSignature);
    const hit = this._entries.get(key);
    if (!hit) return undefined;
    // Refresh recency for simple LRU eviction.
    this._entries.delete(key);
    this._entries.set(key, hit);
    return [hit[0], hit[1]];
  }

  set(renderedHtml: string, styleSignature: string, size: readonly [number, number]): void {
    this._dirtyHtml.delete(renderedHtml);
    const key = makeMeasureCacheKey(renderedHtml, styleSignature);
    if (this._entries.has(key)) this._entries.delete(key);
    this._entries.set(key, [size[0], size[1]]);
    while (this._entries.size > this._limit) {
      const oldest = this._entries.keys().next().value;
      if (oldest === undefined) break;
      this._entries.delete(oldest);
    }
  }

  markDirty(renderedHtml: string): void {
    this._dirtyHtml.add(renderedHtml);
  }

  clear(): void {
    this._entries.clear();
    this._dirtyHtml.clear();
  }
}

export interface CoalescedSchedulerOptions {
  requestFrame: (cb: () => void) => number;
  cancelFrame: (id: number) => void;
  isEditing: () => boolean;
  execute: (generation: number) => void;
}

/**
 * Coalesces multiple render/relayout requests in the same animation frame into
 * a single execution with monotonically increasing generation numbers.
 * Requests arriving while editing are deferred until `flushDeferred()`.
 */
export class CoalescedScheduler {
  private _rafId: number | null = null;
  private _generation = 0;
  private _deferred = false;
  private _disposed = false;

  constructor(private _opts: CoalescedSchedulerOptions) {}

  get generation(): number {
    return this._generation;
  }

  get hasPending(): boolean {
    return this._rafId !== null;
  }

  get hasDeferred(): boolean {
    return this._deferred;
  }

  nextGeneration(): number {
    this._generation += 1;
    return this._generation;
  }

  schedule(): void {
    if (this._disposed) return;
    if (this._opts.isEditing()) {
      this._deferred = true;
      return;
    }
    if (this._rafId !== null) return;
    this._rafId = this._opts.requestFrame(() => {
      this._rafId = null;
      if (this._disposed) return;
      if (this._opts.isEditing()) {
        this._deferred = true;
        return;
      }
      const gen = this.nextGeneration();
      this._opts.execute(gen);
    });
  }

  flushDeferred(): void {
    if (this._disposed || !this._deferred) return;
    this._deferred = false;
    this.schedule();
  }

  cancel(): void {
    if (this._rafId !== null) {
      this._opts.cancelFrame(this._rafId);
      this._rafId = null;
    }
    this._deferred = false;
  }

  dispose(): void {
    this._disposed = true;
    this.cancel();
    this._generation += 1;
  }
}
