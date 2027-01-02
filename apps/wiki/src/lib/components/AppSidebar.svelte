<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import {
    Scroll,
    Sidebar,
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarHeader,
  } from '@cloudvoyant/helical-svelte';
  import { DiffwikiMark } from '@diffwiki/ui';
  import { IS_STATIC } from '$lib/data-source';
  import { stripBase, withBase } from '$lib/paths';
  import type { SiteConfig, WikiTree } from '$lib/types';
  import NavTree from './NavTree.svelte';
  import RenameWikiDialog from './RenameWikiDialog.svelte';
  import SettingsDialog from './SettingsDialog.svelte';
  import SidebarSearchButton from './SidebarSearchButton.svelte';

  let { tree, site }: { tree: WikiTree[]; site?: SiteConfig } = $props();

  $effect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (stripBase(window.location.pathname).startsWith('/search')) {
          document.querySelector<HTMLInputElement>('input[type="search"][name="q"]')?.focus();
          return;
        }
        void goto(withBase('/search'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const pathname = $derived(stripBase(page.url.pathname));

  /** Resolve the single active wiki to display in the sidebar (route wiki -> search filter -> first/default). */
  const activeWiki = $derived.by<WikiTree | undefined>(() => {
    if (tree.length === 0) return undefined;
    const firstSeg = pathname.replace(/^\/+/, '').split('/')[0];
    if (firstSeg && firstSeg !== 'search' && firstSeg !== 'open') {
      const matched = tree.find((wt) => wt.wiki.slug === decodeURIComponent(firstSeg));
      if (matched) return matched;
    }
    if (firstSeg === 'search') {
      const scopeParam = page.url.searchParams.get('w');
      if (scopeParam && !scopeParam.includes(',')) {
        const matched = tree.find((wt) => wt.wiki.slug === scopeParam);
        if (matched) return matched;
      }
    }
    return tree[0];
  });
</script>

<Sidebar class="z-40">
  <SidebarHeader class="gap-3 border-b px-2 py-3">
    <a
      href={withBase('/')}
      class="flex shrink-0 items-center gap-1.5 px-1 font-semibold text-foreground transition-colors hover:text-foreground/80"
      aria-label="diffwiki home"
    >
      <DiffwikiMark class="size-6 shrink-0" />
      <span class="text-lg font-bold tracking-tight">diffwiki</span>
    </a>
    <SidebarSearchButton />
  </SidebarHeader>

  <SidebarContent>
    <Scroll class="h-full">
      <SidebarGroup class="p-0">
        {#if activeWiki && activeWiki.nodes.length > 0}
          <NavTree nodes={activeWiki.nodes} />
        {:else if activeWiki}
          <div class="px-4 py-6 text-xs text-muted-foreground">No articles in this wiki.</div>
        {:else}
          <div class="px-4 py-6 text-xs text-muted-foreground">No wikis found.</div>
        {/if}
      </SidebarGroup>
    </Scroll>
  </SidebarContent>

  <SidebarFooter class="flex-row items-center gap-1 border-t px-2 py-2">
    <SettingsDialog />
    <a
      href={site?.repo ?? 'https://github.com/difflab-io/diffwiki'}
      target="_blank"
      rel="noreferrer noopener"
      aria-label="Project repository"
      class="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="h-[18px] w-[18px]">
        <path
          d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12z"
        />
      </svg>
    </a>
    {#if activeWiki}
      <div class="ml-auto flex min-w-0 items-center gap-0.5">
        <a
          href={withBase(`/${activeWiki.wiki.slug}`)}
          aria-current={pathname === `/${activeWiki.wiki.slug}` ? 'page' : undefined}
          data-testid="sidebar-active-wiki"
          data-wiki={activeWiki.wiki.slug}
          class="truncate px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {activeWiki.wiki.title ?? activeWiki.wiki.slug}
        </a>
        {#if !IS_STATIC}
          <RenameWikiDialog wiki={activeWiki.wiki} variant="sidebar" />
        {/if}
      </div>
    {/if}
  </SidebarFooter>
</Sidebar>
