<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Check, ChevronDown, X } from 'lucide-svelte';
  import { Badge, Popover, PopoverContent, PopoverTrigger } from '@cloudvoyant/helical-svelte';
  import { buttonVariants } from '@cloudvoyant/helical-ui';
  import type { SearchMode } from 'diffwiki-core';
  import { IS_STATIC, loadSearch, type SearchResponse } from '$lib/data-source';
  import { withBase } from '$lib/paths';
  import type { CollectionInfo } from '$lib/types';
  import { cn } from '$lib/utils';
  import InspectChunk from './InspectChunk.svelte';
  import PageLayout from './PageLayout.svelte';
  import SearchBox from './SearchBox.svelte';

  interface Props {
    initialSearch: SearchResponse;
    collections: CollectionInfo[];
    modes: SearchMode[];
    defaultMode: { engine: string; type: string };
  }

  let { initialSearch, collections, modes, defaultMode }: Props = $props();

  let collMenuOpen = $state(false);
  let modeMenuOpen = $state(false);
  let clientSearch = $state<SearchResponse | null>(null);

  const paramQ = $derived(page.url.searchParams.get('q') ?? '');
  const paramC = $derived(page.url.searchParams.get('c') ?? undefined);
  const paramEngine = $derived(page.url.searchParams.get('engine') ?? undefined);
  const paramType = $derived(page.url.searchParams.get('type') ?? undefined);

  $effect(() => {
    if (!IS_STATIC) return;
    let cancelled = false;
    void loadSearch({ q: paramQ, c: paramC }).then((r) => {
      if (!cancelled) clientSearch = r;
    });
    return () => {
      cancelled = true;
    };
  });

  const search = $derived(IS_STATIC ? (clientSearch ?? initialSearch) : initialSearch);
  const q = $derived(search.q.trim());
  const defaultModeKey = $derived(`${defaultMode.engine}:${defaultMode.type}`);
  const currentModeKey = $derived(paramEngine && paramType ? `${paramEngine}:${paramType}` : defaultModeKey);
  const selectedCollection = $derived(paramC ? collections.find((c) => c.name === paramC) : undefined);
  const collectionLabel = $derived(selectedCollection ? (selectedCollection.title ?? selectedCollection.name) : paramC);
  const currentMode = $derived(modes.find((m) => `${m.plugin}:${m.type}` === currentModeKey));
  const isNonDefaultMode = $derived(currentModeKey !== defaultModeKey);
  const hasPills = $derived(Boolean(paramC || (isNonDefaultMode && currentMode)));

  function updateParams(patch: Record<string, string | undefined>) {
    const next = new URLSearchParams(page.url.searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    void goto(`${withBase('/search')}${qs ? `?${qs}` : ''}`);
  }

  function handleModeChange(value: string) {
    const colonIdx = value.indexOf(':');
    const engine = colonIdx >= 0 ? value.slice(0, colonIdx) : value;
    const type = colonIdx >= 0 ? value.slice(colonIdx + 1) : '';
    modeMenuOpen = false;
    updateParams({ engine: engine || undefined, type: type || undefined });
  }

  function clearCollection() {
    collMenuOpen = false;
    updateParams({ c: undefined });
  }

  function clearMode() {
    updateParams({ engine: undefined, type: undefined });
  }

  function formatDuration(ms: number): string {
    return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
  }
</script>

{#snippet filterPills()}
  {#if paramC}
    <Badge variant="subtle" color="secondary" class="gap-1 pr-1">
      {collectionLabel}
      <button
        type="button"
        aria-label={`Remove collection filter ${collectionLabel}`}
        onclick={clearCollection}
        class="flex size-3.5 items-center justify-center rounded-full hover:bg-foreground/10"
      >
        <X class="size-3" aria-hidden="true" />
      </button>
    </Badge>
  {/if}
  {#if isNonDefaultMode && currentMode}
    <Badge variant="subtle" color="secondary" class="gap-1 pr-1">
      {currentMode.label}
      <button
        type="button"
        aria-label={`Remove search mode ${currentMode.label}`}
        onclick={clearMode}
        class="flex size-3.5 items-center justify-center rounded-full hover:bg-foreground/10"
      >
        <X class="size-3" aria-hidden="true" />
      </button>
    </Badge>
  {/if}
{/snippet}

<PageLayout>
  <div class="flex w-full max-w-3xl flex-col gap-6">
    <div class="flex flex-wrap items-center gap-2">
      <div class="min-w-48 flex-1">
        <SearchBox autoFocus placeholder="Search" leading={hasPills ? filterPills : undefined} />
      </div>

      <Popover
        open={collMenuOpen}
        onOpenChange={(d) => (collMenuOpen = d.open)}
        positioning={{ placement: 'bottom-end' }}
      >
        <PopoverTrigger>
          {#snippet asChild(triggerProps)}
            <button
              {...triggerProps()}
              type="button"
              class={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0')}
              aria-label="Filter by collection"
            >
              {collectionLabel ?? 'All collections'}
              <ChevronDown class="size-4 opacity-60" aria-hidden="true" />
            </button>
          {/snippet}
        </PopoverTrigger>
        <PopoverContent class="w-48 p-1" role="menu">
          <button
            type="button"
            role="menuitem"
            onclick={clearCollection}
            class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
          >
            <Check class={cn('size-4', paramC ? 'opacity-0' : 'opacity-100')} aria-hidden="true" />
            All collections
          </button>
          {#each collections as c (c.name)}
            <button
              type="button"
              role="menuitem"
              onclick={() => {
                collMenuOpen = false;
                updateParams({ c: c.name });
              }}
              class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            >
              <Check class={cn('size-4', paramC === c.name ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
              {c.title ?? c.name}
            </button>
          {/each}
        </PopoverContent>
      </Popover>

      {#if modes.length > 0}
        <Popover
          open={modeMenuOpen}
          onOpenChange={(d) => (modeMenuOpen = d.open)}
          positioning={{ placement: 'bottom-end' }}
        >
          <PopoverTrigger>
            {#snippet asChild(triggerProps)}
              <button
                {...triggerProps()}
                type="button"
                class={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0')}
                aria-label="Search mode"
              >
                {currentMode?.label ?? currentModeKey}
                <ChevronDown class="size-4 opacity-60" aria-hidden="true" />
              </button>
            {/snippet}
          </PopoverTrigger>
          <PopoverContent class="w-48 p-1" role="menu">
            {#each modes as m (`${m.plugin}:${m.type}`)}
              {@const key = `${m.plugin}:${m.type}`}
              <button
                type="button"
                role="menuitem"
                onclick={() => handleModeChange(key)}
                class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
              >
                <Check class={cn('size-4', currentModeKey === key ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                {m.label}
              </button>
            {/each}
          </PopoverContent>
        </Popover>
      {/if}
    </div>

    {#if q !== '' && search.engineError}
      <p class="text-xs text-muted-foreground" role="status" data-testid="search-engine-error">
        Search engine failed ({search.engineError}) — showing native results.
      </p>
    {/if}

    {#if q === ''}
      <p class="text-sm text-muted-foreground">Search from the bar above to find articles.</p>
    {:else}
      <div class="flex flex-col gap-3">
        <p class="text-xs text-muted-foreground" data-testid="search-meta">
          {search.results.length} result{search.results.length === 1 ? '' : 's'} for &ldquo;{q}&rdquo; · {formatDuration(
            search.tookMs,
          )}
        </p>
        {#if search.results.length === 0}
          <p class="text-sm text-muted-foreground">No results for &ldquo;{q}&rdquo;.</p>
        {:else}
          <ul data-testid="search-results" class="flex flex-col divide-y divide-border">
            {#each search.results as r (`${r.coll}/${r.slug}`)}
              <li class="relative py-3" data-collection={r.coll}>
                <a
                  href={withBase(r.slug ? `/${r.coll}/${r.slug}` : `/${r.coll}`)}
                  class="group block pr-8 focus:outline-none"
                >
                  <span class="flex items-baseline gap-2">
                    <span class="text-base font-medium text-foreground group-hover:underline">{r.title}</span>
                    {#if typeof r.score === 'number'}
                      <span
                        class="shrink-0 font-mono text-xs text-muted-foreground/70 tabular-nums"
                        title="Relevance score (scale is mode-dependent)"
                      >
                        {r.score.toFixed(2)}
                      </span>
                    {/if}
                  </span>
                  <span class="mt-0.5 block text-xs text-muted-foreground">{r.coll}/{r.slug}</span>
                  {#if r.snippet}
                    <span class="mt-1 block line-clamp-2 text-sm text-muted-foreground">{r.snippet}</span>
                  {/if}
                </a>
                {#if r.rawChunk}
                  <div class="absolute top-3 right-0">
                    <InspectChunk result={r} engineLabel={currentMode?.label ?? search.engine ?? 'search'} />
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
  </div>
</PageLayout>
