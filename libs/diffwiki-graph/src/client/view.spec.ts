import { afterEach, describe, expect, it } from 'vitest';
import {
  clearGraphLayoutCache,
  computeGraphRevision,
  DEFAULT_GRAPH_MODE,
  deriveGraphView,
  getCachedGraphLayout,
  localGraph,
  setCachedGraphLayout,
  toGraphMode,
  type LinkGraph,
} from './index';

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

afterEach(() => {
  clearGraphLayoutCache();
});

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
    expect(view.anchors).toEqual([]);
    expect(view.nodes.some((n) => n.id === 'tag:shared')).toBe(true);
    expect(view.edges).toHaveLength(6);
    expect(view.edges.every((e) => e.weight === 1 && e.render)).toBe(true);
    expect(view.settled).toBe(false);
  });

  it('when projecting in proximity mode, then shared tags emit O(E) invisible bipartite anchors with bounded weights', () => {
    // Arrange
    const graph = base;

    // Act
    const view = deriveGraphView(graph, 'proximity');

    // Assert
    expect(view.nodes.map((n) => n.id).sort()).toEqual(['n/a', 'n/b', 'n/c', 'r/spec']);
    expect(view.nodes.every((n) => n.kind === 'article')).toBe(true);
    expect(view.anchors).toEqual([{ id: 'tag:shared' }]);
    const rendered = view.edges.filter((e) => e.render);
    const forceOnly = view.edges.filter((e) => !e.render);
    expect(rendered).toEqual([
      { source: 'n/a', target: 'n/b', kind: 'link', weight: 1, render: true },
      { source: 'n/a', target: 'r/spec', kind: 'link', weight: 1, render: true },
    ]);
    expect(forceOnly).toHaveLength(3);
    expect(
      forceOnly.every(
        (e) => e.kind === 'tag' && !e.render && e.target === 'tag:shared' && e.weight === 1 / Math.sqrt(3),
      ),
    ).toBe(true);
    expect(forceOnly.map((e) => e.source).sort()).toEqual(['n/a', 'n/b', 'n/c']);
  });

  it('when a tag covers 500 articles, then proximity edge count stays linear O(E) instead of O(k^2)', () => {
    // Arrange
    const count = 500;
    const nodes: LinkGraph['nodes'] = [{ id: 'tag:common', kind: 'tag', wiki: '', slug: '', title: '#common' }];
    const edges: LinkGraph['edges'] = [];
    for (let i = 0; i < count; i++) {
      const id = `n/doc-${i}`;
      nodes.push({ id, kind: 'article', wiki: 'n', slug: `doc-${i}`, title: `Doc ${i}` });
      edges.push({ source: id, target: 'tag:common', kind: 'tag' });
    }

    // Act
    const view = deriveGraphView({ nodes, edges }, 'proximity');

    // Assert
    expect(view.nodes).toHaveLength(count);
    expect(view.anchors).toHaveLength(1);
    expect(view.edges).toHaveLength(count);
    expect(view.edges.every((e) => !e.render && e.weight === 1 / Math.sqrt(count))).toBe(true);
  });

  it('when precomputed layouts exist on the graph, then deriveGraphView hydrates coordinates and sets settled=true', () => {
    // Arrange
    const graphWithLayouts: LinkGraph = {
      ...base,
      revision: computeGraphRevision(base),
      layouts: {
        proximity: {
          'n/a': { x: 10, y: 20 },
          'n/b': { x: 30, y: 40 },
          'n/c': { x: 50, y: 60 },
          'r/spec': { x: -10, y: -20 },
        },
        hubs: {
          'n/a': { x: 1, y: 2 },
          'n/b': { x: 3, y: 4 },
          'n/c': { x: 5, y: 6 },
          'r/spec': { x: 7, y: 8 },
          'tag:shared': { x: 9, y: 10 },
          'tag:solo': { x: 11, y: 12 },
        },
      },
    };

    // Act
    const proximityView = deriveGraphView(graphWithLayouts, 'proximity');
    const hubsView = deriveGraphView(graphWithLayouts, 'hubs');

    // Assert
    expect(proximityView.settled).toBe(true);
    expect(proximityView.nodes.find((n) => n.id === 'n/a')).toMatchObject({ x: 10, y: 20 });
    expect(proximityView.anchors).toEqual([{ id: 'tag:shared', x: 30, y: 40 }]);
    expect(hubsView.settled).toBe(true);
    expect(hubsView.nodes.find((n) => n.id === 'tag:shared')).toMatchObject({ x: 9, y: 10 });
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

describe('given computeGraphRevision and the client layout cache', () => {
  it('when nodes and edges are reordered, then computeGraphRevision returns the same revision hash', () => {
    // Arrange
    const reversed: LinkGraph = {
      nodes: [...base.nodes].reverse(),
      edges: [...base.edges].reverse(),
    };

    // Act
    const revA = computeGraphRevision(base);
    const revB = computeGraphRevision(reversed);

    // Assert
    expect(revA).toMatch(/^[0-9a-f]{16}$/);
    expect(revB).toBe(revA);
  });

  it('when cached by revision and mode, then deriveGraphView hydrates from client cache until cleared', () => {
    // Arrange
    const rev = computeGraphRevision(base);
    const points = {
      'n/a': { x: 12, y: -4 },
      'n/b': { x: 24, y: 8 },
      'n/c': { x: -16, y: 18 },
      'r/spec': { x: 40, y: 0 },
    };

    // Act
    setCachedGraphLayout(rev, 'proximity', points);
    const cachedHit = getCachedGraphLayout(rev, 'proximity');
    const hydrated = deriveGraphView(base, 'proximity');
    clearGraphLayoutCache();
    const afterClear = getCachedGraphLayout(rev, 'proximity');

    // Assert
    expect(cachedHit).toEqual(points);
    expect(hydrated.settled).toBe(true);
    expect(hydrated.nodes.find((n) => n.id === 'n/b')).toMatchObject({ x: 24, y: 8 });
    expect(afterClear).toBeUndefined();
  });
});
