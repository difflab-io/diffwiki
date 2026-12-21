// types -----------------------------------------------------------------------

export interface GraphNode {
  id: string;
  kind: 'article' | 'tag';
  wiki: string;
  slug: string;
  title: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: 'link' | 'tag';
}

export interface GraphPoint {
  x: number;
  y: number;
}

export interface GraphLayouts {
  proximity: Record<string, GraphPoint>;
  hubs: Record<string, GraphPoint>;
}

export interface LinkGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  revision?: string;
  layouts?: GraphLayouts;
}

export interface LocalGraph {
  focus: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  revision?: string;
  layouts?: GraphLayouts;
}
