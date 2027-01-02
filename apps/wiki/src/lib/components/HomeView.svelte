<script lang="ts">
  import { Lock } from 'lucide-svelte';
  import { CyclingText, DiffwikiMark } from '@diffwiki/ui';
  import { IS_STATIC } from '$lib/data-source';
  import { withBase } from '$lib/paths';
  import type { SiteConfig, WikiInfo } from '$lib/types';
  import HomeCards from './HomeCards.svelte';
  import OpenWikiDialog from './OpenWikiDialog.svelte';
  import RenameWikiDialog from './RenameWikiDialog.svelte';
  import SearchBox from './SearchBox.svelte';

  const TAGLINE_PHRASES = ['local-first', 'git-native', 'agent-friendly', 'self-improving'];

  let { wikis, site, migrationRequired }: { wikis: WikiInfo[]; site: SiteConfig; migrationRequired?: string } =
    $props();

  const customTagline = $derived(site.home?.tagline);
  const cards = $derived(site.home?.cards ?? []);
  const canAddWiki = $derived(!IS_STATIC && !migrationRequired);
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

    {#if migrationRequired}
      <div
        role="alert"
        data-testid="legacy-migration-banner"
        class="w-full max-w-lg rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-foreground"
      >
        <p class="font-medium">Legacy diffwiki layout detected</p>
        <p class="mt-1 text-xs text-muted-foreground">
          {migrationRequired}
        </p>
        <p class="mt-2 text-xs text-muted-foreground">
          Run <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">diffwiki migrate</code> to safely copy your collections
          into first-class wikis with SHA-256 verification.
        </p>
      </div>
    {/if}

    <div class="w-full max-w-md">
      <SearchBox class="w-full" placeholder="Search" autoFocus />
    </div>

    {#if cards.length > 0}
      <HomeCards {cards} />
    {:else if wikis.length > 0 || canAddWiki}
      <div class="flex flex-wrap items-center justify-center gap-2" data-testid="wiki-pills">
        {#each wikis as w (w.slug)}
          <div
            class="inline-flex items-center rounded-full border border-border bg-background shadow-sm transition-colors hover:bg-muted"
          >
            <a
              href={withBase(`/${w.slug}`)}
              data-wiki={w.slug}
              data-writable={String(w.writable)}
              class="inline-flex items-center gap-1.5 rounded-full py-1.5 pl-4 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring {canAddWiki
                ? 'pr-1.5'
                : 'pr-4'}"
            >
              <span>{w.title ?? w.slug}</span>
              {#if !w.writable}
                <span
                  class="inline-flex items-center gap-0.5 text-xs font-normal text-muted-foreground"
                  title="Read-only wiki (no remote push permission)"
                  data-testid="readonly-indicator"
                >
                  <Lock class="size-3" aria-hidden="true" />
                  <span class="sr-only">Read-only</span>
                </span>
              {/if}
            </a>
            {#if canAddWiki}
              <span class="pr-1.5">
                <RenameWikiDialog wiki={w} variant="pill" />
              </span>
            {/if}
          </div>
        {/each}
        {#if canAddWiki}
          <OpenWikiDialog />
        {/if}
      </div>
    {:else if !migrationRequired}
      <p class="text-sm text-muted-foreground">
        No wikis yet. Run <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">diffwiki add &lt;url&gt;</code
        >.
      </p>
    {/if}
  </div>
</div>
