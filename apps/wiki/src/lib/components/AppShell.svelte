<script lang="ts">
  import type { Snippet } from 'svelte';
  import { SidebarInset, SidebarProvider } from '@cloudvoyant/helical-svelte';
  import { IS_STATIC } from '$lib/data-source';
  import { workspace } from '$lib/page-workspace.svelte';
  import type { SiteConfig, WikiTree } from '$lib/types';
  import AppSidebar from './AppSidebar.svelte';
  import RightSidebar from './RightSidebar.svelte';
  import SiteFooter from './SiteFooter.svelte';
  import TopNav from './TopNav.svelte';

  let { tree, site, children }: { tree: WikiTree[]; site?: SiteConfig; children: Snippet } = $props();
</script>

<SidebarProvider defaultOpen>
  <AppSidebar {tree} {site} />
  <SidebarInset class="min-w-0">
    <TopNav {tree} />
    <div class="relative flex min-h-[calc(100svh-var(--nav-h))] flex-col">
      <div class="flex flex-1 flex-col">
        {@render children()}
      </div>
      <SiteFooter copyright={site?.copyright} />
      {#if !IS_STATIC && workspace.doc !== null && workspace.rightSidebarOpen}
        <RightSidebar />
      {/if}
    </div>
  </SidebarInset>
</SidebarProvider>
