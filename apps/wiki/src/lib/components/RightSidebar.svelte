<script lang="ts">
  import { Badge } from '@cloudvoyant/helical-svelte';
  import { TableOfContents } from '@diffwiki/ui';
  import { IS_STATIC } from '$lib/data-source';
  import { workspace, type RightTab } from '$lib/page-workspace.svelte';
  import { cn } from '$lib/utils';
  import KnowledgeGraph from './KnowledgeGraph.svelte';

  const live = $derived(!IS_STATIC && workspace.doc !== null);
  const tab = $derived<RightTab>(live ? workspace.rightTab : 'context');
  const snapshot = $derived(workspace.revisionSnapshot);
  const selectedSha = $derived(workspace.activeRev ?? workspace.revisions[0]?.sha ?? null);

  const drafts = $derived(workspace.drafts);
  const slug = $derived(workspace.slug ?? '');
  const overlaps = $derived(drafts ? drafts.overlaps.filter((o) => o.slug === slug) : []);
  const learning = $derived(drafts ? drafts.learning.filter((p) => p.changedSlugs.includes(slug)) : []);
  const hasPersonal = $derived(Boolean(drafts?.personal.changedSlugs.includes(slug)));
  const showBranchCard = $derived(
    live && drafts !== null && (hasPersonal || learning.length > 0 || overlaps.length > 0 || drafts.personal.outOfDate),
  );

  const tabs: { id: RightTab; label: string }[] = [
    { id: 'context', label: 'Overview' },
    { id: 'history', label: 'History' },
  ];

  function formatDate(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? iso
      : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function changeLabel(code?: 'A' | 'M' | 'D'): string {
    if (code === 'A') return 'Added in commit';
    if (code === 'M') return 'Modified in commit';
    if (code === 'D') return 'Removed in commit';
    return '';
  }
</script>

<aside
  aria-label="Page context"
  data-testid="right-sidebar"
  class={cn(
    'sticky top-[var(--nav-h)] hidden h-[calc(100svh-var(--nav-h))] shrink-0 overflow-y-auto overflow-x-hidden border-l border-border bg-background transition-[width] duration-200 ease-linear lg:block',
    tab === 'history' ? 'w-[22rem]' : 'w-[17rem]',
  )}
>
  {#if live}
    <div
      class="sticky top-0 z-10 flex h-10 items-center gap-1 border-b border-border bg-background px-3"
      role="tablist"
    >
      {#each tabs as t (t.id)}
        <button
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          data-testid={`right-tab-${t.id}`}
          onclick={() => (workspace.rightTab = t.id)}
          class={cn(
            'h-7 rounded-sm px-2 text-xs font-medium transition-colors',
            tab === t.id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
        </button>
      {/each}
    </div>
  {/if}

  {#if tab === 'context'}
    <div class="flex flex-col gap-6 p-4">
      {#if showBranchCard && drafts}
        <div class="rounded-md border border-border px-3 py-2.5 text-xs" data-testid="branch-status-card">
          <p class="mb-1.5 font-medium text-foreground">Drafts</p>
          <ul class="space-y-1 text-muted-foreground">
            {#if hasPersonal}
              <li>Personal · <code class="font-mono text-[11px]">{drafts.personal.branch}</code></li>
            {/if}
            {#each learning as pr (pr.branch)}
              <li>Learning · {pr.topic}{pr.prNumber ? ` · #${pr.prNumber}` : ''}</li>
            {/each}
            {#if drafts.personal.outOfDate}
              <li class="text-amber-700 dark:text-amber-300">Personal branch is behind {drafts.baseBranch}</li>
            {/if}
            {#if overlaps.length > 0}
              <li class="text-amber-700 dark:text-amber-300">Overlapping drafts on this page</li>
            {/if}
          </ul>
        </div>
      {/if}
      {#if workspace.graph}
        <KnowledgeGraph graph={workspace.graph} />
      {/if}
      <TableOfContents items={workspace.tocItems} />
    </div>
  {:else}
    <div class="flex flex-col" data-testid="version-history-drawer">
      <section class="p-3">
        <h2 class="mb-2 px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Commits</h2>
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
      </section>

      <section class="border-t border-border p-4" data-testid="history-revision-meta">
        <h2 class="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Provenance records{snapshot ? ` (${snapshot.metaRecords.length})` : ''}
        </h2>
        {#if !snapshot}
          <p class="text-xs text-muted-foreground">Select a commit to view its provenance records.</p>
        {:else if snapshot.metaRecords.length === 0}
          <p class="text-xs text-muted-foreground">No tracked learning records attached at this commit.</p>
        {:else}
          <ul class="space-y-0.5">
            {#each snapshot.metaRecords as rec (rec.path)}
              {@const active = workspace.activeMeta === rec.id || workspace.activeMeta === rec.path}
              <li>
                <button
                  type="button"
                  data-testid="history-meta-record"
                  data-meta-id={rec.id}
                  aria-current={active ? 'true' : undefined}
                  onclick={() => workspace.selectMeta(rec.id)}
                  class={cn(
                    'w-full rounded-md border-l-2 px-2.5 py-2 text-left transition-colors',
                    active ? 'border-primary bg-accent/60' : 'border-transparent hover:bg-muted/60',
                  )}
                >
                  <p class="line-clamp-2 text-xs font-medium text-foreground">{rec.title ?? rec.id}</p>
                  <div class="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" class="px-1.5 py-0 text-[10px]">{rec.kind}</Badge>
                    {#if rec.status === 'deprecated'}
                      <Badge variant="subtle" color="secondary" class="px-1.5 py-0 text-[10px]">Deprecated</Badge>
                    {/if}
                    {#if rec.changeInCommit}
                      <Badge variant="subtle" color="primary" class="px-1.5 py-0 text-[10px]"
                        >{changeLabel(rec.changeInCommit)}</Badge
                      >
                    {/if}
                  </div>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </div>
  {/if}
</aside>
