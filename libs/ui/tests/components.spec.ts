import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Breadcrumbs, CyclingText, ForceGraph, TableOfContents } from '../src/index';
import TestNavTreeHost from './TestNavTreeHost.svelte';

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

afterEach(() => {
  cleanup();
});

describe('TableOfContents', () => {
  it('renders h2/h3 items, skips deeper headings, and marks the active heading', () => {
    // Arrange
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 2000,
    });
    const items = [
      { value: 'intro', label: 'Introduction', depth: 2 },
      { value: 'details', label: 'Details', depth: 3 },
      { value: 'deep', label: 'Too Deep', depth: 4 },
    ];

    // Act
    render(TableOfContents, { props: { items } });

    // Assert
    const introLink = screen.getByRole('link', { name: 'Introduction' });
    expect(introLink.getAttribute('href')).toBe('#intro');
    expect(introLink.getAttribute('aria-current')).toBe('location');
    expect(screen.getByRole('link', { name: 'Details' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Too Deep' })).toBeNull();
  });
});

describe('Breadcrumbs', () => {
  it('links non-last items and marks the last item as current page', () => {
    // Arrange
    const items = [
      { label: 'User Guide', href: '/user-guide' },
      { label: 'Collections', href: '/user-guide/collections' },
      { label: 'Sharing' },
    ];

    // Act
    render(Breadcrumbs, { props: { items } });

    // Assert
    expect(screen.getByRole('link', { name: 'User Guide' }).getAttribute('href')).toBe('/user-guide');
    expect(screen.getByRole('link', { name: 'Collections' }).getAttribute('href')).toBe('/user-guide/collections');
    const current = screen.getByText('Sharing');
    expect(current.getAttribute('aria-current')).toBe('page');
  });
});

describe('NavTree', () => {
  const nestedNodes = [
    {
      id: 'guide',
      label: 'Guide',
      href: '/guide',
      children: [{ id: 'guide-setup', label: 'Setup', href: '/guide/setup' }],
    },
  ];

  it('hides nested folder children before expansion', () => {
    // Arrange
    const nodes = nestedNodes;

    // Act
    render(TestNavTreeHost, { props: { nodes } });

    // Assert
    expect(screen.queryByRole('link', { name: 'Setup' })).toBeNull();
  });

  it('reveals nested folder children when Expand is clicked', async () => {
    // Arrange
    render(TestNavTreeHost, { props: { nodes: nestedNodes } });

    // Act
    await fireEvent.click(screen.getByRole('button', { name: 'Expand' }));

    // Assert
    expect(screen.getByRole('link', { name: 'Setup' }).getAttribute('href')).toBe('/guide/setup');
  });

  it('hides nested folder children again when Collapse is clicked', async () => {
    // Arrange
    render(TestNavTreeHost, { props: { nodes: nestedNodes } });
    await fireEvent.click(screen.getByRole('button', { name: 'Expand' }));

    // Act
    await fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));

    // Assert
    expect(screen.queryByRole('link', { name: 'Setup' })).toBeNull();
  });
});

describe('CyclingText', () => {
  it('renders the initial phrase with accessible label', () => {
    // Arrange
    const phrases = ['local-first', 'git-native'];

    // Act
    render(CyclingText, { props: { phrases } });

    // Assert
    expect(screen.getByText('local-first')).toBeTruthy();
  });
});

