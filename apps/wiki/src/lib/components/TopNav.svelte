<script lang="ts">
  import { PanelLeftClose, PanelLeftOpen } from 'lucide-svelte';
  import { Button, useSidebar } from '@cloudvoyant/helical-svelte';
  import Breadcrumbs from './Breadcrumbs.svelte';
  import PageStatusIndicator from './PageStatusIndicator.svelte';
  import { cn } from '$lib/utils';
  import type { WikiTree } from '$lib/types';

  let { tree }: { tree: WikiTree[] } = $props();

  const sidebar = useSidebar();
  const isOpen = $derived(sidebar.isMobile ? sidebar.openMobile : sidebar.state === 'expanded');
  const Icon = $derived(isOpen ? PanelLeftClose : PanelLeftOpen);
</script>

<header
  class={cn(
    'sticky top-0 z-30 flex h-[var(--nav-h)] items-center gap-3 border-b bg-background px-2.5 pr-5 transition-[padding-left] duration-200 ease-linear',
    isOpen && 'min-[84rem]:pl-[calc(var(--sidebar-width)+0.625rem)]',
  )}
>
  <Button
    variant="text"
    color="secondary"
    size="icon"
    onclick={sidebar.toggleSidebar}
    aria-label={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
    class="-ml-1 size-9 shrink-0 text-muted-foreground hover:text-foreground"
  >
    <Icon class="size-5" aria-hidden="true" />
    <span class="sr-only">Toggle sidebar</span>
  </Button>
  <div class="hidden min-w-0 flex-1 md:flex">
    <Breadcrumbs {tree} />
  </div>
  <div class="ml-auto flex shrink-0 items-center md:ml-0">
    <PageStatusIndicator {tree} />
  </div>
</header>
