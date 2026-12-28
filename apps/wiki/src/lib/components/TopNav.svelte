<script lang="ts">
  import {
    History,
    Lock,
    PanelLeftClose,
    PanelLeftOpen,
    PanelRightClose,
    PanelRightOpen,
    Pencil,
    Undo2,
    Upload,
  } from 'lucide-svelte';
  import { Badge, Button, useSidebar } from '@cloudvoyant/helical-svelte';
  import { IS_STATIC } from '$lib/data-source';
  import { workspace } from '$lib/page-workspace.svelte';
  import Breadcrumbs from './Breadcrumbs.svelte';
  import DraftLens from './DraftLens.svelte';
  import PageStatusIndicator from './PageStatusIndicator.svelte';
  import { cn } from '$lib/utils';
  import type { WikiTree } from '$lib/types';

  let { tree }: { tree: WikiTree[] } = $props();

  const sidebar = useSidebar();
  const isOpen = $derived(sidebar.isMobile ? sidebar.openMobile : sidebar.state === 'expanded');
  const Icon = $derived(isOpen ? PanelLeftClose : PanelLeftOpen);
  const RightIcon = $derived(workspace.rightSidebarOpen ? PanelRightClose : PanelRightOpen);

  const onDoc = $derived(workspace.doc !== null);
  const live = $derived(!IS_STATIC && onDoc);
  const idle = $derived(!workspace.editing && !workspace.activeRev);
  const canEdit = $derived(live && workspace.writable && idle);
  const canPublish = $derived(canEdit && workspace.activeLens !== 'published');
  const readOnly = $derived(live && !workspace.writable);
  const draftShown = $derived(workspace.activeLens !== 'published');
  const historyActive = $derived(workspace.rightSidebarOpen && workspace.rightTab === 'history');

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
    {#if live}
      <DraftLens />
    {/if}

    {#if canEdit}
      <Button variant="text" size="sm" class={quiet} onclick={workspace.startEditing} data-testid="edit-article-button">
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

    {#if live}
      <span class="mx-1 h-4 w-px bg-border" aria-hidden="true"></span>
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
        onclick={workspace.toggleHistory}
        data-testid="open-history-button"
      >
        <History class="size-[18px]" aria-hidden="true" />
        <span class="sr-only">Version history</span>
      </Button>
    {/if}

    {#if !(live && (draftShown || readOnly))}
      <PageStatusIndicator {tree} />
    {/if}

    {#if workspace.hasRightContent}
      <span class="mx-1 hidden h-4 w-px bg-border lg:block" aria-hidden="true"></span>
      <Button
        variant="text"
        color="secondary"
        size="icon"
        onclick={workspace.toggleRightSidebar}
        aria-label={workspace.rightSidebarOpen ? 'Collapse page panel' : 'Expand page panel'}
        data-testid="toggle-right-sidebar"
        class="hidden size-8 shrink-0 text-muted-foreground hover:text-foreground lg:inline-flex"
      >
        <RightIcon class="size-[18px]" aria-hidden="true" />
      </Button>
    {/if}
  </div>
</header>
