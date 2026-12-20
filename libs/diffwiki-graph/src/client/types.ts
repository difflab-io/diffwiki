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

export interface LinkGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface LocalGraph {
  focus: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}
