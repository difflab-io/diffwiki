<script lang="ts">
  import { Badge, Button } from '@cloudvoyant/helical-svelte';
  import { ArticleEditor, TableOfContents } from '@diffwiki/ui';
  import {
    discardDraftPage,
    IS_STATIC,
    loadDraftPage,
    loadDrafts,
    loadPage,
    loadWikis,
    saveDraftPage,
  } from '$lib/data-source';
  import type { DraftListResult, DraftPageSnapshot, DraftSelector, PageData, PublishPageResult } from '$lib/types';
  import ArticleBody from './ArticleBody.svelte';
  import DirListing from './DirListing.svelte';
  import DraftLens from './DraftLens.svelte';
  import KnowledgeGraph from './KnowledgeGraph.svelte';
  import PageLayout from './PageLayout.svelte';
  import PublishButton from './PublishButton.svelte';
  import VersionHistoryDrawer from './VersionHistoryDrawer.svelte';

  let { pageData }: { pageData: PageData } = $props();

  let currentPage = $state<PageData | null>(null);
  let historyOpen = $state(false);
  let writable = $state(false);
  let drafts = $state<DraftListResult | null>(null);
  let activeLens = $state<'published' | DraftSelector>('published');
  let draftSnap = $state<DraftPageSnapshot | null>(null);
  let editing = $state(false);
  let saving = $state(false);
  let editorError = $state<string | null>(null);
  let statusBanner = $state<string | null>(null);
  let discarding = $state(false);

  const displayedPage = $derived<PageData>(
    activeLens !== 'published' && draftSnap?.page ? draftSnap.page : (currentPage ?? pageData),
  );

  const tocItems = $derived(
    displayedPage.kind === 'doc'
      ? displayedPage.toc.map((item) => ({
          value: item.slug,
          label: item.text,
          depth: item.depth,
        }))
      : [],
  );

  const activeEditSelector = $derived<DraftSelector>(activeLens === 'published' ? { scope: 'personal' } : activeLens);

  const editorTargetLabel = $derived.by(() => {
    if (draftSnap) {
      return draftSnap.prNumber
        ? `Learning PR #${draftSnap.prNumber} (${draftSnap.branch})`
        : `${draftSnap.scope === 'personal' ? 'Personal draft' : 'Draft'}: ${draftSnap.branch}`;
    }
    if (activeLens === 'published') {
      return drafts ? `Personal draft: ${drafts.personal.branch}` : 'Personal draft';
    }
    if (activeLens.scope === 'learning') return `Learning draft: learning/${activeLens.topic}`;
    if (activeLens.scope === 'pr') return `Learning PR #${activeLens.prNumber}`;
    if (activeLens.scope === 'branch') return `Branch: ${activeLens.branch}`;
    return drafts ? `Personal draft: ${drafts.personal.branch}` : 'Personal draft';
  });

  // Reset per-page draft state whenever navigation changes pageData.
  $effect(() => {
    const incoming = pageData;
    currentPage = incoming;
    activeLens = 'published';
    draftSnap = null;
    editing = false;
    editorError = null;
    statusBanner = null;
    if (IS_STATIC || incoming.kind !== 'doc') {
      writable = false;
      drafts = null;
      return;
    }
    let cancelled = false;
    void Promise.all([loadWikis(), loadDrafts(incoming.wiki)])
      .then(([wikisRes, draftList]) => {
        if (cancelled) return;
        const info = wikisRes.wikis.find((w) => w.slug === incoming.wiki);
        writable = Boolean(info?.writable);
        drafts = draftList;
      })
      .catch(() => {
        if (!cancelled) {
          writable = false;
          drafts = null;
        }
      });
    return () => {
      cancelled = true;
    };
  });

  async function selectLens(lens: 'published' | DraftSelector): Promise<void> {
    if (pageData.kind !== 'doc') return;
    activeLens = lens;
    editing = false;
    editorError = null;
    statusBanner = null;
    if (lens === 'published') {
      draftSnap = null;
      const fresh = await loadPage(pageData.wiki, pageData.slug);
      if (fresh) currentPage = fresh;
      return;
    }
    draftSnap = await loadDraftPage(pageData.wiki, pageData.slug, lens);
  }

  async function startEditing(): Promise<void> {
    if (pageData.kind !== 'doc' || !writable) return;
    editorError = null;
    statusBanner = null;
    const selector = activeEditSelector;
    if (!draftSnap || activeLens === 'published') {
      draftSnap = await loadDraftPage(pageData.wiki, pageData.slug, selector);
    }
    editing = true;
  }

  async function handleSave(draft: { title: string; body: string; message?: string }): Promise<void> {
    if (pageData.kind !== 'doc') return;
    saving = true;
    editorError = null;
    try {
      const selector = activeEditSelector;
      const saved = await saveDraftPage(pageData.wiki, pageData.slug, {
        title: draft.title,
        body: draft.body,
        selector,
        baseSha: draftSnap?.baseSha,
        message: draft.message,
      });
      activeLens = selector;
      drafts = await loadDrafts(pageData.wiki);
      draftSnap = await loadDraftPage(pageData.wiki, pageData.slug, selector);
      editing = false;
      statusBanner = saved.prNumber
        ? `Saved to ${saved.branch} (PR #${saved.prNumber}).`
        : `Saved draft to ${saved.branch}.`;
    } catch (err: unknown) {
      editorError = err instanceof Error ? err.message : String(err);
    } finally {
      saving = false;
    }
  }

  async function handleDiscard(): Promise<void> {
    if (pageData.kind !== 'doc' || activeLens === 'published' || discarding) return;
    discarding = true;
    editorError = null;
    try {
      const res = await discardDraftPage(pageData.wiki, pageData.slug, activeLens);
      drafts = await loadDrafts(pageData.wiki);
      activeLens = 'published';
      draftSnap = null;
      const fresh = await loadPage(pageData.wiki, pageData.slug);
      if (fresh) currentPage = fresh;
      statusBanner = res.prClosed
        ? `Discarded ${res.slug} from ${res.branch} and closed PR #${res.prNumber}.`
        : `Discarded ${res.slug} from ${res.branch}.`;
    } catch (err: unknown) {
      editorError = err instanceof Error ? err.message : String(err);
    } finally {
      discarding = false;
    }
  }

  async function handlePublished(result: PublishPageResult): Promise<void> {
    if (pageData.kind !== 'doc') return;
    drafts = await loadDrafts(pageData.wiki);
    activeLens = 'published';
    draftSnap = null;
    editing = false;
    const fresh = await loadPage(pageData.wiki, pageData.slug);
    if (fresh) currentPage = fresh;
    if (result.status === 'pending-review') {
      statusBanner = `Opened publish PR #${result.prNumber} awaiting review (${result.prUrl ?? ''}).`;
    } else {
      const recNote =
        result.reconciledLearningBranches.length > 0
          ? ` Reconciled ${result.reconciledLearningBranches.join(', ')}.`
          : '';
      statusBanner = `Published ${result.slug} to main.${recNote}`;
    }
  }

  function formatDate(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? iso
      : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
</script>

{#if displayedPage.kind === 'listing'}
  <PageLayout>
    <DirListing title={displayedPage.title} entries={displayedPage.entries} />
  </PageLayout>
{:else}
  <PageLayout>
    {#snippet aside()}
      <KnowledgeGraph graph={displayedPage.graph} />
      <TableOfContents items={tocItems} />
    {/snippet}

    {#if !IS_STATIC}
      <DraftLens {drafts} slug={displayedPage.slug} {activeLens} onSelectLens={selectLens} />
    {/if}

    {#if statusBanner}
      <div
        class="mb-4 rounded-md border border-border bg-muted/60 px-3 py-2 text-xs text-foreground"
        role="status"
        data-testid="article-status-banner"
      >
        {statusBanner}
      </div>
    {/if}

    {#if editorError && !editing}
      <div
        class="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        role="alert"
        data-testid="article-error-banner"
      >
        {editorError}
      </div>
    {/if}

    <div class="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <h1 class="text-3xl font-bold tracking-tight">{displayedPage.title}</h1>
        {#if activeLens !== 'published'}
          <Badge variant="outline" class="text-xs" data-testid="active-draft-badge">
            Draft ({draftSnap?.branch ?? activeLens.scope})
          </Badge>
        {/if}
        {#if !IS_STATIC && !writable}
          <Badge variant="outline" class="text-xs text-muted-foreground" data-testid="read-only-badge">Read-only</Badge>
        {/if}
      </div>

      {#if !IS_STATIC}
        <div class="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onclick={() => (historyOpen = true)} data-testid="open-history-button">
            History
          </Button>
          {#if writable && !editing}
            <Button variant="outline" size="sm" onclick={startEditing} data-testid="edit-article-button">Edit</Button>
          {/if}
          {#if writable && activeLens !== 'published' && !editing}
            <Button
              variant="text"
              size="sm"
              disabled={discarding}
              onclick={handleDiscard}
              data-testid="discard-draft-button"
            >
              {discarding ? 'Discarding…' : 'Discard'}
            </Button>
            <PublishButton
              wiki={displayedPage.wiki}
              slug={displayedPage.slug}
              selector={activeLens}
              onPublished={handlePublished}
            />
          {/if}
        </div>
      {/if}
    </div>

    {#if displayedPage.updated}
      <p class="mb-4 text-xs text-muted-foreground">Updated {formatDate(displayedPage.updated)}</p>
    {/if}

    {#if displayedPage.tags.length > 0}
      <div class="mb-6 flex flex-wrap gap-2" data-testid="article-tags">
        {#each displayedPage.tags as tag (tag)}
          <Badge variant="solid" color="secondary" class="rounded-full px-2.5">{tag}</Badge>
        {/each}
      </div>
    {/if}

    {#if editing}
      <ArticleEditor
        title={draftSnap?.title ?? displayedPage.title}
        body={draftSnap?.body ?? ''}
        previewHtml={displayedPage.html}
        targetLabel={editorTargetLabel}
        {saving}
        error={editorError}
        onSave={handleSave}
        onCancel={() => {
          editing = false;
          editorError = null;
        }}
      />
    {:else}
      {#key `${displayedPage.wiki}/${displayedPage.slug}:${activeLens === 'published' ? 'pub' : (draftSnap?.baseSha ?? 'draft')}`}
        <ArticleBody html={displayedPage.html} />
      {/key}
    {/if}

    {#if !IS_STATIC}
      <VersionHistoryDrawer wiki={displayedPage.wiki} slug={displayedPage.slug} bind:open={historyOpen} />
    {/if}
  </PageLayout>
{/if}
