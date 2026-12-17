// types -----------------------------------------------------------------------

export interface ForceGraphNode {
  id: string;
  label: string;
  kind?: 'page' | 'tag';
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
  class?: string;
}
