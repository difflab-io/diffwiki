<script lang="ts">
  import { SidebarProvider } from '@cloudvoyant/helical-svelte';
  import NavTree from '../src/nav-tree/NavTree.svelte';
  import type { NavTreeProps } from '../src/nav-tree/types';

  let props: NavTreeProps = $props();
</script>

<SidebarProvider>
  <NavTree {...props} />
</SidebarProvider>
