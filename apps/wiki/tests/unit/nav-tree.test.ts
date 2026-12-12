// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/svelte';
import type { TreeNode } from 'diffwiki-core';
import GitBadge from '../../src/lib/components/GitBadge.svelte';
import AudienceBadge from '../../src/lib/components/AudienceBadge.svelte';
import AudienceIcon from '../../src/lib/components/AudienceIcon.svelte';
import DraftMark from '../../src/lib/components/DraftMark.svelte';

afterEach(cleanup);

describe('GitBadge (real component)', () => {
  it('renders the branch name with a branch tooltip', () => {
    // Arrange & Act
    render(GitBadge, { props: { branch: 'main' } });

    // Assert
    expect(screen.getByText('main')).toBeTruthy();
    expect(screen.getByTitle('branch: main')).toBeTruthy();
  });

  it('renders the behind counter (and its tooltip) when behind > 0', () => {
    // Arrange & Act
    render(GitBadge, { props: { branch: 'main', behind: 3 } });

    // Assert
    expect(screen.getByText('main')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByTitle('3 behind remote')).toBeTruthy();
  });

  it('omits the behind counter when behind is 0', () => {
    // Arrange & Act
    render(GitBadge, { props: { branch: 'main', behind: 0 } });

    // Assert
    expect(screen.getByText('main')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByTitle('0 behind remote')).toBeNull();
  });

  it('omits the behind counter when behind is undefined', () => {
    // Arrange & Act
    render(GitBadge, { props: { branch: 'feat/x' } });

    // Assert
    expect(screen.getByText('feat/x')).toBeTruthy();
    expect(document.querySelector('[title$="behind remote"]')).toBeNull();
  });
});

function makeBranchNode(opts: { branch?: string; behind?: number }): TreeNode {
  return {
    name: 'notes',
    title: 'notes',
    path: '/notes',
    children: [],
    meta: { branch: opts.branch, behind: opts.behind },
  };
}

describe('TreeNode.meta contract', () => {
  it('carries branch and behind through TreeNode.meta', () => {
    // Arrange & Act
    const node = makeBranchNode({ branch: 'feat/x', behind: 2 });

    // Assert
    expect(node.meta?.branch).toBe('feat/x');
    expect(node.meta?.behind).toBe(2);
  });

  it('preserves behind: 0 (distinct from undefined)', () => {
    // Arrange & Act
    const node = makeBranchNode({ branch: 'main', behind: 0 });

    // Assert
    expect(node.meta?.behind).toBe(0);
  });

  it('allows a node with no meta (static build, no git info)', () => {
    // Arrange & Act
    const node: TreeNode = { name: 'notes', title: 'notes', path: '/notes', children: [] };

    // Assert
    expect(node.meta?.branch).toBeUndefined();
  });
});

describe('AudienceBadge (page pill — real component)', () => {
  it('renders a Public pill for public audience', () => {
    // Arrange
    const props = { audience: 'public' as const };

    // Act
    render(AudienceBadge, { props });

    // Assert
    expect(screen.getByText('Public')).toBeTruthy();
  });

  it('renders a Public pill when audience is omitted', () => {
    // Arrange
    const props = {};

    // Act
    render(AudienceBadge, { props });

    // Assert
    expect(screen.getByText('Public')).toBeTruthy();
  });

  it('renders a Private pill for private audience', () => {
    // Arrange
    const props = { audience: 'private' as const };

    // Act
    render(AudienceBadge, { props });

    // Assert
    expect(screen.getByText('Private')).toBeTruthy();
  });
});

describe('AudienceIcon (sidebar — real component)', () => {
  it('renders a muted lock for private audience', () => {
    // Arrange
    const props = { audience: 'private' as const };

    // Act
    render(AudienceIcon, { props });

    // Assert
    expect(screen.getByLabelText('Private')).toBeTruthy();
  });

  it('renders nothing for public audience', () => {
    // Arrange
    const props = { audience: 'public' as const };

    // Act
    const { container } = render(AudienceIcon, { props });

    // Assert
    expect(container.querySelector('svg')).toBeNull();
  });

  it('renders nothing when audience is omitted', () => {
    // Arrange
    const props = {};

    // Act
    const { container } = render(AudienceIcon, { props });

    // Assert
    expect(container.querySelector('svg')).toBeNull();
  });
});

describe('DraftMark (real component)', () => {
  it('renders a blue/info "Draft" badge for the label variant', () => {
    // Arrange & Act
    render(DraftMark, { props: {} });

    // Assert
    expect(screen.getByText('Draft')).toBeTruthy();
  });

  it('renders a dot indicator with accessible label for the sidebar dot variant', () => {
    // Arrange & Act
    render(DraftMark, { props: { variant: 'dot' } });

    // Assert
    const dot = screen.getByRole('img', { name: 'Draft' });
    expect(dot).toBeTruthy();
    expect(dot.textContent).toBe('');
  });
});
