<script lang="ts">
  import { History, X } from 'lucide-svelte';
  import { Badge, Button } from '@cloudvoyant/helical-svelte';
  import { workspace } from '$lib/page-workspace.svelte';
  import { cn } from '$lib/utils';

  const selectedSha = $derived(workspace.activeRev ?? workspace.revisions[0]?.sha ?? null);

  function formatDate(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? iso
      : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
</script>

<aside
  aria-label="Version history"
  data-testid="right-sidebar"
  class="fixed top-[var(--nav-h)] right-0 z-20 flex h-[calc(100svh-var(--nav-h))] w-[21rem] max-w-[90vw] flex-col border-l border-border bg-background shadow-sm"
>
  <div class="flex h-10 shrink-0 items-center justify-between border-b border-border px-2.5">
    <div class="flex items-center gap-1" role="toolbar" aria-label="Sidebar widgets">
      <Button
        variant="text"
        color="secondary"
        size="icon"
        aria-label="Version history"
        title="Version history"
        aria-pressed={workspace.activeWidget === 'history'}
        onclick={() => workspace.toggleWidget('history')}
        data-testid="right-widget-history"
        class={cn(
          'size-7 shrink-0 text-muted-foreground hover:text-foreground',
          workspace.activeWidget === 'history' && 'bg-accent text-foreground',
        )}
      >
        <History class="size-4" aria-hidden="true" />
      </Button>
    </div>

    <Button
      variant="text"
      color="secondary"
      size="icon"
      aria-label="Close sidebar"
      title="Close sidebar"
      onclick={workspace.closeRightSidebar}
      data-testid="close-right-sidebar"
      class="size-7 shrink-0 text-muted-foreground hover:text-foreground"
    >
      <X class="size-4" aria-hidden="true" />
    </Button>
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto p-3" data-testid="version-history-drawer">
    {#if workspace.loadingHistory}
      <p class="px-1 py-3 text-xs text-muted-foreground">Loading history…</p>
    {:else if workspace.historyError}
      <p class="px-1 py-3 text-xs text-destructive">{workspace.historyError}</p>
    {:else if workspace.revisions.length === 0}
      <p class="px-1 py-3 text-xs text-muted-foreground">No Git commits recorded for this page yet.</p>
    {:else}
      <ol class="relative space-y-0.5" data-testid="history-revision-list">
        {#each workspace.revisions as rev (rev.sha)}
          {@const active = selectedSha === rev.sha}
          <li>
            <button
              type="button"
              data-testid="history-revision-item"
              data-sha={rev.sha}
              aria-current={active ? 'true' : undefined}
              onclick={() => workspace.selectRevision(rev.sha)}
              class={cn(
                'w-full rounded-md border-l-2 px-2.5 py-2 text-left transition-colors',
                active ? 'border-primary bg-accent/60' : 'border-transparent hover:bg-muted/60',
              )}
            >
              <div class="flex items-center justify-between gap-2">
                <code class="font-mono text-[11px] text-primary">{rev.shortSha}</code>
                <span class="text-[11px] text-muted-foreground">{formatDate(rev.date)}</span>
              </div>
              <p class="mt-0.5 line-clamp-2 text-xs font-medium text-foreground">{rev.subject}</p>
              <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>{rev.authorName}</span>
                {#if rev.prNumber}
                  <Badge variant="outline" class="px-1.5 py-0 text-[10px]">PR #{rev.prNumber}</Badge>
                {/if}
                {#if rev.metaChanged.length > 0}
                  <Badge variant="subtle" color="secondary" class="px-1.5 py-0 text-[10px]">
                    {rev.metaChanged.length} meta
                  </Badge>
                {/if}
              </div>
            </button>
          </li>
        {/each}
      </ol>
    {/if}
  </div>
</aside>
