<script lang="ts">
  import { Badge, Button } from '@cloudvoyant/helical-svelte';
  import { loadPageHistory, loadPageRevision } from '$lib/data-source';
  import type { PageRevisionSnapshot, PageRevisionSummary } from '$lib/types';
  import ArticleBody from './ArticleBody.svelte';

  let {
    wiki,
    slug,
    open = $bindable(false),
  }: {
    wiki: string;
    slug: string;
    open?: boolean;
  } = $props();

  let revisions = $state<PageRevisionSummary[]>([]);
  let loadingList = $state(false);
  let listError = $state<string | null>(null);
  let selectedSha = $state<string | null>(null);
  let snapshot = $state<PageRevisionSnapshot | null>(null);
  let loadingSnapshot = $state(false);
  let snapshotError = $state<string | null>(null);

  $effect(() => {
    if (!open) return;
    let cancelled = false;
    loadingList = true;
    listError = null;
    selectedSha = null;
    snapshot = null;
    loadPageHistory(wiki, slug)
      .then((items) => {
        if (cancelled) return;
        revisions = items;
        if (items.length > 0) {
          void selectRevision(items[0].sha);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        listError = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        if (!cancelled) loadingList = false;
      });
    return () => {
      cancelled = true;
    };
  });

  async function selectRevision(sha: string): Promise<void> {
    selectedSha = sha;
    loadingSnapshot = true;
    snapshotError = null;
    try {
      snapshot = await loadPageRevision(wiki, slug, sha);
      if (!snapshot) snapshotError = 'Revision snapshot could not be loaded.';
    } catch (err: unknown) {
      snapshotError = err instanceof Error ? err.message : String(err);
      snapshot = null;
    } finally {
      loadingSnapshot = false;
    }
  }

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

{#if open}
  <div
    class="fixed inset-0 z-50 flex justify-end bg-black/40"
    role="dialog"
    aria-modal="true"
    aria-label="Version History"
    data-testid="version-history-drawer"
  >
    <div class="flex h-full w-full max-w-4xl flex-col bg-background text-foreground shadow-xl">
      <div class="flex items-center justify-between border-b border-border px-5 py-3">
        <div>
          <h2 class="text-base font-semibold">Version History</h2>
          <p class="text-xs text-muted-foreground">{wiki}/{slug || 'index'}</p>
        </div>
        <Button variant="text" size="sm" onclick={() => (open = false)} data-testid="close-history-drawer">
          Close
        </Button>
      </div>

      <div class="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[280px_1fr]">
        <aside class="overflow-y-auto border-b border-border p-3 md:border-r md:border-b-0">
          {#if loadingList}
            <p class="px-2 py-4 text-xs text-muted-foreground">Loading history…</p>
          {:else if listError}
            <p class="px-2 py-4 text-xs text-destructive">{listError}</p>
          {:else if revisions.length === 0}
            <p class="px-2 py-4 text-xs text-muted-foreground">No Git commits recorded for this page yet.</p>
          {:else}
            <ul class="space-y-1.5" data-testid="history-revision-list">
              {#each revisions as rev (rev.sha)}
                <li>
                  <button
                    type="button"
                    data-testid="history-revision-item"
                    data-sha={rev.sha}
                    onclick={() => selectRevision(rev.sha)}
                    class="w-full rounded-md border px-3 py-2 text-left transition-colors {selectedSha === rev.sha
                      ? 'border-primary bg-accent/60'
                      : 'border-transparent hover:bg-muted/60'}"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <code class="text-xs font-mono text-primary">{rev.shortSha}</code>
                      <span class="text-[11px] text-muted-foreground">{formatDate(rev.date)}</span>
                    </div>
                    <p class="mt-1 line-clamp-2 text-xs font-medium">{rev.subject}</p>
                    <div class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>{rev.authorName}</span>
                      {#if rev.prNumber}
                        <Badge variant="outline" class="px-1.5 py-0 text-[10px]">PR #{rev.prNumber}</Badge>
                      {/if}
                      {#if rev.metaChanged.length > 0}
                        <Badge variant="solid" color="secondary" class="px-1.5 py-0 text-[10px]">
                          {rev.metaChanged.length} meta
                        </Badge>
                      {/if}
                    </div>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </aside>

        <section class="overflow-y-auto p-5" data-testid="history-revision-detail">
          {#if loadingSnapshot}
            <p class="text-sm text-muted-foreground">Loading revision snapshot…</p>
          {:else if snapshotError}
            <p class="text-sm text-destructive">{snapshotError}</p>
          {:else if snapshot}
            <div class="mb-4 border-b border-border pb-3">
              <div class="flex flex-wrap items-center gap-2">
                <code class="rounded bg-muted px-1.5 py-0.5 text-xs font-mono">{snapshot.revision.shortSha}</code>
                <span class="text-xs text-muted-foreground">
                  {snapshot.revision.authorName} · {formatDate(snapshot.revision.date)}
                </span>
                {#if snapshot.revision.prNumber}
                  <Badge variant="outline" class="text-[11px]">PR #{snapshot.revision.prNumber}</Badge>
                {/if}
              </div>
              <h3 class="mt-2 text-xl font-bold">{snapshot.doc.title}</h3>
              <p class="mt-0.5 text-xs text-muted-foreground">Path at commit: {snapshot.revision.historicalDir}</p>
            </div>

            <div class="mb-6" data-testid="history-revision-prose">
              <ArticleBody html={snapshot.doc.html} />
            </div>

            <div class="border-t border-border pt-4" data-testid="history-revision-meta">
              <h4 class="mb-3 text-sm font-semibold">
                Provenance records ({snapshot.metaRecords.length})
              </h4>
              {#if snapshot.metaRecords.length === 0}
                <p class="text-xs text-muted-foreground">No tracked learning records attached at this commit.</p>
              {:else}
                <div class="space-y-3">
                  {#each snapshot.metaRecords as rec (rec.path)}
                    <div class="rounded-md border border-border p-3" data-testid="history-meta-record">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="text-sm font-medium">{rec.title ?? rec.id}</span>
                        <Badge variant="outline" class="text-[11px]">{rec.kind}</Badge>
                        {#if rec.status === 'deprecated'}
                          <Badge variant="solid" color="secondary" class="text-[11px]">Deprecated</Badge>
                        {/if}
                        {#if rec.changeInCommit}
                          <Badge variant="solid" color="primary" class="text-[11px]">
                            {changeLabel(rec.changeInCommit)}
                          </Badge>
                        {/if}
                      </div>
                      <div class="mt-2 text-xs text-muted-foreground">
                        <ArticleBody html={rec.html} />
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {:else}
            <p class="text-sm text-muted-foreground">Select a commit to view its snapshot and provenance records.</p>
          {/if}
        </section>
      </div>
    </div>
  </div>
{/if}
