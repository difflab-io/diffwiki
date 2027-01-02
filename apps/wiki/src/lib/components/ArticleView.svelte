<script lang="ts">
  import { onDestroy, untrack, type Component } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Badge, Button, Notice } from '@cloudvoyant/helical-svelte';
  import { TableOfContents } from '@diffwiki/ui';
  import {
    discardDraftPage,
    IS_STATIC,
    loadDraftPage,
    loadDrafts,
    loadPage,
    loadPageHistory,
    loadPageMeta,
    loadPageRevision,
    loadWikis,
    publishDraftPage,
  } from '$lib/data-source';
  import {
    hrefWithLens,
    hrefWithMeta,
    hrefWithRev,
    lensFromParams,
    lensKey,
    workspace,
    type DraftLensValue,
  } from '$lib/page-workspace.svelte';
  import type {
    DraftPageSnapshot,
    DraftSelector,
    PageData,
    PageMetaRecordsResult,
    PublishPageResult,
    SaveDraftResponse,
  } from '$lib/types';
  import ArticleBody from './ArticleBody.svelte';
  import AudienceBadge from './AudienceBadge.svelte';
  import DirListing from './DirListing.svelte';
  import DraftMark from './DraftMark.svelte';
  import KnowledgeGraph from './KnowledgeGraph.svelte';
  import PageLayout from './PageLayout.svelte';

  let { pageData, metaRoute = false }: { pageData: PageData; metaRoute?: boolean } = $props();

  let currentPage = $state<PageData | null>(null);
  let draftSnap = $state<DraftPageSnapshot | null>(null);
  let editSnapshot = $state<DraftPageSnapshot | null>(null);
  let editSelector = $state<DraftSelector>({ scope: 'personal' });
  let loadingEditor = $state(false);
  let EditorComponent = $state<Component<{
    wiki: string;
    slug: string;
    snapshot: DraftPageSnapshot;
    selector: DraftSelector;
    onsaved: (res: SaveDraftResponse) => void | Promise<void>;
    oncancel: () => void;
    onreload: () => Promise<DraftPageSnapshot | null>;
  }> | null>(null);
  let actionError = $state<string | null>(null);
  let statusBanner = $state<string | null>(null);
  let revError = $state<string | null>(null);
  let metaResult = $state<PageMetaRecordsResult | null>(null);
  let loadingMeta = $state(false);
  let lastDocKey = $state<string | null>(null);

  const urlLens = $derived<DraftLensValue>(IS_STATIC ? 'published' : lensFromParams(page.url.searchParams));
  const urlRev = $derived<string | null>(IS_STATIC ? null : page.url.searchParams.get('rev'));
  const urlMetaOpen = $derived<boolean>(!IS_STATIC && metaRoute);
  const urlLensKey = $derived(lensKey(urlLens));

  const activeLens = $derived(workspace.activeLens);
  const snapshot = $derived(workspace.revisionSnapshot);
  const viewingRev = $derived(workspace.activeRev !== null && snapshot !== null);

  const basePage = $derived<PageData>(
    activeLens !== 'published' && draftSnap?.page ? draftSnap.page : (currentPage ?? pageData),
  );

  const view = $derived.by(() => {
    if (basePage.kind !== 'doc') return null;
    if (viewingRev && snapshot) {
      const { title, html, tags, toc, updated } = snapshot.doc;
      return { ...basePage, title, html, tags, toc, updated };
    }
    return basePage;
  });

  const metaRecords = $derived(metaResult?.records ?? (viewingRev && snapshot ? snapshot.metaRecords : []));
  const metaRefLabel = $derived(metaResult?.ref ?? snapshot?.revision.shortSha);

  const tocItems = $derived.by(() => {
    if (workspace.metaOpen) {
      const items: Array<{ value: string; label: string; depth: number }> = [];
      for (const rec of metaRecords) {
        items.push({ value: `meta-${rec.id}`, label: rec.title ?? rec.id, depth: 2 });
        for (const h of rec.toc ?? []) {
          items.push({ value: h.slug, label: h.text, depth: 3 });
        }
      }
      return items;
    }
    return view ? view.toc.map((item) => ({ value: item.slug, label: item.text, depth: item.depth })) : [];
  });

  const drafts = $derived(workspace.drafts);
  const pageOverlaps = $derived(drafts && view ? drafts.overlaps.filter((o) => o.slug === view.slug) : []);

  // Register / clear the shared workspace for doc vs listing routes.
  $effect(() => {
    const incoming = pageData;
    untrack(() => {
      currentPage = incoming;
      if (incoming.kind !== 'doc') {
        lastDocKey = null;
        draftSnap = null;
        editSnapshot = null;
        actionError = null;
        statusBanner = null;
        workspace.clear();
        return;
      }
      const nextKey = `${incoming.wiki}/${incoming.slug}`;
      const routeChanged = nextKey !== lastDocKey;
      lastDocKey = nextKey;
      workspace.register(
        { wiki: incoming.wiki, slug: incoming.slug },
        { selectLens, selectRevision, clearRevision, toggleMeta, enterEdit, cancelEdit, handleDiscard, handlePublish },
      );
      if (routeChanged) {
        draftSnap = null;
        editSnapshot = null;
        actionError = null;
        statusBanner = null;
        workspace.activeLens = 'published';
        workspace.activeRev = null;
        workspace.revisionSnapshot = null;
        workspace.editing = false;
        workspace.dirty = false;
      }
    });
    if (IS_STATIC || incoming.kind !== 'doc') {
      workspace.writable = false;
      workspace.drafts = null;
      return;
    }
    const wikiChanged = untrack(() => workspace.drafts?.wiki !== incoming.wiki);
    if (!wikiChanged) return;
    let cancelled = false;
    void Promise.all([loadWikis(), loadDrafts(incoming.wiki)])
      .then(([wikisRes, draftList]) => {
        if (cancelled) return;
        workspace.writable = Boolean(wikisRes.wikis.find((w) => w.slug === incoming.wiki)?.writable);
        workspace.drafts = draftList;
      })
      .catch(() => {
        if (cancelled) return;
        workspace.writable = false;
        workspace.drafts = null;
      });
    return () => {
      cancelled = true;
    };
  });

  // Hydrate the draft lens from the URL.
  $effect(() => {
    const key = urlLensKey;
    const lens = urlLens;
    const doc = pageData;
    if (IS_STATIC || doc.kind !== 'doc') return;
    untrack(() => {
      if (lensKey(workspace.activeLens) === key && (key === 'published' || draftSnap)) return;
      void applyLens(doc.wiki, doc.slug, lens);
    });
  });

  // Hydrate the historical revision from the URL.
  $effect(() => {
    const sha = urlRev;
    const doc = pageData;
    if (IS_STATIC || doc.kind !== 'doc') return;
    untrack(() => {
      if (sha === workspace.activeRev) return;
      void applyRev(doc.wiki, doc.slug, sha);
    });
  });

  // Keep `?meta` state in sync with URL.
  $effect(() => {
    workspace.metaOpen = urlMetaOpen;
  });

  // Load commit timeline when the History sidebar opens.
  $effect(() => {
    const doc = pageData;
    if (IS_STATIC || doc.kind !== 'doc') return;
    if (!workspace.rightSidebarOpen) return;
    untrack(() => {
      if (workspace.revisions.length > 0 || workspace.loadingHistory) return;
      void loadHistory(doc.wiki, doc.slug);
    });
  });

  // Load provenance records for the `/meta` route (supporting published, historical `?rev=`, draft lenses, and uncommitted drafts).
  $effect(() => {
    const doc = pageData;
    const open = urlMetaOpen;
    const rev = urlRev;
    const lens = urlLens;
    void urlLensKey;
    if (IS_STATIC || doc.kind !== 'doc' || !open) {
      metaResult = null;
      loadingMeta = false;
      return;
    }
    let cancelled = false;
    loadingMeta = true;
    void loadPageMeta(doc.wiki, doc.slug, { rev, selector: lens === 'published' ? undefined : lens })
      .then((res) => {
        if (!cancelled) metaResult = res;
      })
      .catch(() => {
        if (!cancelled) metaResult = { records: [] };
      })
      .finally(() => {
        if (!cancelled) loadingMeta = false;
      });
    return () => {
      cancelled = true;
    };
  });

  onDestroy(() => workspace.clear());

  async function applyLens(wiki: string, slug: string, lens: DraftLensValue): Promise<void> {
    workspace.activeLens = lens;
    actionError = null;
    if (lens === 'published') {
      draftSnap = null;
      const fresh = await loadPage(wiki, slug);
      if (fresh) currentPage = fresh;
      return;
    }
    draftSnap = await loadDraftPage(wiki, slug, lens);
  }

  async function applyRev(wiki: string, slug: string, sha: string | null): Promise<void> {
    workspace.activeRev = sha;
    revError = null;
    if (!sha) {
      workspace.revisionSnapshot = null;
      return;
    }
    workspace.rightSidebarOpen = true;
    workspace.activeWidget = 'history';
    try {
      const snap = await loadPageRevision(wiki, slug, sha);
      if (workspace.activeRev !== sha) return;
      workspace.revisionSnapshot = snap;
      if (!snap) revError = 'Revision snapshot could not be loaded.';
    } catch (err: unknown) {
      workspace.revisionSnapshot = null;
      revError = err instanceof Error ? err.message : String(err);
    }
  }

  async function loadHistory(wiki: string, slug: string): Promise<void> {
    workspace.loadingHistory = true;
    workspace.historyError = null;
    try {
      workspace.revisions = await loadPageHistory(wiki, slug);
    } catch (err: unknown) {
      workspace.historyError = err instanceof Error ? err.message : String(err);
    } finally {
      workspace.loadingHistory = false;
    }
  }

  function navigate(href: string): Promise<void> {
    return goto(href, { noScroll: true, keepFocus: true });
  }

  async function selectLens(lens: DraftLensValue): Promise<void> {
    statusBanner = null;
    await navigate(hrefWithLens(page.url, lens));
  }

  async function selectRevision(sha: string): Promise<void> {
    const latestSha = workspace.revisions[0]?.sha;
    if (latestSha && sha === latestSha) {
      await navigate(hrefWithRev(page.url, null));
      return;
    }
    await navigate(hrefWithRev(page.url, sha));
  }

  async function clearRevision(): Promise<void> {
    await navigate(hrefWithRev(page.url, null));
  }

  async function toggleMeta(open?: boolean): Promise<void> {
    const next = open ?? !workspace.metaOpen;
    await navigate(hrefWithMeta(page.url, next));
  }

  async function enterEdit(): Promise<void> {
    if (IS_STATIC || pageData.kind !== 'doc' || !workspace.writable || loadingEditor) return;
    loadingEditor = true;
    actionError = null;
    statusBanner = null;
    try {
      const target: DraftSelector = workspace.activeLens === 'published' ? { scope: 'personal' } : workspace.activeLens;
      const [mod, snap] = await Promise.all([
        EditorComponent ? Promise.resolve({ default: EditorComponent }) : import('./ArticleEditor.svelte'),
        loadDraftPage(pageData.wiki, pageData.slug, target),
      ]);
      if (!snap) {
        actionError = 'Could not load article Markdown for editing.';
        return;
      }
      EditorComponent = mod.default;
      editSelector = target;
      editSnapshot = snap;
      workspace.editing = true;
    } catch (err: unknown) {
      actionError = err instanceof Error ? err.message : String(err);
    } finally {
      loadingEditor = false;
    }
  }

  function cancelEdit(): void {
    workspace.editing = false;
    workspace.dirty = false;
    editSnapshot = null;
  }

  async function handleEditorReload(): Promise<DraftPageSnapshot | null> {
    if (pageData.kind !== 'doc') return null;
    const fresh = await loadDraftPage(pageData.wiki, pageData.slug, editSelector);
    if (fresh) {
      editSnapshot = fresh;
      if (workspace.activeLens !== 'published') draftSnap = fresh;
    }
    return fresh;
  }

  async function handleEditorSaved(res: SaveDraftResponse): Promise<void> {
    if (pageData.kind !== 'doc') return;
    const nextSnap: DraftPageSnapshot = {
      page: res.doc ?? basePage,
      rawMarkdown: res.rawMarkdown,
      body: res.body,
      title: res.title,
      tags: res.tags,
      audience: res.audience,
      status: res.status,
      format: res.format,
      branch: res.branch,
      scope: res.scope,
      prNumber: res.prNumber,
      baseSha: res.baseSha,
    };
    draftSnap = nextSnap;
    editSnapshot = null;
    workspace.editing = false;
    workspace.dirty = false;
    workspace.activeLens = editSelector;
    workspace.drafts = await loadDrafts(pageData.wiki);
    statusBanner = `Saved draft on ${res.branch}.`;
    await navigate(hrefWithLens(page.url, editSelector));
  }

  async function returnToPublished(): Promise<void> {
    if (pageData.kind !== 'doc') return;
    workspace.drafts = await loadDrafts(pageData.wiki);
    workspace.activeLens = 'published';
    workspace.revisions = [];
    draftSnap = null;
    const fresh = await loadPage(pageData.wiki, pageData.slug);
    if (fresh) currentPage = fresh;
    await navigate(hrefWithLens(page.url, 'published'));
  }

  async function handleDiscard(): Promise<void> {
    const lens = workspace.activeLens;
    if (pageData.kind !== 'doc' || lens === 'published' || workspace.discarding) return;
    workspace.discarding = true;
    actionError = null;
    try {
      const res = await discardDraftPage(pageData.wiki, pageData.slug, lens);
      await returnToPublished();
      statusBanner = res.prClosed
        ? `Discarded ${res.slug} from ${res.branch} and closed PR #${res.prNumber}.`
        : `Discarded ${res.slug} from ${res.branch}.`;
    } catch (err: unknown) {
      actionError = err instanceof Error ? err.message : String(err);
    } finally {
      workspace.discarding = false;
    }
  }

  async function handlePublish(): Promise<void> {
    const lens = workspace.activeLens;
    if (pageData.kind !== 'doc' || lens === 'published' || workspace.publishing) return;
    workspace.publishing = true;
    actionError = null;
    try {
      const result = await publishDraftPage(pageData.wiki, pageData.slug, { selector: lens });
      await returnToPublished();
      statusBanner = publishMessage(result);
    } catch (err: unknown) {
      actionError = err instanceof Error ? err.message : String(err);
    } finally {
      workspace.publishing = false;
    }
  }

  function publishMessage(result: PublishPageResult): string {
    if (result.status === 'pending-review') {
      return `Opened publish PR #${result.prNumber} awaiting review (${result.prUrl ?? ''}).`;
    }
    const rec =
      result.reconciledLearningBranches.length > 0
        ? ` Reconciled ${result.reconciledLearningBranches.join(', ')}.`
        : '';
    return `Published ${result.slug} to main.${rec}`;
  }

  function changeLabel(code?: 'A' | 'M' | 'D'): string {
    if (code === 'A') return 'Added in commit';
    if (code === 'M') return 'Modified in commit';
    if (code === 'D') return 'Removed in commit';
    return '';
  }

  function formatDate(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? iso
      : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
</script>

{#if basePage.kind === 'listing'}
  <PageLayout>
    <DirListing title={basePage.title} entries={basePage.entries} />
  </PageLayout>
{:else if view}
  <PageLayout>
    {#snippet aside()}
      {#if !workspace.metaOpen}
        <KnowledgeGraph graph={view.graph} />
      {/if}
      <TableOfContents items={tocItems} />
    {/snippet}

    {#if viewingRev && snapshot && snapshot.revision.sha !== workspace.revisions[0]?.sha}
      {@const rev = snapshot.revision}
      <Notice variant="info" title="Viewing older version" class="mb-6" data-testid="history-revision-detail">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="min-w-0">
            <code class="font-mono">{rev.shortSha}</code>
            · {rev.authorName} · {formatDate(rev.date)}
            {#if rev.prNumber}· PR #{rev.prNumber}{/if}
            · Path at commit: <span class="font-mono">{rev.historicalDir}</span>
          </span>
          <Button
            variant="text"
            size="sm"
            class="h-7 rounded-sm px-2 text-xs"
            onclick={clearRevision}
            data-testid="history-return-latest"
          >
            Return to latest
          </Button>
        </div>
      </Notice>
    {:else if revError && workspace.activeRev}
      <Notice variant="error" class="mb-6">{revError}</Notice>
    {/if}

    {#if statusBanner}
      <Notice variant="success" class="mb-6" data-testid="article-status-banner">{statusBanner}</Notice>
    {/if}

    {#if actionError}
      <Notice variant="error" class="mb-6" data-testid="article-error-banner">{actionError}</Notice>
    {/if}

    {#if !IS_STATIC && drafts && !viewingRev && !workspace.metaOpen}
      {#if drafts.personal.outOfDate}
        <Notice variant="warning" class="mb-6" data-testid="personal-out-of-date-banner">
          Your personal branch <code>{drafts.personal.branch}</code> is behind <code>{drafts.baseBranch}</code>. Run
          <code>diffwiki pull</code> to rebase.
        </Notice>
      {/if}
      {#if pageOverlaps.length > 0}
        <Notice variant="warning" class="mb-6" data-testid="draft-overlap-banner">
          This page has overlapping drafts across: {pageOverlaps[0].branches.join(', ')}. Select the exact draft from
          the version menu before editing or publishing.
        </Notice>
      {/if}
    {/if}

    {#if workspace.editing && editSnapshot && EditorComponent}
      <EditorComponent
        wiki={view.wiki}
        slug={view.slug}
        snapshot={editSnapshot}
        selector={editSelector}
        onsaved={handleEditorSaved}
        oncancel={cancelEdit}
        onreload={handleEditorReload}
      />
    {:else if workspace.metaOpen}
      <div data-testid="meta-record-view">
        <Button
          variant="text"
          size="sm"
          class="-ml-2 mb-3 h-7 rounded-sm px-2 text-xs text-muted-foreground hover:text-foreground"
          onclick={() => toggleMeta(false)}
          data-testid="meta-back-to-article"
        >
          ← Back to article
        </Button>

        <h1 class="mb-2 text-3xl font-bold tracking-tight">Provenance metadata</h1>
        <p class="mb-8 text-xs text-muted-foreground">
          {view.title}
          {#if metaResult || snapshot}
            · {metaRecords.length} record{metaRecords.length === 1 ? '' : 's'}
            {#if metaRefLabel}
              at <code class="font-mono">{metaRefLabel}</code>
            {/if}
          {/if}
        </p>

        {#if loadingMeta && !metaResult}
          <p class="text-sm text-muted-foreground">Loading provenance records…</p>
        {:else if metaRecords.length === 0}
          <p class="text-sm text-muted-foreground">No tracked provenance records attached at this version.</p>
        {:else}
          <div class="space-y-10">
            {#each metaRecords as rec, idx (rec.path)}
              <section
                id={`meta-${rec.id}`}
                data-testid="meta-record-item"
                data-meta-id={rec.id}
                class={idx > 0 ? 'border-t border-border pt-8' : ''}
              >
                <h2 class="mb-2 text-2xl font-bold tracking-tight">{rec.title ?? rec.id}</h2>
                <div class="mb-5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <Badge variant="outline" class="text-[11px]">{rec.kind}</Badge>
                  <Badge variant="subtle" color="secondary" class="text-[11px]">{rec.status}</Badge>
                  {#if rec.changeInCommit}
                    <Badge variant="subtle" color="primary" class="text-[11px]">
                      {changeLabel(rec.changeInCommit)}
                    </Badge>
                  {/if}
                  {#if rec.capturedAt}
                    <span>Captured {formatDate(rec.capturedAt)}</span>
                  {/if}
                </div>
                {#key `${metaRefLabel ?? 'latest'}:${rec.path}`}
                  <ArticleBody html={rec.html} />
                {/key}
              </section>
            {/each}
          </div>
        {/if}
      </div>
    {:else}
      <h1 class="mb-2 text-3xl font-bold tracking-tight">{view.title}</h1>

      {#if view.updated}
        <p class="mb-3 text-xs text-muted-foreground">Updated {formatDate(view.updated)}</p>
      {/if}

      <div class="mb-6 flex flex-wrap items-center gap-2">
        {#if activeLens !== 'published' && !viewingRev}
          <Badge
            variant="outline"
            class="rounded-full text-[11px] text-muted-foreground"
            data-testid="active-draft-badge"
          >
            Draft ({draftSnap?.branch ?? activeLens.scope})
          </Badge>
        {:else if view.status === 'draft'}
          <DraftMark />
        {:else}
          <AudienceBadge audience={view.audience} />
        {/if}
        {#if view.tags.length > 0}
          <div class="flex flex-wrap items-center gap-2" data-testid="article-tags">
            {#each view.tags as tag (tag)}
              <Badge variant="solid" color="secondary" class="rounded-full px-2.5">{tag}</Badge>
            {/each}
          </div>
        {/if}
      </div>

      {#if viewingRev && snapshot}
        {#key snapshot.revision.sha}
          <div data-testid="history-revision-prose">
            <ArticleBody html={view.html} />
          </div>
        {/key}
      {:else}
        {#key `${view.wiki}/${view.slug}:${activeLens === 'published' ? 'pub' : (draftSnap?.baseSha ?? 'draft')}`}
          <ArticleBody html={view.html} />
        {/key}
      {/if}
    {/if}
  </PageLayout>
{/if}
