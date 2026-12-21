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

export interface ForceGraphReorientTarget {
  id: string;
  seq: number;
}

export interface ForceGraphProps {
  nodes: readonly ForceGraphNode[];
  edges: readonly ForceGraphEdge[];
  focus?: string;
  /** Currently pinned/selected node ID (highlighted with a circular ring). */
  selected?: string | null;
  /** Currently hovered node ID whose live screen position is tracked via `onHoveredPositionChange`. */
  hovered?: string | null;
  /** Programmatically reorient the viewport center onto a node ID whenever `seq` increments. */
  reorientTarget?: ForceGraphReorientTarget | null;
  width: number;
  height: number;
  labels?: boolean;
  interactive?: boolean;
  recenterSignal?: number;
  onSelectNode?: (node: ForceGraphNode) => void;
  onHoverNode?: (node: ForceGraphNode | null) => void;
  onBackgroundClick?: () => void;
  onSelectedPositionChange?: (point: ForceGraphPoint | null) => void;
  onHoveredPositionChange?: (point: ForceGraphPoint | null) => void;
  onLayoutSettled?: (positions: Record<string, ForceGraphPoint>) => void;
  class?: string;
}
