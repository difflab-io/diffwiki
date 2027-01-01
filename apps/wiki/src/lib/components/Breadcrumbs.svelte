<script lang="ts">
  import { page } from '$app/state';
  import { Breadcrumbs as UiBreadcrumbs, type BreadcrumbItem } from '@diffwiki/ui';
  import { hrefWithMeta, stripMetaSuffix, workspace } from '$lib/page-workspace.svelte';
  import { stripBase, withBase } from '$lib/paths';
  import { resolvePath } from '$lib/resolve-path';
  import type { WikiTree } from '$lib/types';

  interface Crumb {
    label: string;
    wiki?: string;
    path?: string;
  }

  let { tree }: { tree: WikiTree[] } = $props();

  const items = $derived.by<BreadcrumbItem[]>(() => {
    const rawPath = stripBase(page.url.pathname);
    const pathname = workspace.metaOpen ? stripMetaSuffix(rawPath) : rawPath;
    const r = resolvePath(tree, pathname);
    if (!r) return [];
    const crumbs: Crumb[] = !r.wiki
      ? [{ label: r.wikiSlug }]
      : [
          { label: r.wiki.title ?? r.wikiSlug, wiki: r.wikiSlug },
          ...r.chain.map((n) => ({ label: n.title ?? n.name, path: n.path })),
        ];
    const wikiSlug = crumbs[0]?.wiki ?? '';
    const prefix = `/${wikiSlug}/`;
    const out = crumbs.map((c, i) => {
      const isLast = i === crumbs.length - 1;
      const splat = c.wiki
        ? ''
        : c.path
          ? c.path.startsWith(prefix)
            ? c.path.slice(prefix.length)
            : c.path.replace(/^\//, '')
          : undefined;
      const rawHref = !isLast && splat !== undefined ? (splat ? `/${wikiSlug}/${splat}` : `/${wikiSlug}`) : undefined;
      return {
        label: c.label,
        href: rawHref ? withBase(rawHref) : undefined,
      };
    });
    if (!workspace.metaOpen || out.length === 0) return out;
    out[out.length - 1] = { ...out[out.length - 1], href: hrefWithMeta(page.url, false) };
    return [...out, { label: 'meta' }];
  });
</script>

{#if items.length > 0}
  <UiBreadcrumbs {items} />
{/if}
