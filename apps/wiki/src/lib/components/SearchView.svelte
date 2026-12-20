<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Check, ChevronDown, Folder, X } from 'lucide-svelte';
  import { Badge, Popover, PopoverContent, PopoverTrigger } from '@cloudvoyant/helical-svelte';
  import { buttonVariants } from '@cloudvoyant/helical-ui';
  import type { SearchMode } from 'diffwiki-search';
  import { IS_STATIC, loadSearch, type SearchResponse } from '$lib/data-source';
  import { withBase } from '$lib/paths';
  import type { WikiInfo } from '$lib/types';
  import { cn } from '$lib/utils';
  import InspectChunk from './InspectChunk.svelte';
  import PageLayout from './PageLayout.svelte';
  import SearchBox from './SearchBox.svelte';

  interface Props {
    initialSearch: SearchResponse;
    wikis: WikiInfo[];
    modes: SearchMode[];
    defaultMode: { engine: string; type: string };
  }

  let { initialSearch, wikis, modes, defaultMode }: Props = $props();

  let wikiMenuOpen = $state(false);
  let modeMenuOpen = $state(false);
  let clientSearch = $state<SearchResponse | null>(null);
  let prefixInput = $state('');

  const paramQ = $derived(page.url.searchParams.get('q') ?? '');
  const paramW = $derived(page.url.searchParams.get('w') ?? undefined);
  const paramPrefix = $derived(page.url.searchParams.get('prefix') ?? undefined);
  const paramEngine = $derived(page.url.searchParams.get('engine') ?? undefined);
  const paramType = $derived(page.url.searchParams.get('type') ?? undefined);

  $effect(() => {
    prefixInput = paramPrefix ?? '';
  });

  $effect(() => {
    if (!IS_STATIC) return;
    let cancelled = false;
    void loadSearch({ q: paramQ, w: paramW, prefix: paramPrefix }).then((r) => {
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
  const selectedWiki = $derived(paramW ? wikis.find((w) => w.slug === paramW) : undefined);
  const wikiLabel = $derived(selectedWiki ? (selectedWiki.title ?? selectedWiki.slug) : paramW);
  const currentMode = $derived(modes.find((m) => `${m.engine}:${m.type}` === currentModeKey));
  const isNonDefaultMode = $derived(currentModeKey !== defaultModeKey);
  const hasPills = $derived(Boolean(paramW || paramPrefix || (isNonDefaultMode && currentMode)));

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

  function clearWiki() {
    wikiMenuOpen = false;
    updateParams({ w: undefined });
  }

  function clearPrefix() {
    prefixInput = '';
    updateParams({ prefix: undefined });
  }

  function handlePrefixSubmit(e: SubmitEvent) {
    e.preventDefault();
    const cleaned = prefixInput.trim().replace(/^\/+|\/+$/g, '');
    updateParams({ prefix: cleaned || undefined });
  }

  function clearMode() {
    updateParams({ engine: undefined, type: undefined });
  }

  function formatDuration(ms: number): string {
    return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
  }
</script>

{#snippet filterPills()}
  {#if paramW}
    <Badge variant="subtle" color="secondary" class="gap-1 pr-1" data-testid="wiki-filter-pill">
      {wikiLabel}
      <button
        type="button"
        aria-label={`Remove wiki filter ${wikiLabel}`}
        onclick={clearWiki}
        class="flex size-3.5 items-center justify-center rounded-full hover:bg-foreground/10"
      >
        <X class="size-3" aria-hidden="true" />
      </button>
    </Badge>
  {/if}
  {#if paramPrefix}
    <Badge variant="subtle" color="secondary" class="gap-1 pr-1" data-testid="prefix-filter-pill">
      {paramPrefix}/
      <button
        type="button"
        aria-label={`Remove folder prefix filter ${paramPrefix}`}
        onclick={clearPrefix}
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
        open={wikiMenuOpen}
        onOpenChange={(d) => (wikiMenuOpen = d.open)}
        positioning={{ placement: 'bottom-end' }}
      >
        <PopoverTrigger>
          {#snippet asChild(triggerProps)}
            <button
              {...triggerProps()}
              type="button"
              class={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0')}
              aria-label="Filter by wiki"
            >
              {wikiLabel ?? 'All wikis'}
              <ChevronDown class="size-4 opacity-60" aria-hidden="true" />
            </button>
          {/snippet}
        </PopoverTrigger>
        <PopoverContent class="w-48 p-1" role="menu">
          <button
            type="button"
            role="menuitem"
            onclick={clearWiki}
            class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
          >
            <Check class={cn('size-4', paramW ? 'opacity-0' : 'opacity-100')} aria-hidden="true" />
            All wikis
          </button>
          {#each wikis as w (w.slug)}
            <button
              type="button"
              role="menuitem"
              onclick={() => {
                wikiMenuOpen = false;
                updateParams({ w: w.slug });
              }}
              class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            >
              <Check class={cn('size-4', paramW === w.slug ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
              {w.title ?? w.slug}
            </button>
          {/each}
        </PopoverContent>
      </Popover>

      <form onsubmit={handlePrefixSubmit} class="relative flex items-center">
        <Folder class="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
        <input
          type="text"
          name="prefix"
          bind:value={prefixInput}
          placeholder="Folder prefix…"
          aria-label="Filter by folder prefix"
          class="h-8 w-36 rounded-md border border-border bg-background pr-2 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </form>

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
            {#each modes as m (`${m.engine}:${m.type}`)}
              {@const key = `${m.engine}:${m.type}`}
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
            {#each search.results as r (`${r.wiki}/${r.slug}`)}
              <li class="relative py-3" data-wiki={r.wiki} data-slug={r.slug}>
                <a
                  href={withBase(r.slug ? `/${r.wiki}/${r.slug}` : `/${r.wiki}`)}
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
                  <span class="mt-0.5 block text-xs text-muted-foreground">{r.wiki}/{r.slug}</span>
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
