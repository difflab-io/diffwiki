<script lang="ts">
  import { SidebarMenu } from '@cloudvoyant/helical-svelte';
  import { cn } from '@cloudvoyant/helical-ui';
  import NavTreeRow from './NavTreeRow.svelte';
  import { navTreeStyles } from './styles';
  import type { NavTreeProps } from './types';

  let { nodes, link, badge, trailing, expandedIds, onToggleExpand, class: className }: NavTreeProps = $props();
</script>

{#if nodes.length > 0}
  <SidebarMenu class={cn(navTreeStyles.menu, className)}>
    {#each nodes as node (node.id)}
      <NavTreeRow {node} depth={0} {link} {badge} {trailing} {expandedIds} {onToggleExpand} />
    {/each}
  </SidebarMenu>
{/if}
