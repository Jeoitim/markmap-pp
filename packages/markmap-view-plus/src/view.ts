import type * as d3 from 'd3';
import {
  easeCubicOut,
  linkHorizontal,
  linkVertical,
  minIndex,
  select,
  zoom,
  zoomIdentity,
  zoomTransform,
} from 'd3';
import {
  Hook,
  INode,
  IPureNode,
  addClass,
  getId,
  noop,
  walkTree,
} from 'markmap-common';
import { defaultOptions, isMacintosh } from './constants';
import css from './style.css?inline';
import {
  ID3SVGElement,
  IMarkmapDiagnostics,
  IMarkmapLayout,
  IMarkmapOptions,
  IMarkmapSide,
  IMarkmapState,
  IMarkmapUpdateOptions,
  IPadding,
} from './types';
import { childSelector, normalizeLayout, normalizeNodeStyle } from './util';
import { ActionManager } from './action';
import { computeMindmapLayout } from './layout';
import {
  computeAnchorZoomTransform,
  parseTranslate,
  resolveVisibleAnchor,
  type WorldPoint,
} from './anchor';
import {
  CoalescedScheduler,
  LARGE_GRAPH_NODE_THRESHOLD,
  MeasureCache,
  buildMeasureStyleSignature,
  hasSizeChanged,
} from './measure-cache';

export const globalCSS = css;

const SELECTOR_NODE = 'g.markmap-node';
const SELECTOR_LINK = 'path.markmap-link';
const SELECTOR_HIGHLIGHT = 'g.markmap-highlight';

const linkShape = linkHorizontal();
const linkShapeVertical = linkVertical();

function minBy(numbers: number[], by: (v: number) => number): number {
  const index = minIndex(numbers, by);
  return numbers[index];
}

function stopPropagation(e: Event) {
  e.stopPropagation();
}

/**
 * A global hook to refresh all markmaps when called.
 */
export const refreshHook = new Hook<[]>();

/**
 * Initializes runtime state (`id`, `depth`, `path`, `key`, `rect`, `size`),
 * preloads branch colors, and applies `initialExpandLevel` (1-based: Root is
 * `depth === 1`) plus magic-comment folding (`fold: 1` / `fold: 2`).
 * Exported as a pure helper so fold-level conversion is unit-testable in Node.
 */
export function initializeNodeTree(
  node: IPureNode | INode,
  options: Pick<IMarkmapOptions, 'color' | 'initialExpandLevel'>,
): INode {
  let nodeId = 0;
  const { color, initialExpandLevel } = options;

  let foldRecursively = 0;
  let depth = 0;
  walkTree(node as INode, (item, next, parent) => {
    depth += 1;
    item.children = item.children?.map((child) => ({ ...child }));
    nodeId += 1;
    item.state = {
      ...item.state,
      depth,
      id: nodeId,
      rect: {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      },
      size: [0, 0],
    };
    item.state.path = [parent?.state?.path, item.state.id]
      .filter(Boolean)
      .join('.');
    // Keep text edits attached to the existing SVG node. The HTML content is
    // updated below, so including its hash in the join key only creates a
    // needless enter/exit pair and a visible card flash.
    item.state.key = item.state.path;
    color(item); // preload colors

    const isFoldRecursively = item.payload?.fold === 2;
    if (isFoldRecursively) {
      foldRecursively += 1;
    } else if (
      foldRecursively ||
      (initialExpandLevel >= 0 && item.state.depth >= initialExpandLevel)
    ) {
      item.payload = { ...item.payload, fold: 1 };
    }
    next();
    if (isFoldRecursively) foldRecursively -= 1;
    depth -= 1;
  });

  return node as INode;
}

export class Markmap {
  options = { ...defaultOptions };

  state: IMarkmapState;

  svg: ID3SVGElement;

  styleNode: d3.Selection<HTMLStyleElement, INode, HTMLElement, INode>;

  g: d3.Selection<SVGGElement, INode, HTMLElement, INode>;

  zoom: d3.ZoomBehavior<SVGElement, INode>;

  private _observer: ResizeObserver;

  private _disposeList: (() => void)[] = [];

  private _replaceRevealUntil = 0;
  private _activeTransitionUntil = 0;
  private _revealAnimation?: Animation;

  private _deferredRelayoutTimer?: ReturnType<typeof setTimeout>;
  private _measureCache = new MeasureCache();
  private _measureEpoch = 0;
  private _renderedHtmlCache = new WeakMap<Element, string>();
  private _nodeElementMap = new Map<INode, SVGGElement>();
  private _nodeSides = new WeakMap<INode, IMarkmapSide>();
  private _effectiveLayout: IMarkmapLayout = 'tree';
  private _elementNodeMap = new WeakMap<Element, INode>();
  private _lastStyleText = '';
  private _lastSvgClass = '';
  private _lastFontValue = '';
  private _observedElements = new WeakSet<Element>();
  private _disposed = false;
  private _scheduler: CoalescedScheduler;

  /** Opt-in diagnostics counters (disabled by default; zero runtime overhead). */
  diagnostics: IMarkmapDiagnostics = {
    enabled: false,
    renderDataCalls: 0,
    relayoutCalls: 0,
    domMeasureCount: 0,
    cacheHits: 0,
    cacheMisses: 0,
    transitionCount: 0,
    zoomEvents: 0,
    lastVisibleNodes: 0,
  };

  /** Returns which side of the root a node belongs to ('right' in single-sided tree mode). */
  getNodeSide(node: INode): IMarkmapSide {
    return this._nodeSides.get(node) || 'right';
  }

  /** Returns the active resolved layout after fallbacks (e.g. single-child two-sided -> tree). */
  getEffectiveLayout(): IMarkmapLayout {
    return this._effectiveLayout;
  }

  /** Reset all diagnostics counters. */
  resetDiagnostics(): void {
    this.diagnostics.renderDataCalls = 0;
    this.diagnostics.relayoutCalls = 0;
    this.diagnostics.domMeasureCount = 0;
    this.diagnostics.cacheHits = 0;
    this.diagnostics.cacheMisses = 0;
    this.diagnostics.transitionCount = 0;
    this.diagnostics.zoomEvents = 0;
    this.diagnostics.lastVisibleNodes = 0;
  }

  /** Manages add / edit / delete overlays and node mutations. */
  private _actions: ActionManager;

