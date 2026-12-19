<script lang="ts">
  import { goto } from '$app/navigation';
  import { Lock, GitBranch } from 'lucide-svelte';
  import { CyclingText, DiffwikiMark } from '@diffwiki/ui';
  import { buttonVariants } from '@cloudvoyant/helical-ui';
  import { IS_STATIC, openWikiUrl } from '$lib/data-source';
  import { withBase } from '$lib/paths';
  import type { SiteConfig, WikiInfo } from '$lib/types';
  import { cn } from '$lib/utils';
  import HomeCards from './HomeCards.svelte';
  import SearchBox from './SearchBox.svelte';

  const TAGLINE_PHRASES = ['local-first', 'git-native', 'agent-friendly', 'self-improving'];

  let { wikis, site, migrationRequired }: { wikis: WikiInfo[]; site: SiteConfig; migrationRequired?: string } =
    $props();

  let gitUrl = $state('');
  let opening = $state(false);
  let openError = $state<string | null>(null);

  const customTagline = $derived(site.home?.tagline);
  const cards = $derived(site.home?.cards ?? []);

  async function handleOpenUrl(event: SubmitEvent) {
    event.preventDefault();
    const trimmed = gitUrl.trim();
    if (!trimmed || opening) return;
    opening = true;
    openError = null;
    try {
      const { wiki } = await openWikiUrl(trimmed);
      gitUrl = '';
      await goto(withBase(`/${encodeURIComponent(wiki.slug)}`), { invalidateAll: true });
    } catch (err) {
      openError = err instanceof Error ? err.message : String(err);
    } finally {
      opening = false;
    }
  }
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
    {:else if wikis.length > 0}
      <div class="flex flex-wrap items-center justify-center gap-2" data-testid="wiki-pills">
        {#each wikis as w (w.slug)}
          <a
            href={withBase(`/${w.slug}`)}
            data-wiki={w.slug}
            data-writable={String(w.writable)}
            class="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-4 py-1.5 text-sm font-medium text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
        {/each}
      </div>
    {:else if !migrationRequired}
      <p class="text-sm text-muted-foreground">
        No wikis yet. Run <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">diffwiki add &lt;url&gt;</code>
        or paste a Git repository URL below.
      </p>
    {/if}

    {#if !IS_STATIC && !migrationRequired}
      <form onsubmit={handleOpenUrl} data-testid="open-git-url-form" class="flex w-full max-w-md flex-col gap-2">
        <div class="flex items-center gap-2">
          <div class="relative flex-1">
            <GitBranch
              class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="text"
              name="git-url"
              bind:value={gitUrl}
              disabled={opening}
              placeholder="Open Git URL (e.g. github.com/owner/repo)"
              aria-label="Open Git repository URL"
              class="h-9 w-full rounded-md border border-border bg-background pr-3 pl-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            />
          </div>
          <button
            type="submit"
            disabled={opening || !gitUrl.trim()}
            class={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-9 shrink-0')}
          >
            {opening ? 'Opening…' : 'Open wiki'}
          </button>
        </div>
        {#if openError}
          <p role="alert" data-testid="open-git-url-error" class="text-xs text-destructive">
            {openError}
          </p>
        {/if}
      </form>
    {/if}
  </div>
</div>
