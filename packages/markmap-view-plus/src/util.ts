import { scaleOrdinal } from 'd3';
import { INode } from 'markmap-common';
import { defaultOptions, lineWidthFactory } from './constants';
import {
  IMarkmapColorScheme,
  IMarkmapJSONOptions,
  IMarkmapLayout,
  IMarkmapNodeStyle,
  IMarkmapOptions,
} from './types';

export function normalizeLayout(value: unknown): IMarkmapLayout | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (
    normalized === 'tree' ||
    normalized === 'two-sided' ||
    normalized === 'org-chart'
  ) {
    return normalized;
  }
  return undefined;
}

export function normalizeNodeStyle(
  value: unknown,
): IMarkmapNodeStyle | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'classic') return 'classic';
  if (normalized === 'cards' || normalized === 'card') return 'cards';
  if (normalized === 'minimal') return 'minimal';
  return undefined;
}

export function normalizeColorScheme(
  value: unknown,
): IMarkmapColorScheme | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'light' || normalized === 'dark' || normalized === 'auto') {
    return normalized;
  }
  return undefined;
}

/**
 * Converts upstream Markmap 1.x 0-based `foldLevel` (Root = 0, Level-1 = 1, ...)
 * to markmap-view-plus 1-based `initialExpandLevel` (where folding triggers
 * when `item.state.depth >= initialExpandLevel` and Root has `depth === 1`).
 */
export function foldLevelToExpandLevel(foldLevel: number): number {
  if (!Number.isFinite(foldLevel) || foldLevel < 0) return -1;
  return Math.floor(foldLevel) + 1;
}

export function deriveOptions(jsonOptions?: Partial<IMarkmapJSONOptions>) {
  const derivedOptions: Partial<IMarkmapOptions> = {};
  const options = { ...jsonOptions };

  const { color, colorFreezeLevel, lineWidth } = options;
  if (color?.length === 1) {
    const solidColor = color[0];
    derivedOptions.color = () => solidColor;
  } else if (color?.length) {
    const colorFn = scaleOrdinal(color);
    derivedOptions.color = (node: INode) => colorFn(`${node.state.path}`);
  }
  if (colorFreezeLevel) {
    const color = derivedOptions.color || defaultOptions.color;
    derivedOptions.color = (node: INode) => {
      node = {
        ...node,
        state: {
          ...node.state,
          path: node.state.path.split('.').slice(0, colorFreezeLevel).join('.'),
        },
      };
      return color(node);
    };
  }
  if (lineWidth) {
    const args = Array.isArray(lineWidth) ? lineWidth : [lineWidth, 0, 1];
    derivedOptions.lineWidth = lineWidthFactory(
      ...(args as Parameters<typeof lineWidthFactory>),
    );
  }

  const numberKeys = [
    'duration',
    'fitRatio',
    'initialExpandLevel',
    'maxInitialScale',
    'maxWidth',
    'nodeMinHeight',
    'paddingX',
    'spacingHorizontal',
    'spacingVertical',
  ] as const;
  numberKeys.forEach((key) => {
    const value = options[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      derivedOptions[key] = value;
    }
  });

  if (
    derivedOptions.initialExpandLevel === undefined &&
    typeof options.foldLevel === 'number' &&
    Number.isFinite(options.foldLevel)
  ) {
    derivedOptions.initialExpandLevel = foldLevelToExpandLevel(
      options.foldLevel,
    );
  }

  const booleanKeys = ['zoom', 'pan'] as const;
  booleanKeys.forEach((key) => {
    const value = options[key];
    if (value != null) derivedOptions[key] = !!value;
  });

  const layout = normalizeLayout(options.layout);
  if (layout) derivedOptions.layout = layout;

  const theme = normalizeNodeStyle(
    options.theme ?? (options as { nodeStyle?: unknown }).nodeStyle,
  );
  if (theme) derivedOptions.nodeStyle = theme;

  return derivedOptions;
}

/**
 * Credit: https://gist.github.com/jlevy/c246006675becc446360a798e2b2d781?permalink_comment_id=4738050#gistcomment-4738050
 */
export function simpleHash(str: string) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
}

export function childSelector<T extends Element>(
  filter?: string | ((el: T) => boolean),
): () => T[] {
  if (typeof filter === 'string') {
    const selector = filter;
    filter = (el: T): boolean => el.matches(selector);
  }
  const filterFn = filter;
  return function selector(this: Element): T[] {
    let nodes = Array.from(this.childNodes as NodeListOf<T>);
    if (filterFn) nodes = nodes.filter((node) => filterFn(node));
    return nodes;
  };
}