  constructor(
    svg: string | SVGElement | ID3SVGElement,
    opts?: Partial<IMarkmapOptions>,
  ) {
    this.svg = (svg as ID3SVGElement).datum
      ? (svg as ID3SVGElement)
      : select(svg as string);
    this.styleNode = this.svg.append('style');
    this.zoom = zoom<SVGElement, INode>()
      .filter((event) => {
        if (this.options.scrollForPan) {
          // Pan with wheels, zoom with ctrl+wheels
          if (event.type === 'wheel') return event.ctrlKey && !event.button;
        }
        return (!event.ctrlKey || event.type === 'wheel') && !event.button;
      })
      .on('start', (event) => {
        // User drag/wheel immediately interrupts programmatic anchor zoom
        // transitions so the renderer never fights user viewport control.
        if (event?.sourceEvent) this.svg.interrupt();
      })
      .on('zoom', this.handleZoom);
    this.setOptions(opts);
    this.state = {
      id: this.options.id || this.svg.attr('id') || getId(),
      rect: { x1: 0, y1: 0, x2: 0, y2: 0 },
    };
    this.g = this.svg.append('g');
    this.g.append('g').attr('class', 'markmap-highlight');
    // Initialize action manager after g is set up
    this._actions = new ActionManager(this);
    // Click on SVG background clears node selection
    this.svg.on('click', () => {
      if (this._actions.selectedNode) {
        this._actions.selectedNode = null;
        if (this.options.clickBorder) {
          this.g
            .selectAll<
              SVGGElement,
              INode
            >(childSelector<SVGGElement>(SELECTOR_NODE))
            .classed('markmap-selected', false);
        }
        this._actions.hideAddUI();
      }
    });
    // Keyboard shortcuts on a selected node
    const handleGlobalKeydown = (e: KeyboardEvent) => {
      if (!this._actions.selectedNode) return;
      if (
        this._actions.editingNode ||
        this._actions.editOverlay ||
        this._actions.addInputUI
      )
        return;
      // Ignore if focus is inside an input/textarea
      const tag = (document.activeElement as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Tab' && this.options.addable) {
        e.preventDefault();
        e.stopPropagation();
        this._actions.showAddInput(this._actions.selectedNode);
      } else if (e.key === 'Enter' && this.options.addable) {
        e.preventDefault();
        e.stopPropagation();
        this._actions.showAddSiblingInput(this._actions.selectedNode);
      } else if (e.key === 'Delete' && this.options.deletable) {
        e.preventDefault();
        e.stopPropagation();
        this._actions.deleteNode(this._actions.selectedNode);
      }
    };
    document.addEventListener('keydown', handleGlobalKeydown);
    this._disposeList.push(() =>
      document.removeEventListener('keydown', handleGlobalKeydown),
    );
    this._scheduler = new CoalescedScheduler({
      requestFrame: (cb) => requestAnimationFrame(cb),
      cancelFrame: (id) => cancelAnimationFrame(id),
      isEditing: () => Boolean(this._actions.editingNode),
      execute: () => {
        if (this._disposed) return;
        const holdUntil = Math.max(
          this._replaceRevealUntil,
          this._activeTransitionUntil,
        );
        if (holdUntil - performance.now() > 0) {
          this._scheduleRelayoutAfterReveal();
          return;
        }
        void this.renderData();
      },
    });
    this._observer = new ResizeObserver((entries) => {
      if (this._disposed) return;
      let needsRelayout = false;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const node = this._elementNodeMap.get(el);
        if (!node) continue;
        // Skip freshly entered nodes that `_relayout()` has not measured yet
        // so initial ResizeObserver fires never abort expand animations.
        if (node.state.size[0] === 0 && node.state.size[1] === 0) continue;
        // Compare rounded layout integers (not zoom-scaled contentRect) with a
        // 2px tolerance so subpixel rounding never triggers a zero-duration abort.
        const w = Math.round(Math.max(el.scrollWidth, el.offsetWidth));
        const h = Math.round(Math.max(el.scrollHeight, el.offsetHeight));
        if (hasSizeChanged(node.state.size, [w, h], 2)) {
          const html = this._renderedHtmlCache.get(el);
          if (html !== undefined) this._measureCache.markDirty(html);
          needsRelayout = true;
        }
      }
      if (!needsRelayout) return;
      const holdUntil = Math.max(
        this._replaceRevealUntil,
        this._activeTransitionUntil,
      );
      if (holdUntil - performance.now() > 0) {
        this._scheduleRelayoutAfterReveal();
        return;
      }
      this._scheduler.schedule();
    });
    this._disposeList.push(
      refreshHook.tap(() => {
        this.setData();
      }),
      () => this._actions.hideAddUI(),
      () => this._scheduler.dispose(),
      () => clearTimeout(this._deferredRelayoutTimer),
      () => {
        this._revealAnimation?.cancel();
        this._revealAnimation = undefined;
      },
      () => this._observer.disconnect(),
      () => this._nodeElementMap.clear(),
      () => this._measureCache.clear(),
    );
  }

  private _scheduleRelayoutAfterReveal() {
    clearTimeout(this._deferredRelayoutTimer);
    const holdUntil = Math.max(
      this._replaceRevealUntil,
      this._activeTransitionUntil,
    );
    const remaining = Math.max(0, holdUntil - performance.now());
    this._deferredRelayoutTimer = setTimeout(() => {
      this._deferredRelayoutTimer = undefined;
      // Re-check the active deadline in case a newer transition started while
      // waiting, avoiding an interrupting relayout mid-animation.
      if (
        Math.max(this._replaceRevealUntil, this._activeTransitionUntil) >
        performance.now()
      ) {
        this._scheduleRelayoutAfterReveal();
        return;
      }
      this.renderData();
    }, remaining + 24);
  }

  /** Invalidate cached node DOM measurements (e.g. after font or image loads). */
  invalidateMeasureCache(): void {
    this._measureEpoch += 1;
    this._measureCache.clear();
  }

  /** Flush any ResizeObserver relayout deferred while a node edit was active. */
  notifyEditFinished(): void {
    this._scheduler.flushDeferred();
  }

  getStyleContent(): string {
    const { style } = this.options;
    const { id } = this.state;
    const styleText = typeof style === 'function' ? style(id) : '';
    return [this.options.embedGlobalCSS && css, styleText]
      .filter(Boolean)
      .join('\n');
  }

  updateStyle(): void {
    const baseClass = addClass('', 'markmap', this.state.id);
    const collapseClass = this.options.collapseOnHover
      ? 'markmap-collapse-on-hover'
      : '';
    const cardClass =
      this.options.nodeStyle === 'cards' ? 'markmap-node-card-mode' : '';
    const minimalClass =
      this.options.nodeStyle === 'minimal' ? 'markmap-node-minimal-mode' : '';
    const nextClass = [baseClass, collapseClass, cardClass, minimalClass]
      .filter(Boolean)
      .join(' ');
    if (nextClass !== this._lastSvgClass) {
      this._lastSvgClass = nextClass;
      this.svg.attr('class', nextClass);
      this._measureEpoch += 1;
    }
    this.svg.attr('data-node-style', this.options.nodeStyle);
    const style = this.getStyleContent();
    if (style !== this._lastStyleText) {
      this._lastStyleText = style;
      this.styleNode.text(style);
      this._measureEpoch += 1;
    }
  }

  handleZoom = (e: any) => {
    const { transform } = e;
    if (this.diagnostics.enabled) this.diagnostics.zoomEvents += 1;
    this.g.attr('transform', transform);
    if (
      this._actions.addUI ||
      this._actions.addInputUI ||
      this._actions.editOverlay
    ) {
      this._actions.repositionOverlays();
    }
  };

  handlePan = (e: WheelEvent) => {
    e.preventDefault();
    const transform = zoomTransform(this.svg.node()!);
    const newTransform = transform.translate(
      -e.deltaX / transform.k,
      -e.deltaY / transform.k,
    );
    this.svg.call(this.zoom.transform, newTransform);
  };

  async toggleNode(data: INode, recursive = false) {
    const fold = data.payload?.fold ? 0 : 1;
    if (recursive) {
      // recursively
      walkTree(data, (item, next) => {
        item.payload = {
          ...item.payload,
          fold,
        };
        next();
      });
    } else {
      data.payload = {
        ...data.payload,
        fold: data.payload?.fold ? 0 : 1,
      };
    }
    await this.renderData(data, { anchorNode: data });
  }

  handleClick = (e: MouseEvent, d: INode) => {
    let recursive = this.options.toggleRecursively;
    if (isMacintosh ? e.metaKey : e.ctrlKey) recursive = !recursive;
    this.toggleNode(d, recursive);
  };

  private _initializeData(node: IPureNode | INode) {
    return initializeNodeTree(node, this.options);
  }

  private _getMeasureStyleSignature(): string {
    const svgNode = this.svg.node();
    const fontValue = svgNode?.style?.getPropertyValue('--markmap-font') || '';
    if (fontValue !== this._lastFontValue) {
      this._lastFontValue = fontValue;
      this._measureEpoch += 1;
    }
    return buildMeasureStyleSignature({
      styleText: this._lastStyleText,
      fontValue,
      maxWidth: this.options.maxWidth,
      paddingX: this.options.paddingX,
      nodeMinHeight: this.options.nodeMinHeight,
      nodeStyle: this.options.nodeStyle,
      epoch: this._measureEpoch,
    });
  }

  private _relayout(visibleNodes?: INode[]) {
    if (!this.state.data) return;
    if (this.diagnostics.enabled) this.diagnostics.relayoutCalls += 1;

    const diag = this.diagnostics;
    const styleSig = this._getMeasureStyleSignature();
    const measureTargets: Array<{ node: INode; el: HTMLDivElement; html: string; cacheable: boolean }> = [];

    // Read phase: resolve sizes strictly from cache or collect DOM elements
    // for one uninterrupted measurement pass (zero read/write interleaving).
    const nodesToMeasure = visibleNodes || Array.from(this._nodeElementMap.keys());
    for (let i = 0; i < nodesToMeasure.length; i += 1) {
      const d = nodesToMeasure[i];
      const gEl = this._nodeElementMap.get(d);
      if (!gEl) continue;
      const fo = gEl.querySelector(':scope > foreignObject') as SVGForeignObjectElement | null;
      const el = fo?.firstChild?.firstChild as HTMLDivElement | null;
      if (!el) continue;
      const html = this._renderedHtmlCache.get(el) ?? el.innerHTML;
      const hasPendingImg = html.includes('<img') && Array.from(el.querySelectorAll('img')).some((img) => !img.complete);
      if (!hasPendingImg) {
        const cached = this._measureCache.get(html, styleSig);
        if (cached) {
          d.state.size = cached;
          if (diag.enabled) diag.cacheHits += 1;
          continue;
        }
      }
      measureTargets.push({ node: d, el, html, cacheable: !hasPendingImg });
    }

    // Single uninterrupted read-only DOM measurement batch.
    for (let i = 0; i < measureTargets.length; i += 1) {
      const t = measureTargets[i];
      const newSize: [number, number] = [
        Math.max(t.el.scrollWidth, t.el.offsetWidth),
        Math.max(t.el.scrollHeight, t.el.offsetHeight),
      ];
      t.node.state.size = newSize;
      if (t.cacheable) this._measureCache.set(t.html, styleSig, newSize);
      if (diag.enabled) {
        diag.domMeasureCount += 1;
        diag.cacheMisses += 1;
      }
    }

    const { lineWidth, paddingX, spacingHorizontal, spacingVertical, layout } =
      this.options;
    const safeLayout =
      layout === 'two-sided' || layout === 'org-chart' ? layout : 'tree';
    const result = computeMindmapLayout(this.state.data, {
      layout: safeLayout,
      lineWidth,
      paddingX,
      spacingHorizontal,
      spacingVertical,
    });
    this._nodeSides = result.sides;
    this._effectiveLayout = result.effectiveLayout;
    this.state.rect = result.rect;
    this.svg.attr('data-layout', result.effectiveLayout);
  }

  setOptions(opts?: Partial<IMarkmapOptions>): void {
    // Expand `mode` preset before merging, individual options can still override it
    const modePreset =
      opts?.mode === 'display'
        ? {
            editable: false,
            addable: false,
            deletable: false,
            collapseOnHover: false,
            hoverBorder: false,
            clickBorder: false,
          }
        : opts?.mode === 'editable'
          ? {
              editable: true,
              addable: true,
              deletable: true,
              collapseOnHover: true,
              hoverBorder: true,
              clickBorder: true,
            }
          : {};
    this.options = {
      ...this.options,
      ...modePreset,
      ...opts,
    };
    this.options.layout = normalizeLayout(this.options.layout) ?? 'tree';
    this.options.nodeStyle =
      normalizeNodeStyle(this.options.nodeStyle) ?? 'classic';
    if (this.options.zoom) {
      this.svg.call(this.zoom);
    } else {
      this.svg.on('.zoom', null);
    }
    if (this.options.pan) {
      this.svg.on('wheel', this.handlePan);
    } else {
      this.svg.on('wheel', null);
    }
  }

  async setData(
    data?: IPureNode | null,
    opts?: Partial<IMarkmapOptions>,
    update?: IMarkmapUpdateOptions,
  ) {
    if (opts) this.setOptions(opts);
    const replace = Boolean(data && this.state.data && update?.mode === 'replace');
    this.g.interrupt();
    this.g.selectAll('*').interrupt();
    if (replace) {
      // Unrelated documents have no useful node-to-node correspondence. Clear
      // cleanly without cloning the entire SVG/foreignObject tree so tab
      // switches stay lightweight and stutter-free.
      this._actions.hideAddUI();
      this._revealAnimation?.cancel();
      this._revealAnimation = undefined;
      this.svg
        .selectAll<SVGGElement, unknown>('g.markmap-transition-outgoing')
        .interrupt()
        .remove();
      this.g.style('opacity', 1);
      this.g
        .selectAll<SVGForeignObjectElement, INode>('foreignObject')
        .each((d, index, elements) => {
          const el = elements[index].firstChild?.firstChild as Element | null;
          if (el) this._observer.unobserve(el);
        });
      this.g.selectAll('*').remove();
    } else {
      this.g.style('opacity', 1);
    }
    if (data) this.state.data = this._initializeData(data);
    if (!this.state.data) return;
    this.updateStyle();
    await this.renderData(undefined, update);
  }

  /**
   * Get the whole mindmap data.
   *
   * - default: returns internal runtime node tree (`INode`) including `state`
   * - `pure=true`: returns a plain data tree (`IPureNode`) without `state`
   */
  getData(): INode | undefined;
  getData(pure: true): IPureNode | undefined;
  getData(pure?: boolean): INode | IPureNode | undefined {
    const data = this.state.data;
    if (!data) return;
    if (!pure) return data;
    const toPure = (node: INode): IPureNode => ({
      content: node.content,
      payload: node.payload,
      children: (node.children || []).map(toPure),
    });
    return toPure(data);
  }

  async setHighlight(node?: INode | null) {
    this.state.highlight = node || undefined;
    await this.renderData();
  }

  private _getHighlightRect(highlight: INode) {
    const svgNode = this.svg.node()!;
    const transform = zoomTransform(svgNode);
    const padding = 4 / transform.k;
    const rect = {
      ...highlight.state.rect,
    };
    rect.x -= padding;
    rect.y -= padding;
    rect.width += 2 * padding;
    rect.height += 2 * padding;
    return rect;
  }

  async renderData(originData?: INode, update?: IMarkmapUpdateOptions) {
    if (this._disposed) return;
    const renderGen = this._scheduler.nextGeneration();
    if (this.diagnostics.enabled) this.diagnostics.renderDataCalls += 1;
    const svgDom = this.svg.node();
    const anchorRequested = Boolean(
      update?.anchorNode && update?.mode !== 'replace' && !this.options.autoFit && svgDom,
    );
    // Capture live visual coordinates BEFORE interrupting transitions so rapid
    // repeated toggles retarget smoothly from the current rendered frame.
    let anchorSnapshot: { node: INode; prevWorld: WorldPoint; prevZoom: d3.ZoomTransform } | null = null;
    if (anchorRequested && update?.anchorNode && svgDom) {
      const anchorEl = this._nodeElementMap.get(update.anchorNode);
      const liveWorld = parseTranslate(anchorEl?.getAttribute('transform'));
      const fallback = update.anchorNode.state.rect;
      anchorSnapshot = {
        node: update.anchorNode,
        prevWorld: liveWorld ?? { x: fallback.x, y: fallback.y },
        prevZoom: zoomTransform(svgDom),
      };
    }
    // Retarget motion from its current visual state during rapid edits instead
    // of queueing transitions that make cards and connectors flicker.
    this.g.selectAll('*').interrupt();
    if (anchorRequested) this.svg.interrupt();
    const {
      paddingX,
      autoFit,
      color,
      maxWidth,
      lineWidth,
      nodeStyle,
      nodeFill,
      nodeBorder,
      nodeBorderWidth,
      nodeRadius,
      renderNodeContent = (node: INode) => node.content,
    } = this.options;
    const rootNode = this.state.data;
    if (!rootNode) return;
    const replacing = update?.mode === 'replace';
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const revealDuration = 240;
    this._replaceRevealUntil =
      performance.now() + (replacing && !reduceMotion ? revealDuration + 40 : 0);

    const fullParentMap: Record<number, number> = {};
    walkTree(rootNode, (item, next, parent) => {
      if (parent) fullParentMap[item.state.id] = parent.state.id;
      next();
    });

    const nodeMap: Record<number, INode> = {};
    const parentMap: Record<number, number> = {};
    const nodes: INode[] = [];
    walkTree(rootNode, (item, next, parent) => {
      if (!item.payload?.fold) next();
      nodeMap[item.state.id] = item;
      if (parent) parentMap[item.state.id] = parent.state.id;
      nodes.push(item);
    });
    if (this.diagnostics.enabled) this.diagnostics.lastVisibleNodes = nodes.length;

    const originMap: Record<number, number> = {};
    const sourceRectMap: Record<
      number,
      { x: number; y: number; width: number; height: number }
    > = {};
    const setOriginNode = (originNode: INode | undefined) => {
      if (!originNode || originMap[originNode.state.id]) return;
      walkTree(originNode, (item, next) => {
        originMap[item.state.id] = originNode.state.id;
        next();
      });
    };
    const getOriginSourceRect = (node: INode) => {
      const rect = sourceRectMap[originMap[node.state.id]];
      return rect || rootNode.state.rect;
    };
    sourceRectMap[rootNode.state.id] = rootNode.state.rect;
    if (originData) setOriginNode(originData);

    // Update highlight
    let { highlight } = this.state;
    if (highlight && !nodeMap[highlight.state.id]) highlight = undefined;
    let highlightNodes = this.g
      .selectAll(childSelector(SELECTOR_HIGHLIGHT))
      .selectAll<SVGRectElement, INode>(childSelector<SVGRectElement>('rect'))
      .data(highlight ? [this._getHighlightRect(highlight)] : [])
      .join('rect')
      .attr('x', (d) => d.x)
      .attr('y', (d) => d.y)
      .attr('width', (d) => d.width)
      .attr('height', (d) => d.height);

    // Update the nodes
    // 操作节点容器 <g>
    const mmG = this.g
      .selectAll<SVGGElement, INode>(childSelector<SVGGElement>(SELECTOR_NODE))
      .each((d) => {
        // Save the current rects before updating nodes
        sourceRectMap[d.state.id] = d.state.rect;
      })
      .data(nodes, (d) => d.state.key);
    const mmGEnter = mmG
      .enter()
      .append('g')
      .attr('data-depth', (d) => d.state.depth)
      .attr('data-path', (d) => d.state.path)
      .each((d) => {
        setOriginNode(nodeMap[parentMap[d.state.id]]);
      });
    const mmGExit = mmG.exit<INode>().each((d) => {
      this._nodeElementMap.delete(d);
      setOriginNode(nodeMap[parentMap[d.state.id]]);
    });
    const mmGMerge = mmG
      .merge(mmGEnter)
      .attr('class', (d) =>
        ['markmap-node', d.payload?.fold && 'markmap-fold']
          .filter(Boolean)
          .join(' '),
      );
    this._nodeElementMap.clear();
    mmGMerge.each((d, i, els) => {
      this._nodeElementMap.set(d, els[i]);
    });

    // Draw card surfaces as SVG geometry so the appearance is preserved by
    // SVG, bitmap, PDF and standalone HTML exports.
    const mmCard = mmGMerge
      .selectAll<SVGRectElement, INode>(
        childSelector<SVGRectElement>('rect.markmap-node-card'),
      )
      .data(
        (d) => (nodeStyle === 'cards' ? [d] : []),
        (d) => d.state.key,
      );
    mmCard.exit().remove();
    const centerAnchor = nodeStyle === 'cards' || nodeStyle === 'minimal';
    const mmCardMerge = mmCard
      .enter()
      .insert('rect', ':first-child')
      .attr('class', 'markmap-node-card')
      .merge(mmCard)
      .attr('data-depth', (d) => d.state.depth)
      .attr('data-leaf', (d) => (d.children?.length ? 'false' : 'true'))
      .attr('data-accent', (d) => color(d));

    // Update lines under the content (classic mode only)
    // 节点底部横线 <line>
    const mmLine = mmGMerge
      .selectAll<SVGLineElement, INode>(childSelector<SVGLineElement>('line'))
      .data(
        (d) => (nodeStyle === 'classic' ? [d] : []),
        (d) => d.state.key,
      );
    mmLine.exit().remove();
    const mmLineEnter = mmLine
      .enter()
      .append('line')
      .attr('stroke', (d) => color(d))
      .attr('stroke-width', 0);
    const mmLineMerge = mmLine.merge(mmLineEnter);

    // Circle to link to children of the node
    //折叠圆圈 <circle>
    const mmCircle = mmGMerge
      .selectAll<
        SVGCircleElement,
        INode
      >(childSelector<SVGCircleElement>('circle'))
      .data(
        (d) => (d.children?.length ? [d] : []),
        (d) => d.state.key,
      );
    // Remove circles whose parent node no longer has children (e.g. after deleting the last child)
    if (replacing) {
      mmCircle.exit<INode>().remove();
    } else {
      this.transition(mmCircle.exit<INode>())
        .attr('r', 0)
        .attr('stroke-width', 0)
        .remove();
    }
    const mmCircleEnter = mmCircle
      .enter()
      .append('circle')
      .attr('stroke-width', 0)
      .attr('r', 0)
      .on('click', (e, d) => this.handleClick(e, d))
      .on('mousedown', stopPropagation);
    const mmCircleMerge = mmCircleEnter
      .merge(mmCircle)
      .attr('stroke', (d) => color(d))
      .attr('fill', (d) =>
        d.payload?.fold && d.children
          ? color(d)
          : 'var(--markmap-circle-open-bg)',
      );

    const observer = this._observer;
    const mmFo = mmGMerge
      .selectAll<
        SVGForeignObjectElement,
        INode
      >(childSelector<SVGForeignObjectElement>('foreignObject'))
      .data(
        (d) => [d],
        (d) => d.state.key,
      );

    //节点文字容器 <foreignObject>
    const mmFoEnter = mmFo
      .enter()
      .append('foreignObject')
      .attr('class', 'markmap-foreign')
      .attr('x', paddingX)
      .attr('y', 0)
      .style('opacity', 0)
      .on('mousedown', stopPropagation)
      .on('dblclick', (e, d) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        this._actions.handleEdit(e as MouseEvent, d);
      });
    const isPointerInsideContent = (e: MouseEvent, fo: SVGForeignObjectElement) => {
      const contentDiv = fo.firstChild?.firstChild as HTMLDivElement | null;
      if (!contentDiv) return false;
      const rect = contentDiv.getBoundingClientRect();
      return (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      );
    };
    mmFoEnter
      // The outer `<div>` with a width of `maxWidth`
      .append<HTMLDivElement>('xhtml:div')
      // The inner `<div>` with `display: inline-block` to get the proper width
      .append<HTMLDivElement>('xhtml:div')
      .attr('xmlns', 'http://www.w3.org/1999/xhtml');
    mmFoEnter
      .on('dblclick', (e, d) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        this._actions.handleEdit(e as MouseEvent, d);
      })
      .on('mouseenter', (e: MouseEvent) => {
        if (!this.options.hoverBorder) return;
        const fo = e.currentTarget as SVGForeignObjectElement;
        const gEl = fo.parentElement;
        if (gEl && isPointerInsideContent(e, fo)) {
          gEl.classList.add('markmap-node-hovered');
        }
      })
      .on('mousemove', (e: MouseEvent) => {
        if (!this.options.hoverBorder) return;
        const fo = e.currentTarget as SVGForeignObjectElement;
        const gEl = fo.parentElement;
        if (gEl) {
          gEl.classList.toggle('markmap-node-hovered', isPointerInsideContent(e, fo));
        }
      })
      .on('mouseleave', (e: MouseEvent) => {
        if (!this.options.hoverBorder) return;
        const fo = e.currentTarget as SVGForeignObjectElement;
        fo.parentElement?.classList.remove('markmap-node-hovered');
      })
      .on('click', (e: MouseEvent, d) => {
        if (this._actions.editingNode || this._actions.editOverlay) return;
        e.stopPropagation();
        const fo = e.currentTarget as SVGForeignObjectElement;
        if (!isPointerInsideContent(e, fo)) return;
        this._actions.selectedNode = d;
        if (this.options.clickBorder) {
          this.g
            .selectAll<SVGGElement, INode>(childSelector<SVGGElement>(SELECTOR_NODE))
            .classed('markmap-selected', (n) => n === d);
        }
        if (this.options.addable) {
          this._actions.showAddUI(d);
        }
      });
    const mmFoExit = mmGExit.selectAll<SVGForeignObjectElement, INode>(
      childSelector<SVGForeignObjectElement>('foreignObject'),
    );
    mmFoExit.each(function () {
      const el = this.firstChild?.firstChild as Element | null;
      if (el) observer.unobserve(el);
    });
    const mmFoMerge = mmFoEnter.merge(mmFo);
    // Only update innerHTML when rendered HTML actually changed, and keep the
    // element->node map current so ResizeObserver avoids O(N) lookups.
    const htmlCache = this._renderedHtmlCache;
    const elementNodeMap = this._elementNodeMap;
    const observedElements = this._observedElements;
    mmFoMerge.each(function (d) {
      const el = this.firstChild?.firstChild as HTMLDivElement | null;
      if (!el) return;
      elementNodeMap.set(el, d);
      const nextHtml = renderNodeContent(d);
      if (htmlCache.get(el) !== nextHtml) {
        el.innerHTML = nextHtml;
        htmlCache.set(el, nextHtml);
      }
      if (!observedElements.has(el)) {
        observedElements.add(el);
        observer.observe(el);
      }
    });

    // Update the links
    const links = nodes.flatMap((node) =>
      node.payload?.fold
        ? []
        : node.children.map((child) => ({ source: node, target: child })),
    );
    const mmPath = this.g
      .selectAll<
        SVGPathElement,
        { source: INode; target: INode }
      >(childSelector<SVGPathElement>(SELECTOR_LINK))
      .data(links, (d) => d.target.state.key);
    const mmPathExit = mmPath.exit<{ source: INode; target: INode }>();
    const isOrgChartInit = this._effectiveLayout === 'org-chart';
    const mmPathEnter = mmPath
      .enter()
      .insert('path', 'g')
      .attr('class', 'markmap-link')
      .attr('data-depth', (d) => d.target.state.depth)
      .attr('data-path', (d) => d.target.state.path)
      .attr('d', (d) => {
        const originRect = getOriginSourceRect(d.target);
        if (isOrgChartInit) {
          const pathOrigin: [number, number] = [
            originRect.x + originRect.width / 2,
            originRect.y + originRect.height,
          ];
          return linkShapeVertical({ source: pathOrigin, target: pathOrigin });
        }
        const pathOrigin: [number, number] = [
          originRect.x + originRect.width,
          originRect.y +
            (centerAnchor ? originRect.height / 2 : originRect.height),
        ];
        return linkShape({ source: pathOrigin, target: pathOrigin });
      })
      .attr('stroke-width', 0)
      .style('opacity', 0);
    const mmPathMerge = mmPathEnter.merge(mmPath);

    this.svg.style(
      '--markmap-max-width',
      maxWidth ? `${maxWidth}px` : (null as any),
    );
    await new Promise(requestAnimationFrame);
    if (this._disposed || this._scheduler.generation !== renderGen) return;
    // Note: d.state.rect is only available after relayout
    this._relayout(nodes);
    this._scheduler.cancel();
    const isOrgChart = this._effectiveLayout === 'org-chart';
    const circleRadius = nodeStyle === 'minimal' ? 4 : 6;
    const circleStrokeWidth = nodeStyle === 'minimal' ? 1.25 : 1.5;

    const getNodeAnchorPoint = (
      rect: { x: number; y: number; width: number; height: number },
      isLeft: boolean,
      lw: number,
    ): [number, number] => {
      if (isOrgChart) {
        return [
          rect.x + rect.width / 2,
          rect.y + rect.height + (nodeStyle === 'classic' ? lw / 2 : 0),
        ];
      }
      return [
        isLeft ? rect.x : rect.x + rect.width,
        rect.y + (centerAnchor ? rect.height / 2 : rect.height + lw / 2),
      ];
    };

    const getNodeAnchoredTranslate = (
      nodeRect: { x: number; y: number; width: number; height: number },
      anchorRect: { x: number; y: number; width: number; height: number },
      isLeft: boolean,
    ): string => {
      if (isOrgChart) {
        return `translate(${anchorRect.x + anchorRect.width / 2 - nodeRect.width / 2},${anchorRect.y + anchorRect.height - nodeRect.height * 0.25})`;
      }
      const startX = isLeft
        ? anchorRect.x - nodeRect.width * 0.85
        : anchorRect.x + anchorRect.width - nodeRect.width * 0.15;
      const startY =
        anchorRect.y + anchorRect.height / 2 - nodeRect.height / 2;
      return `translate(${startX},${startY})`;
    };

    const getCollapseTargetRect = (node: INode) => {
      let cursorId: number | undefined = fullParentMap[node.state.id];
      const visited = new Set<number>();
      while (cursorId !== undefined && !visited.has(cursorId)) {
        visited.add(cursorId);
        const visibleAncestor = nodeMap[cursorId];
        if (visibleAncestor) return visibleAncestor.state.rect;
        cursorId = fullParentMap[cursorId];
      }
      return sourceRectMap[originMap[node.state.id]] || rootNode.state.rect;
    };

    const getLinkPath = (d: { source: INode; target: INode }) => {
      const origSource = d.source;
      const origTarget = d.target;
      if (isOrgChart) {
        const source: [number, number] = [
          origSource.state.rect.x + origSource.state.rect.width / 2,
          origSource.state.rect.y +
            origSource.state.rect.height +
            (nodeStyle === 'classic' ? lineWidth(origSource) / 2 : 0),
        ];
        const target: [number, number] = [
          origTarget.state.rect.x + origTarget.state.rect.width / 2,
          origTarget.state.rect.y,
        ];
        return linkShapeVertical({ source, target });
      }
      const isLeft = this.getNodeSide(origTarget) === 'left';
      const source: [number, number] = [
        isLeft
          ? origSource.state.rect.x
          : origSource.state.rect.x + origSource.state.rect.width,
        origSource.state.rect.y +
          (centerAnchor
            ? origSource.state.rect.height / 2
            : origSource.state.rect.height + lineWidth(origSource) / 2),
      ];
      const target: [number, number] = [
        isLeft
          ? origTarget.state.rect.x + origTarget.state.rect.width
          : origTarget.state.rect.x,
        origTarget.state.rect.y +
          (centerAnchor
            ? origTarget.state.rect.height / 2
            : origTarget.state.rect.height + lineWidth(origTarget) / 2),
      ];
      return linkShape({ source, target });
    };

    // Tab-switch / full-document replacement: place the entire tree synchronously
    // and reveal it with ONE GPU-composited WAAPI animation (zero cloning, zero
    // stroke-dashoffset measurement, zero per-node D3 transition overhead).
    if (replacing) {
      this._activeTransitionUntil = 0;
      mmGExit.remove();
      mmPathExit.remove();
      highlightNodes = highlightNodes
        .data(highlight ? [this._getHighlightRect(highlight)] : [])
        .join('rect')
        .attr('x', (d) => d.x)
        .attr('y', (d) => d.y)
        .attr('width', (d) => d.width)
        .attr('height', (d) => d.height);
      mmGMerge
        .attr('data-side', (d) =>
          d === rootNode ? 'root' : this.getNodeSide(d),
        )
        .attr(
          'transform',
          (d) => `translate(${d.state.rect.x},${d.state.rect.y})`,
        )
        .style('opacity', 1)
        .style('filter', null);
      mmLineMerge
        .attr('y1', (d) => d.state.rect.height + lineWidth(d) / 2)
        .attr('y2', (d) => d.state.rect.height + lineWidth(d) / 2)
        .attr('x1', -1)
        .attr('x2', (d) => d.state.rect.width + 2)
        .attr('stroke', (d) => color(d))
        .attr('stroke-width', lineWidth);
      mmCardMerge
        .attr('x', 0)
        .attr('y', 0)
        .attr('width', (d) => d.state.rect.width)
        .attr('height', (d) => d.state.rect.height)
        .attr('rx', nodeRadius)
        .attr('ry', nodeRadius)
        .attr('fill', nodeFill)
        .attr('stroke', nodeBorder)
        .attr('stroke-width', nodeBorderWidth);
      mmCircleMerge
        .attr('cx', (d) =>
          isOrgChart
            ? d.state.rect.width / 2
            : d !== rootNode && this.getNodeSide(d) === 'left'
              ? -4
              : d.state.rect.width + 4,
        )
        .attr('cy', (d) =>
          isOrgChart
            ? d.state.rect.height +
              (nodeStyle === 'classic' ? lineWidth(d) / 2 : 0) +
              4
            : centerAnchor
              ? d.state.rect.height / 2
              : d.state.rect.height + lineWidth(d) / 2,
        )
        .attr('r', circleRadius)
        .attr('stroke-width', circleStrokeWidth);
      mmFoMerge
        .attr('x', paddingX)
        .attr('y', 0)
        .attr('width', (d) => Math.max(0, d.state.rect.width - paddingX * 2))
        .attr('height', (d) => d.state.rect.height)
        .style('opacity', 1);
      mmPathMerge
        .attr('stroke-dasharray', null)
        .attr('stroke-dashoffset', null)
        .attr('stroke', (d) => color(d.target))
        .attr('stroke-width', (d) => lineWidth(d.target))
        .attr('d', getLinkPath)
        .style('opacity', 1);

      if (update?.fit && svgDom) {
        const box = svgDom.getBoundingClientRect();
        if (box.width > 0 && box.height > 0) {
          void this.fit(this.options.maxInitialScale, 0);
        }
      }

      this._revealAnimation?.cancel();
      this._revealAnimation = undefined;
      if (!reduceMotion && svgDom && typeof svgDom.animate === 'function') {
        const anim = svgDom.animate(
          [
            { opacity: 0, transform: 'scale(0.985)', filter: 'blur(2.5px)' },
            { opacity: 1, transform: 'scale(1)', filter: 'blur(0px)' },
          ],
          {
            duration: revealDuration,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          },
        );
        this._revealAnimation = anim;
        this._replaceRevealUntil = performance.now() + revealDuration + 20;
        const clearAnim = () => {
          if (this._revealAnimation === anim) this._revealAnimation = undefined;
        };
        anim.onfinish = clearAnim;
        anim.oncancel = clearAnim;
      } else {
        this._replaceRevealUntil = 0;
      }
      if (autoFit && !update?.fit) this.fit(this.options.maxInitialScale, 0);
      return;
    }

    const instantLayout = nodes.length >= LARGE_GRAPH_NODE_THRESHOLD;
    const prevDuration = this.options.duration;
    if (instantLayout) this.options.duration = 0;
    const effectiveDuration =
      instantLayout || reduceMotion ? 0 : this.options.duration;
    this._activeTransitionUntil =
      effectiveDuration > 0 ? performance.now() + effectiveDuration + 32 : 0;
    const enteringElements = new Set<SVGGElement>();
    mmGEnter.each(function () {
      enteringElements.add(this);
    });
    const useBlur =
      effectiveDuration > 0 &&
      !reduceMotion &&
      mmGEnter.size() + mmGExit.size() <= 40;
    try {
      // Compute and apply synchronized viewport anchor compensation on explicit
      // fold/expand so the clicked node stays pinned on screen during retargeting.
      if (anchorSnapshot && svgDom) {
        const visibleSet = new Set(nodes);
        const parentNodeMap = new Map<INode, INode>();
        for (const n of nodes) {
          const pid = parentMap[n.state.id];
          if (pid && nodeMap[pid]) parentNodeMap.set(n, nodeMap[pid]);
        }
        const resolvedAnchor = resolveVisibleAnchor(
          anchorSnapshot.node,
          visibleSet,
          parentNodeMap,
        );
        if (resolvedAnchor) {
          const prevWorld =
            resolvedAnchor === anchorSnapshot.node
              ? anchorSnapshot.prevWorld
              : (parseTranslate(this._nodeElementMap.get(resolvedAnchor)?.getAttribute('transform')) ?? {
                  x: resolvedAnchor.state.rect.x,
                  y: resolvedAnchor.state.rect.y,
                });
          const nextWorld = {
            x: resolvedAnchor.state.rect.x,
            y: resolvedAnchor.state.rect.y,
          };
          const targetZoom = computeAnchorZoomTransform(
            prevWorld,
            nextWorld,
            anchorSnapshot.prevZoom,
          );
          const moved =
            Math.abs(targetZoom.x - anchorSnapshot.prevZoom.x) > 0.01 ||
            Math.abs(targetZoom.y - anchorSnapshot.prevZoom.y) > 0.01;
          if (moved) {
            this.svg.interrupt();
            if (effectiveDuration <= 0) {
              this.svg.call(this.zoom.transform, targetZoom);
              // Apply node transform synchronously with the viewport jump so
              // reduced-motion / instant updates have zero single-frame drift.
              mmGMerge.attr(
                'transform',
                (d) => `translate(${d.state.rect.x},${d.state.rect.y})`,
              );
            } else {
              this.transition(this.svg, effectiveDuration).call(
                this.zoom.transform,
                targetZoom,
              );
            }
          }
        }
      }

    highlightNodes = highlightNodes
      .data(highlight ? [this._getHighlightRect(highlight)] : [])
      .join('rect');
    this.transition(highlightNodes)
      .attr('x', (d) => d.x)
      .attr('y', (d) => d.y)
      .attr('width', (d) => d.width)
      .attr('height', (d) => d.height);

    mmGMerge.attr('data-side', (d) =>
      d === rootNode ? 'root' : this.getNodeSide(d),
    );
    mmGEnter
      .attr('transform', (d) => {
        const originRect = getOriginSourceRect(d);
        const isLeft = d !== rootNode && this.getNodeSide(d) === 'left';
        return getNodeAnchoredTranslate(d.state.rect, originRect, isLeft);
      })
      .style('opacity', 0)
      .style('filter', () => (useBlur ? 'blur(3px)' : null));
    const exitTransition = this.transition(mmGExit)
      .style('opacity', 0)
      .attr('transform', (d) => {
        const isLeft = d !== rootNode && this.getNodeSide(d) === 'left';
        return getNodeAnchoredTranslate(
          d.state.rect,
          getCollapseTargetRect(d),
          isLeft,
        );
      });
    if (useBlur) {
      exitTransition.styleTween('filter', () => (t) => `blur(${(t * 3).toFixed(2)}px)`);
    }
    exitTransition.remove();

    const nodeTransition = this.transition(mmGMerge, effectiveDuration)
      .attr(
        'transform',
        (d) => `translate(${d.state.rect.x},${d.state.rect.y})`,
      )
      .style('opacity', 1);
    if (useBlur) {
      nodeTransition.styleTween('filter', function () {
        if (!enteringElements.has(this)) return () => '';
        return (t) => (t >= 1 ? '' : `blur(${((1 - t) * 3).toFixed(2)}px)`);
      });
    } else {
      mmGMerge.style('filter', null);
    }
    nodeTransition
      .on('end interrupt', function () {
        this.style.removeProperty('filter');
      })
      .on('end', () => {
        if (
          this._actions.addUI ||
          this._actions.addInputUI ||
          this._actions.editOverlay
        ) {
          this._actions.repositionOverlays();
        }
      });

    const mmLineExit = mmGExit.selectAll<SVGLineElement, INode>(
      childSelector<SVGLineElement>('line'),
    );
    this.transition(mmLineExit)
      .attr('x1', (d) => d.state.rect.width)
      .attr('stroke-width', 0);
    mmLineEnter
      .attr('x1', (d) => d.state.rect.width)
      .attr('x2', (d) => d.state.rect.width);
    mmLineMerge
      .attr('y1', (d) => d.state.rect.height + lineWidth(d) / 2)
      .attr('y2', (d) => d.state.rect.height + lineWidth(d) / 2);
    this.transition(mmLineMerge)
      .attr('x1', -1)
      .attr('x2', (d) => d.state.rect.width + 2)
      .attr('stroke', (d) => color(d))
      .attr('stroke-width', lineWidth);

    this.transition(mmCardMerge)
      .attr('x', 0)
      .attr('y', 0)
      .attr('width', (d) => d.state.rect.width)
      .attr('height', (d) => d.state.rect.height)
      .attr('rx', nodeRadius)
      .attr('ry', nodeRadius)
      .attr('fill', nodeFill)
      .attr('stroke', nodeBorder)
      .attr('stroke-width', nodeBorderWidth);

    const mmCircleExit = mmGExit.selectAll<SVGCircleElement, INode>(
      childSelector<SVGCircleElement>('circle'),
    );
    this.transition(mmCircleExit).attr('r', 0).attr('stroke-width', 0);

    // 控制折叠圈的位置大小和样式
    this.transition(mmCircleMerge)
      .attr('cx', (d) =>
        isOrgChart
          ? d.state.rect.width / 2
          : d !== rootNode && this.getNodeSide(d) === 'left'
            ? -4
            : d.state.rect.width + 4,
      )
      .attr('cy', (d) =>
        isOrgChart
          ? d.state.rect.height +
            (nodeStyle === 'classic' ? lineWidth(d) / 2 : 0) +
            4
          : centerAnchor
            ? d.state.rect.height / 2
            : d.state.rect.height + lineWidth(d) / 2,
      )
      .attr('r', circleRadius)
      .attr('stroke-width', circleStrokeWidth);
    this.transition(mmFoExit).style('opacity', 0);
    mmFoMerge
      .attr('x', paddingX)
      .attr('y', 0)
      .attr('width', (d) => Math.max(0, d.state.rect.width - paddingX * 2))
      .attr('height', (d) => d.state.rect.height);
    this.transition(mmFoMerge).style('opacity', 1);

    // Re-anchor newly entered links at the parent edge for the active layout & side
    mmPathEnter.attr('d', (d) => {
      const originRect = getOriginSourceRect(d.target);
      const isLeft = this.getNodeSide(d.target) === 'left';
      const anchor = getNodeAnchorPoint(
        originRect,
        isLeft,
        lineWidth(d.source),
      );
      return isOrgChart
        ? linkShapeVertical({ source: anchor, target: anchor })
        : linkShape({ source: anchor, target: anchor });
    });

    this.transition(mmPathExit)
      .style('opacity', 0)
      .attr('stroke-width', 0)
      .attr('d', (d) => {
        const destRect = getCollapseTargetRect(d.target);
        const isLeft = this.getNodeSide(d.target) === 'left';
        const anchor = getNodeAnchorPoint(
          destRect,
          isLeft,
          lineWidth(d.source),
        );
        return isOrgChart
          ? linkShapeVertical({ source: anchor, target: anchor })
          : linkShape({ source: anchor, target: anchor });
      })
      .remove();

    mmPathMerge
      .attr('stroke-dasharray', null)
      .attr('stroke-dashoffset', null);
    this.transition(mmPathMerge)
      .style('opacity', 1)
      .attr('stroke', (d) => color(d.target))
      .attr('stroke-width', (d) => lineWidth(d.target))
      .attr('d', getLinkPath);

    } finally {
      this.options.duration = prevDuration;
    }
    if (autoFit) this.fit();
  }

  /** Interrupt active transitions and keep current settled geometry. */
  interruptTransitions(): void {
    this._revealAnimation?.cancel();
    this._revealAnimation = undefined;
    this._activeTransitionUntil = 0;
    this.svg.interrupt();
    this.g.interrupt();
    this.g.selectAll('*').interrupt();
    this.g.selectAll<SVGGElement, INode>(SELECTOR_NODE).style('filter', null);
  }


  transition<T extends d3.BaseType, U, P extends d3.BaseType, Q>(
    sel: d3.Selection<T, U, P, Q>,
    requestedDuration = this.options.duration,
  ): d3.Transition<T, U, P, Q> {
    if (this.diagnostics.enabled) this.diagnostics.transitionCount += 1;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    return sel
      .transition()
      .duration(reduceMotion ? 0 : requestedDuration)
      .ease(easeCubicOut);
  }

  /**
   * Fit the content to the viewport.
   */
  async fit(
    maxScale = this.options.maxInitialScale,
    duration = this.options.duration,
  ): Promise<void> {
    const svgNode = this.svg.node()!;
    const { width: offsetWidth, height: offsetHeight } =
      svgNode.getBoundingClientRect();
    const { fitRatio } = this.options;
    const { x1, y1, x2, y2 } = this.state.rect;
    const naturalWidth = x2 - x1;
    const naturalHeight = y2 - y1;
    if (naturalWidth <= 0 || naturalHeight <= 0 || offsetWidth <= 0 || offsetHeight <= 0) return;
    const scale = Math.min(
      (offsetWidth / naturalWidth) * fitRatio,
      (offsetHeight / naturalHeight) * fitRatio,
      maxScale,
    );
    const initialZoom = zoomIdentity
      .translate(
        (offsetWidth - naturalWidth * scale) / 2 - x1 * scale,
        (offsetHeight - naturalHeight * scale) / 2 - y1 * scale,
      )
      .scale(scale);
    if (duration <= 0) {
      this.svg.interrupt();
      this.svg.call(this.zoom.transform, initialZoom);
      return;
    }
    return this.transition(this.svg, duration)
      .call(this.zoom.transform, initialZoom)
      .end()
      .catch(noop);
  }

  findElement(node: INode) {
    const g = this._nodeElementMap.get(node);
    if (g && g.isConnected) return { data: node, g };
    return undefined;
  }

  /**
   * Pan the content to make the provided node visible in the viewport.
   */
  async ensureVisible(node: INode, padding?: Partial<IPadding>) {
    const itemData = this.findElement(node)?.data;
    if (!itemData) return;
    const svgNode = this.svg.node()!;
    const relRect = svgNode.getBoundingClientRect();
    const transform = zoomTransform(svgNode);
    const [left, right] = [
      itemData.state.rect.x,
      itemData.state.rect.x + itemData.state.rect.width + 2,
    ].map((x) => x * transform.k + transform.x);
    const [top, bottom] = [
      itemData.state.rect.y,
      itemData.state.rect.y + itemData.state.rect.height,
    ].map((y) => y * transform.k + transform.y);
    // Skip if the node includes or is included in the container.
    const pd: IPadding = {
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      ...padding,
    };
    const dxs = [pd.left - left, relRect.width - pd.right - right];
    const dys = [pd.top - top, relRect.height - pd.bottom - bottom];
    const dx = dxs[0] * dxs[1] > 0 ? minBy(dxs, Math.abs) / transform.k : 0;
    const dy = dys[0] * dys[1] > 0 ? minBy(dys, Math.abs) / transform.k : 0;
    if (dx || dy) {
      const newTransform = transform.translate(dx, dy);
      return this.transition(this.svg)
        .call(this.zoom.transform, newTransform)
        .end()
        .catch(noop);
    }
  }

  /** @deprecated Use `ensureVisible` instead */
  ensureView = this.ensureVisible;

  async centerNode(node: INode, padding?: Partial<IPadding>) {
    const itemData = this.findElement(node)?.data;
    if (!itemData) return;
    const svgNode = this.svg.node()!;
    const relRect = svgNode.getBoundingClientRect();
    const transform = zoomTransform(svgNode);
    const x =
      (itemData.state.rect.x + itemData.state.rect.width / 2) * transform.k +
      transform.x;
    const y =
      (itemData.state.rect.y + itemData.state.rect.height / 2) * transform.k +
      transform.y;
    const pd: IPadding = {
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      ...padding,
    };
    const cx = (pd.left + relRect.width - pd.right) / 2;
    const cy = (pd.top + relRect.height - pd.bottom) / 2;
    const dx = (cx - x) / transform.k;
    const dy = (cy - y) / transform.k;
    if (dx || dy) {
      const newTransform = transform.translate(dx, dy);
      return this.transition(this.svg)
        .call(this.zoom.transform, newTransform)
        .end()
        .catch(noop);
    }
  }

  /**
   * Scale content with it pinned at the center of the viewport.
   */
  async rescale(scale: number): Promise<void> {
    const svgNode = this.svg.node()!;
    const { width: offsetWidth, height: offsetHeight } =
      svgNode.getBoundingClientRect();
    const halfWidth = offsetWidth / 2;
    const halfHeight = offsetHeight / 2;
    const transform = zoomTransform(svgNode);
    const newTransform = transform
      .translate(
        ((halfWidth - transform.x) * (1 - scale)) / transform.k,
        ((halfHeight - transform.y) * (1 - scale)) / transform.k,
      )
      .scale(scale);
    return this.transition(this.svg)
      .call(this.zoom.transform, newTransform)
      .end()
      .catch(noop);
  }

  destroy() {
    this._disposed = true;
    this.svg.on('.zoom', null);
    this.svg.html(null);
    this._disposeList.forEach((fn) => {
      fn();
    });
  }

  static create(
    svg: string | SVGElement | ID3SVGElement,
    opts?: Partial<IMarkmapOptions>,
    data: IPureNode | null = null,
  ): Markmap {
    const mm = new Markmap(svg, opts);
    if (data) {
      mm.setData(data).then(() => {
        mm.fit(); // always fit for the first render
      });
    }
    return mm;
  }
}