describe('given ForceGraph', () => {
  it('when clicking article and tag nodes, then onSelectNode fires for article nodes and ignores tag nodes', async () => {
    // Arrange
    const onSelectNode = vi.fn();
    const nodes = [
      { id: 'notes/intro', label: 'Introduction', kind: 'page' as const, x: 0, y: 0 },
      { id: 'tag:overview', label: '#overview', kind: 'tag' as const, x: 50, y: 0 },
    ];
    const edges = [{ source: 'notes/intro', target: 'tag:overview', kind: 'tag' as const, weight: 1, render: true }];
    const { container } = render(ForceGraph, {
      props: { nodes, edges, focus: 'notes/intro', width: 256, height: 180, onSelectNode },
    });
    const circle = container.querySelector('circle');
    const rect = container.querySelector('rect');

    // Act
    if (rect) await fireEvent.click(rect);
    if (circle) await fireEvent.click(circle);

    // Assert
    expect(circle).toBeTruthy();
    expect(rect).toBeTruthy();
    expect(onSelectNode).toHaveBeenCalledTimes(1);
    expect(onSelectNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'notes/intro' }));
  });

  it('when rendered with precomputed coordinates, then it marks data-graph-settled=true immediately and keeps node positions across resize', async () => {
    // Arrange
    const onLayoutSettled = vi.fn();
    const nodes = [
      { id: 'notes/intro', label: 'Introduction', kind: 'page' as const, x: 10, y: 20 },
      { id: 'notes/setup', label: 'Setup', kind: 'page' as const, x: -30, y: 40 },
    ];
    const edges = [{ source: 'notes/intro', target: 'notes/setup', kind: 'link' as const, weight: 1, render: true }];

    // Act
    const { container, rerender } = render(ForceGraph, {
      props: { nodes, edges, focus: 'notes/intro', width: 600, height: 400, onLayoutSettled },
    });
    const svg = container.querySelector('svg');
    const beforeTransforms = [...container.querySelectorAll('g > g')].map((el) => el.getAttribute('transform'));
    await rerender({ nodes, edges, focus: 'notes/intro', width: 900, height: 500, onLayoutSettled });
    const afterTransforms = [...container.querySelectorAll('g > g')].map((el) => el.getAttribute('transform'));

    // Assert
    expect(svg?.getAttribute('data-graph-settled')).toBe('true');
    expect(beforeTransforms).toEqual(['translate(10 20)', 'translate(-30 40)']);
    expect(afterTransforms).toEqual(beforeTransforms);
    expect(onLayoutSettled).not.toHaveBeenCalled();
  });

  it('when rendered with hidden anchor nodes, then hidden anchors are excluded from SVG shapes', () => {
    // Arrange
    const nodes = [
      { id: 'notes/a', label: 'A', kind: 'page' as const, x: 0, y: 0 },
      { id: 'notes/b', label: 'B', kind: 'page' as const, x: 40, y: 0 },
      { id: 'tag:shared', label: '#shared', kind: 'tag' as const, x: 20, y: 0, hidden: true },
    ];
    const edges = [
      { source: 'notes/a', target: 'tag:shared', kind: 'tag' as const, weight: 0.7, render: false },
      { source: 'notes/b', target: 'tag:shared', kind: 'tag' as const, weight: 0.7, render: false },
    ];

    // Act
    const { container } = render(ForceGraph, {
      props: { nodes, edges, width: 400, height: 300 },
    });

    // Assert
    expect(container.querySelectorAll('circle')).toHaveLength(2);
    expect(container.querySelectorAll('rect')).toHaveLength(0);
    expect(container.querySelectorAll('line')).toHaveLength(0);
  });

  it('when interactive and an article node is hovered or clicked, then it renders no below-node text labels, reorients on click, and tracks selected and hovered positions independently', async () => {
    // Arrange
    const onSelectNode = vi.fn();
    const onHoverNode = vi.fn();
    const onSelectedPositionChange = vi.fn();
    const onHoveredPositionChange = vi.fn();
    const nodes = [
      { id: 'notes/intro', label: 'Introduction', kind: 'page' as const, x: 0, y: 0 },
      { id: 'notes/setup', label: 'Setting Up', kind: 'page' as const, x: 100, y: 50 },
    ];
    const edges = [{ source: 'notes/intro', target: 'notes/setup', kind: 'link' as const, weight: 1, render: true }];
    const { container, rerender } = render(ForceGraph, {
      props: {
        nodes,
        edges,
        focus: 'notes/intro',
        selected: 'notes/intro',
        hovered: null,
        width: 800,
        height: 600,
        interactive: true,
        onSelectNode,
        onHoverNode,
        onSelectedPositionChange,
        onHoveredPositionChange,
      },
    });
    const setupCircle = container.querySelector('circle[aria-label="Setting Up"]');
    expect(setupCircle).toBeTruthy();

    // Act — hover Setting Up while Introduction is selected
    await fireEvent.pointerEnter(setupCircle!);
    await rerender({
      nodes,
      edges,
      focus: 'notes/intro',
      selected: 'notes/intro',
      hovered: 'notes/setup',
      width: 800,
      height: 600,
      interactive: true,
      onSelectNode,
      onHoverNode,
      onSelectedPositionChange,
      onHoveredPositionChange,
    });
    const hoveredPt = onHoveredPositionChange.mock.calls.at(-1)?.[0] as { x: number; y: number } | null;

    // Act — click Setting Up to reorient and pin it
    await fireEvent.click(setupCircle!);
    await rerender({
      nodes,
      edges,
      focus: 'notes/intro',
      selected: 'notes/setup',
      hovered: null,
      width: 800,
      height: 600,
      interactive: true,
      onSelectNode,
      onHoverNode,
      onSelectedPositionChange,
      onHoveredPositionChange,
    });

    // Assert
    expect(container.querySelectorAll('text')).toHaveLength(0);
    expect(hoveredPt).not.toBeNull();
    expect(onHoverNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'notes/setup' }));
    expect(onSelectNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'notes/setup' }));
    expect((setupCircle as SVGElement).style.outline).toContain('none');
    const lastPoint = onSelectedPositionChange.mock.calls.at(-1)?.[0] as { x: number; y: number } | null;
    expect(lastPoint).not.toBeNull();
    expect(Math.abs(lastPoint!.x - 400)).toBeLessThanOrEqual(1);
    expect(Math.abs(lastPoint!.y - 300)).toBeLessThanOrEqual(1);

    // Act — programmatically reorient back to the original node via reorientTarget
    await rerender({
      nodes,
      edges,
      focus: 'notes/intro',
      selected: 'notes/intro',
      hovered: null,
      reorientTarget: { id: 'notes/intro', seq: 1 },
      width: 800,
      height: 600,
      interactive: true,
      onSelectNode,
      onHoverNode,
      onSelectedPositionChange,
      onHoveredPositionChange,
    });

    // Assert — viewport reorients back onto notes/intro at SVG center
    const backPoint = onSelectedPositionChange.mock.calls.at(-1)?.[0] as { x: number; y: number } | null;
    expect(backPoint).not.toBeNull();
    expect(Math.abs(backPoint!.x - 400)).toBeLessThanOrEqual(1);
    expect(Math.abs(backPoint!.y - 300)).toBeLessThanOrEqual(1);
  });
});
