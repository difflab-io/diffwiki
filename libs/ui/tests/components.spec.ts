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

describe('ForceGraph', () => {
  it('invokes onSelectNode for article nodes and ignores tag nodes', async () => {
    // Arrange
    const onSelectNode = vi.fn();
    const nodes = [
      { id: 'notes/intro', label: 'Introduction', kind: 'page' as const },
      { id: 'tag:overview', label: '#overview', kind: 'tag' as const },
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
});
