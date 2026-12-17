<script lang="ts">
  import { page } from '$app/state';
  import { Breadcrumbs as UiBreadcrumbs, type BreadcrumbItem } from '@diffwiki/ui';
  import { stripBase, withBase } from '$lib/paths';
  import { resolvePath } from '$lib/resolve-path';
  import type { CollectionTree } from '$lib/types';

  interface Crumb {
    label: string;
    coll?: string;
    path?: string;
  }

  let { tree }: { tree: CollectionTree[] } = $props();

  const items = $derived.by<BreadcrumbItem[]>(() => {
    const pathname = stripBase(page.url.pathname);
    const r = resolvePath(tree, pathname);
    if (!r) return [];
    const crumbs: Crumb[] = !r.collection
      ? [{ label: r.collName }]
      : [
          { label: r.collection.title ?? r.collName, coll: r.collName },
          ...r.chain.map((n) => ({ label: n.title ?? n.name, path: n.path })),
        ];
    const collName = crumbs[0]?.coll ?? '';
    const prefix = `/${collName}/`;
    return crumbs.map((c, i) => {
      const isLast = i === crumbs.length - 1;
      const splat = c.coll
        ? ''
        : c.path
          ? c.path.startsWith(prefix)
            ? c.path.slice(prefix.length)
            : c.path.replace(/^\//, '')
          : undefined;
      const rawHref = !isLast && splat !== undefined ? (splat ? `/${collName}/${splat}` : `/${collName}`) : undefined;
      return {
        label: c.label,
        href: rawHref ? withBase(rawHref) : undefined,
      };
    });
  });
</script>

{#if items.length > 0}
  <UiBreadcrumbs {items} />
{/if}
