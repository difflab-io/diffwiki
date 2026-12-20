import type { TreeNode, WikiTree } from './types';

// types -----------------------------------------------------------------------

export interface ResolvedPath {
  /** The wiki whose slug prefixes the pathname, or null if it isn't registered. */
  wiki: WikiTree['wiki'] | null;
  /** The raw first path segment (wiki slug), even when unregistered. */
  wikiSlug: string;
  /** Ancestor->leaf chain of nodes matching the pathname; empty when nothing matched. */
  chain: TreeNode[];
}

// api -------------------------------------------------------------------------

export function resolvePath(tree: WikiTree[], pathname: string): ResolvedPath | null {
  if (!pathname || pathname === '/') return null;
  const wikiSlug = decodeURIComponent(pathname.split('/').filter(Boolean)[0] ?? '');
  const wt = tree.find((t) => t.wiki.slug === wikiSlug) ?? null;
  const chain: TreeNode[] = [];
  if (wt) {
    const walk = (nodes: TreeNode[]): boolean => {
      for (const node of nodes) {
        chain.push(node);
        if (node.path === pathname) return true;
        if (node.children && walk(node.children)) return true;
        chain.pop();
      }
      return false;
    };
    walk(wt.nodes);
  }
  return { wiki: wt ? wt.wiki : null, wikiSlug, chain };
}
