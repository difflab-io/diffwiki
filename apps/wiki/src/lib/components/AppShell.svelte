<script lang="ts">
  import type { Snippet } from 'svelte';
  import { SidebarInset, SidebarProvider } from '@cloudvoyant/helical-svelte';
  import type { CollectionTree, SiteConfig } from '$lib/types';
  import AppSidebar from './AppSidebar.svelte';
  import SiteFooter from './SiteFooter.svelte';
  import TopNav from './TopNav.svelte';

  let { tree, site, children }: { tree: CollectionTree[]; site?: SiteConfig; children: Snippet } = $props();
</script>

<SidebarProvider defaultOpen>
  <AppSidebar {tree} {site} />
  <SidebarInset class="min-w-0">
    <TopNav {tree} />
    <div class="flex min-h-[calc(100svh-var(--nav-h))] flex-col">
      <div class="flex flex-1 flex-col">
        {@render children()}
      </div>
      <SiteFooter copyright={site?.copyright} />
    </div>
  </SidebarInset>
</SidebarProvider>
