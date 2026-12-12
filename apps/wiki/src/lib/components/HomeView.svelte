<script lang="ts">
  import { CyclingText, DiffwikiMark } from '@diffwiki/ui';
  import { withBase } from '$lib/paths';
  import type { CollectionInfo, SiteConfig } from '$lib/types';
  import HomeCards from './HomeCards.svelte';
  import SearchBox from './SearchBox.svelte';

  const TAGLINE_PHRASES = ['local-first', 'git-native', 'agent-friendly', 'self-improving'];

  let { collections, site }: { collections: CollectionInfo[]; site: SiteConfig } = $props();

  const customTagline = $derived(site.home?.tagline);
  const cards = $derived(site.home?.cards ?? []);
  const mixedTypes = $derived(collections.some((c) => c.type !== 'repo'));
</script>

<div class="flex flex-1 flex-col items-center justify-center gap-8 px-4 py-8">
  <div class="flex w-full flex-col items-center gap-8">
    <div class="flex flex-col items-center gap-3 select-none">
      <DiffwikiMark class="size-16 text-foreground" />
      <span class="text-5xl font-bold tracking-tight text-foreground">diffwiki</span>
      <span class="text-sm text-muted-foreground">
        {#if customTagline}
          {customTagline}
        {:else}
          your <CyclingText phrases={TAGLINE_PHRASES} class="font-medium text-foreground" /> knowledge base
        {/if}
      </span>
    </div>

    <div class="w-full max-w-md">
      <SearchBox class="w-full" placeholder="Search" autoFocus />
    </div>

    {#if cards.length > 0}
      <HomeCards {cards} />
    {:else if collections.length > 0}
      <div class="flex flex-wrap items-center justify-center gap-2">
        {#each collections as c (c.name)}
          <a
            href={withBase(`/${c.name}`)}
            class="inline-flex items-center rounded-full border border-border bg-background px-4 py-1.5 text-sm font-medium text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {c.title ?? c.name}
            {#if mixedTypes && c.type === 'repo'}
              <span class="ml-1.5 text-xs text-muted-foreground">(repo)</span>
            {/if}
          </a>
        {/each}
      </div>
    {:else}
      <p class="text-sm text-muted-foreground">
        No collections yet. Run <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">diffwiki create</code> to start.
      </p>
    {/if}
  </div>
</div>
