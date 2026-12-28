import { INode, IPureNode } from 'markmap-common';

export interface IMarkmapDiagnostics {
  enabled: boolean;
  renderDataCalls: number;
  relayoutCalls: number;
  domMeasureCount: number;
  cacheHits: number;
  cacheMisses: number;
  transitionCount: number;
  zoomEvents: number;
  lastVisibleNodes: number;
}

export interface IMarkmapState {
  id: string;
  data?: INode;
  highlight?: INode;
  rect: {
    x1: number;
    x2: number;
    y1: number;
    y2: number;
  };
}

/**
 * Portable options that can be derived into `IMarkmapOptions`.
 */
export type IMarkmapLayout = 'tree' | 'two-sided' | 'org-chart';

export type IMarkmapSide = 'left' | 'right';

export type IMarkmapColorScheme = 'light' | 'dark' | 'auto';

export type IMarkmapNodeStyle = 'classic' | 'cards' | 'minimal';

export type IMarkmapNodeStyleInput = IMarkmapNodeStyle | 'card';

export interface IMarkmapJSONOptions {
  color: string[];
  colorFreezeLevel: number;
  colorScheme?: IMarkmapColorScheme;
  duration: number;
  extraCss: string[];
  extraJs: string[];
  fitRatio: number;
  foldLevel?: number;
  initialExpandLevel: number;
  layout: IMarkmapLayout;
  maxInitialScale: number;
  maxWidth: number;
  nodeMinHeight: number;
  paddingX: number;
  pan: boolean;
  spacingHorizontal: number;
  spacingVertical: number;
  theme?: IMarkmapNodeStyleInput;
  zoom: boolean;
  lineWidth: number | number[];
}

export type IMarkmapMode = 'display' | 'editable';

export type IMarkmapUpdateMode = 'update' | 'replace';

export interface IMarkmapUpdateOptions {
  /** `replace` reveals a freshly laid-out graph instead of morphing documents. */
  mode?: IMarkmapUpdateMode;
  /** Optional anchor node whose screen position stays pinned during fold/expand. */
  anchorNode?: INode;
  /** When `true` with `mode: 'replace'`, snaps `fit()` synchronously before reveal. */
  fit?: boolean;
}

export interface IMarkmapOptions {
  autoFit: boolean;
  duration: number;
  embedGlobalCSS: boolean;
  fitRatio: number;
  id?: string;
  initialExpandLevel: number;
  layout: IMarkmapLayout;
  maxInitialScale: number;
  pan: boolean;
  scrollForPan: boolean;
  style?: (id: string) => string;
  toggleRecursively: boolean;
  zoom: boolean;
  /** Preset shortcut: 'display' sets all interactive options to false; 'editable' sets them all to true. */
  mode?: IMarkmapMode;
  editable: boolean;
  addable: boolean;
  deletable: boolean;
  collapseOnHover: boolean;
  hoverBorder: boolean;
  clickBorder: boolean;
  onNodeEdit?: (node: INode, newContent: string) => void;
  onNodeAdd?: (parent: INode, child: IPureNode) => void;
  onNodeDelete?: (parent: INode, node: INode) => void;
  inputPlaceholder: string;
  /** Render a node's HTML without changing its editable content. */
  renderNodeContent?: (node: INode) => string;

  // Theme options
  /** Node appearance. Card mode draws rounded SVG surfaces behind node HTML. */
  nodeStyle: IMarkmapNodeStyle;
  nodeFill: (node: INode) => string;
  nodeBorder: (node: INode) => string;
  nodeBorderWidth: (node: INode) => number;
  nodeRadius: (node: INode) => number;
  color: (node: INode) => string;
  lineWidth: (node: INode) => number;
  maxWidth: number;
  nodeMinHeight: number;
  paddingX: number;
  spacingHorizontal: number;
  spacingVertical: number;
}

export interface IPadding {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export type ID3SVGElement = d3.Selection<SVGElement, INode, HTMLElement, INode>;
