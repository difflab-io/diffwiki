// types -----------------------------------------------------------------------

export interface ForceGraphPoint {
  x: number;
  y: number;
}

export interface ForceGraphNode {
  id: string;
  label: string;
  kind?: 'page' | 'tag';
  x?: number;
  y?: number;
  /** Participate in force simulation without rendering an SVG shape or affecting fit bounds. */
  hidden?: boolean;
}

export interface ForceGraphEdge {
  source: string;
  target: string;
  kind: 'link' | 'tag';
  weight: number;
  render: boolean;
}

export interface ForceGraphProps {
  nodes: readonly ForceGraphNode[];
  edges: readonly ForceGraphEdge[];
  focus?: string;
  width: number;
  height: number;
  labels?: boolean;
  interactive?: boolean;
  recenterSignal?: number;
  onSelectNode?: (node: ForceGraphNode) => void;
  onLayoutSettled?: (positions: Record<string, ForceGraphPoint>) => void;
  class?: string;
}
