import { describe, expect, it } from 'vitest';
import { DEFAULT_GRAPH_MODE, deriveGraphView, localGraph, toGraphMode, type LinkGraph } from './index';

const base: LinkGraph = {
  nodes: [
    { id: 'n/a', kind: 'article', wiki: 'n', slug: 'a', title: 'A' },
    { id: 'n/b', kind: 'article', wiki: 'n', slug: 'b', title: 'B' },
    { id: 'n/c', kind: 'article', wiki: 'n', slug: 'c', title: 'C' },
    { id: 'r/spec', kind: 'article', wiki: 'r', slug: 'spec', title: 'Spec' },
    { id: 'tag:shared', kind: 'tag', wiki: '', slug: '', title: '#shared' },
    { id: 'tag:solo', kind: 'tag', wiki: '', slug: '', title: '#solo' },
  ],
  edges: [
    { source: 'n/a', target: 'n/b', kind: 'link' },
    { source: 'n/a', target: 'r/spec', kind: 'link' },
    { source: 'n/a', target: 'tag:shared', kind: 'tag' },
    { source: 'n/b', target: 'tag:shared', kind: 'tag' },
    { source: 'n/c', target: 'tag:shared', kind: 'tag' },
    { source: 'n/a', target: 'tag:solo', kind: 'tag' },
  ],
};

function canonicalPair(e: { source: string; target: string }): string {
  return e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
}

describe('given toGraphMode', () => {
  it('when passed hubs or unknown legacy values, then it normalizes safely to GraphMode', () => {
    // Arrange
    const inputs: unknown[] = ['hubs', 'proximity', 'tag-links', null, undefined, 42];

    // Act
    const results = inputs.map((v) => toGraphMode(v));

    // Assert
    expect(DEFAULT_GRAPH_MODE).toBe('proximity');
    expect(results).toEqual(['hubs', 'proximity', 'proximity', 'proximity', 'proximity', 'proximity']);
  });
});

describe('given a link graph with articles, hyperlinks, and shared tags', () => {
  it('when projecting in hubs mode, then tag hub nodes and all edges render at weight 1', () => {
    // Arrange
    const graph = base;

    // Act
    const view = deriveGraphView(graph, 'hubs');

    // Assert
    expect(view.nodes).toHaveLength(6);
    expect(view.nodes.some((n) => n.id === 'tag:shared')).toBe(true);
    expect(view.edges).toHaveLength(6);
    expect(view.edges.every((e) => e.weight === 1 && e.render)).toBe(true);
  });

  it('when projecting in proximity mode, then only hyperlinks render and shared tags become invisible force edges', () => {
    // Arrange
    const graph = base;

    // Act
    const view = deriveGraphView(graph, 'proximity');

    // Assert
    expect(view.nodes.map((n) => n.id).sort()).toEqual(['n/a', 'n/b', 'n/c', 'r/spec']);
    expect(view.nodes.every((n) => n.kind === 'article')).toBe(true);
    const rendered = view.edges.filter((e) => e.render);
    const forceOnly = view.edges.filter((e) => !e.render);
    expect(rendered).toEqual([
      { source: 'n/a', target: 'n/b', kind: 'link', weight: 1, render: true },
      { source: 'n/a', target: 'r/spec', kind: 'link', weight: 1, render: true },
    ]);
    expect(forceOnly).toHaveLength(3);
    expect(forceOnly.every((e) => e.kind === 'tag' && !e.render && e.weight === 1)).toBe(true);
    expect(forceOnly.map((e) => canonicalPair(e)).sort()).toEqual(['n/a|n/b', 'n/a|n/c', 'n/b|n/c']);
  });

  it('when slicing localGraph with an unknown focus, then it returns an empty focused graph', () => {
    // Arrange
    const focus = 'n/missing';

    // Act
    const local = localGraph(base, focus);

    // Assert
    expect(local).toEqual({ focus, nodes: [], edges: [] });
  });

  it('when slicing localGraph with an include filter, then neighbours outside the included wikis are pruned', () => {
    // Arrange
    const include = new Set(['n']);

    // Act
    const local = localGraph(base, 'n/a', include);

    // Assert
    const ids = local.nodes.map((n) => n.id).sort();
    expect(ids).toEqual(['n/a', 'n/b', 'n/c', 'tag:shared', 'tag:solo']);
    expect(local.edges.every((e) => !e.source.startsWith('r/') && !e.target.startsWith('r/'))).toBe(true);
  });

  it('when slicing localGraph with a siblingCap, then 2-hop co-tagged siblings are capped', () => {
    // Arrange
    const cap = 0;

    // Act
    const local = localGraph(base, 'n/b', undefined, cap);

    // Assert
    const ids = local.nodes.map((n) => n.id).sort();
    expect(ids).toEqual(['n/a', 'n/b', 'tag:shared']);
    expect(ids).not.toContain('n/c');
  });
});
