import type { Snippet } from 'svelte';

// types -----------------------------------------------------------------------

export interface NavTreeNode {
  id: string;
  label: string;
  href?: string;
  badge?: Snippet;
  trailing?: Snippet;
  children?: readonly NavTreeNode[];
}

export interface NavTreeLinkProps {
  node: NavTreeNode;
  href: string;
  class: string;
  style?: string;
  onclick?: () => void;
  content: Snippet;
}

export interface NavTreeProps {
  nodes: readonly NavTreeNode[];
  link?: Snippet<[NavTreeLinkProps]>;
  badge?: Snippet<[NavTreeNode]>;
  trailing?: Snippet<[NavTreeNode]>;
  expandedIds?: ReadonlySet<string>;
  onToggleExpand?: (id: string, open: boolean) => void;
  class?: string;
}
