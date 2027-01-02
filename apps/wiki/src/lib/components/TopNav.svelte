<script lang="ts">
  import {
    History,
    Lock,
    MessageSquareQuote,
    PanelLeftClose,
    PanelLeftOpen,
    Pencil,
    Undo2,
    Upload,
  } from 'lucide-svelte';
  import { Badge, Button, useSidebar } from '@cloudvoyant/helical-svelte';
  import { IS_STATIC } from '$lib/data-source';
  import { workspace } from '$lib/page-workspace.svelte';
  import Breadcrumbs from './Breadcrumbs.svelte';
  import DraftLens from './DraftLens.svelte';
  import { cn } from '$lib/utils';
  import type { WikiTree } from '$lib/types';

  let { tree }: { tree: WikiTree[] } = $props();

  const sidebar = useSidebar();
  const isOpen = $derived(sidebar.isMobile ? sidebar.openMobile : sidebar.state === 'expanded');
  const Icon = $derived(isOpen ? PanelLeftClose : PanelLeftOpen);

  const onDoc = $derived(workspace.doc !== null);
  const live = $derived(!IS_STATIC && onDoc);
  const idle = $derived(!workspace.activeRev && !workspace.metaOpen);
  const canEdit = $derived(live && workspace.writable && idle && !workspace.editing);
  const canPublish = $derived(
    live && workspace.writable && idle && !workspace.editing && workspace.activeLens !== 'published',
  );
  const readOnly = $derived(live && !workspace.writable);
  const hasDraftChoices = $derived.by(() => {
    const d = workspace.drafts;
    const s = workspace.slug ?? '';
    if (!d) return false;
    return (
      workspace.activeLens !== 'published' ||
      workspace.activeRev !== null ||
      d.personal.changedSlugs.includes(s) ||
      d.learning.some((p) => p.changedSlugs.includes(s))
    );
  });
  const hasLeadingTools = $derived(hasDraftChoices || canEdit || canPublish || readOnly);
  const historyActive = $derived(workspace.rightSidebarOpen && workspace.activeWidget === 'history');
  const metaActive = $derived(workspace.metaOpen);

  const quiet = 'h-7 gap-1.5 rounded-sm px-2 text-xs font-medium text-muted-foreground hover:text-foreground';
</script>

<header
  class={cn(
    'sticky top-0 z-30 flex h-[var(--nav-h)] items-center gap-3 border-b bg-background px-2.5 pr-3 transition-[padding-left] duration-200 ease-linear',
    isOpen && 'min-[84rem]:pl-[calc(var(--sidebar-width)+0.625rem)]',
  )}
>
  <Button
    variant="text"
    color="secondary"
    size="icon"
    onclick={sidebar.toggleSidebar}
    aria-label={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
    class="-ml-1 size-8 shrink-0 text-muted-foreground hover:text-foreground"
  >
    <Icon class="size-[18px]" aria-hidden="true" />
    <span class="sr-only">Toggle sidebar</span>
  </Button>
  <div class="hidden min-w-0 flex-1 md:flex">
    <Breadcrumbs {tree} />
  </div>

  <div class="ml-auto flex shrink-0 items-center gap-1 md:ml-0">
    {#if live && !workspace.editing}
      <DraftLens />
    {/if}

    {#if canEdit}
      <Button variant="text" size="sm" class={quiet} onclick={workspace.enterEdit} data-testid="edit-article-button">
        <Pencil class="size-3.5" aria-hidden="true" />
        Edit
      </Button>
    {/if}

    {#if canPublish}
      <Button
        variant="text"
        size="sm"
        class={quiet}
        disabled={workspace.discarding}
        onclick={workspace.handleDiscard}
        data-testid="discard-draft-button"
      >
        <Undo2 class="size-3.5" aria-hidden="true" />
        {workspace.discarding ? 'Discarding…' : 'Discard'}
      </Button>
      <Button
        variant="solid"
        size="sm"
        class="h-7 gap-1.5 rounded-sm px-2.5 text-xs font-medium"
        disabled={workspace.publishing}
        onclick={workspace.handlePublish}
        data-testid="publish-page-button"
      >
        <Upload class="size-3.5" aria-hidden="true" />
        {workspace.publishing ? 'Publishing…' : 'Publish'}
      </Button>
    {/if}

    {#if readOnly}
      <Badge
        variant="outline"
        class="h-6 gap-1 rounded-full px-2 text-[11px] text-muted-foreground"
        data-testid="read-only-badge"
      >
        <Lock class="size-3" aria-hidden="true" />
        Read-only
      </Badge>
    {/if}

    {#if live && !workspace.editing}
      {#if hasLeadingTools}
        <span class="mx-1 h-4 w-px bg-border" aria-hidden="true"></span>
      {/if}
      <Button
        variant="text"
        color="secondary"
        size="icon"
        class={cn(
          'size-8 shrink-0 text-muted-foreground hover:text-foreground',
          metaActive && 'bg-accent text-foreground',
        )}
        aria-pressed={metaActive}
        aria-label="Provenance metadata"
        title="Provenance metadata"
        onclick={() => workspace.toggleMeta()}
        data-testid="toggle-meta-button"
      >
        <MessageSquareQuote class="size-[18px]" aria-hidden="true" />
        <span class="sr-only">Provenance metadata</span>
      </Button>
      <Button
        variant="text"
        color="secondary"
        size="icon"
        class={cn(
          'size-8 shrink-0 text-muted-foreground hover:text-foreground',
          historyActive && 'bg-accent text-foreground',
        )}
        aria-pressed={historyActive}
        aria-label="Version history"
        title="Version history"
        onclick={() => workspace.toggleWidget('history')}
        data-testid="open-history-button"
      >
        <History class="size-[18px]" aria-hidden="true" />
        <span class="sr-only">Version history</span>
      </Button>
    {/if}
  </div>
</header>
