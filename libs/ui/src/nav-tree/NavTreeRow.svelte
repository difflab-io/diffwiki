<script lang="ts">
  import { ChevronRight } from 'lucide-svelte';
  import { SidebarMenuItem, SidebarMenuSub } from '@cloudvoyant/helical-svelte';
  import { cn } from '@cloudvoyant/helical-ui';
  import type { Snippet } from 'svelte';
  import NavTreeRow from './NavTreeRow.svelte';
  import { navTreeStyles } from './styles';
  import type { NavTreeLinkProps, NavTreeNode } from './types';

  const BASE_PL_REM = 0.5;
  const INDENT_REM = 0.75;
  const CARET_REM = 1.125;

  interface Props {
    node: NavTreeNode;
    depth: number;
    link?: Snippet<[NavTreeLinkProps]>;
    badge?: Snippet<[NavTreeNode]>;
    trailing?: Snippet<[NavTreeNode]>;
    expandedIds?: ReadonlySet<string>;
    onToggleExpand?: (id: string, open: boolean) => void;
  }

  let { node, depth, link, badge, trailing, expandedIds, onToggleExpand }: Props = $props();

  let uncontrolledOpen = $state(false);
  const isBranch = $derived(Array.isArray(node.children) && (node.children.length > 0 || !node.href));
  const isControlled = $derived(expandedIds !== undefined);
  const open = $derived(isControlled ? Boolean(expandedIds?.has(node.id)) : uncontrolledOpen);
  const leafStyle = $derived(`padding-left: ${BASE_PL_REM + depth * INDENT_REM + CARET_REM}rem`);
  const toggleStyle = $derived(`margin-left: ${BASE_PL_REM + depth * INDENT_REM}rem`);

  function setOpen(next: boolean) {
    if (!isControlled) uncontrolledOpen = next;
    onToggleExpand?.(node.id, next);
  }
</script>

{#snippet rowContent()}
  <span class={navTreeStyles.labelWrap}>
    <span class={navTreeStyles.label}>{node.label}</span>
    {#if node.badge}
      {@render node.badge()}
    {:else if badge}
      {@render badge(node)}
    {/if}
  </span>
  {#if node.trailing}
    {@render node.trailing()}
  {:else if trailing}
    {@render trailing(node)}
  {/if}
{/snippet}

{#if isBranch}
  <SidebarMenuItem>
    <div class={navTreeStyles.row}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={open ? 'Collapse' : 'Expand'}
        onclick={() => setOpen(!open)}
        class={navTreeStyles.toggle}
        style={toggleStyle}
      >
        <ChevronRight aria-hidden="true" class={cn(navTreeStyles.caret, open && navTreeStyles.caretOpen)} />
      </button>
      {#if link}
        {@render link({
          node,
          href: node.href ?? '/',
          class: navTreeStyles.link,
          onclick: () => setOpen(true),
          content: rowContent,
        })}
      {:else}
        <a href={node.href ?? '/'} class={navTreeStyles.link} onclick={() => setOpen(true)}>
          {@render rowContent()}
        </a>
      {/if}
    </div>
    {#if open}
      <SidebarMenuSub class={navTreeStyles.sub}>
        {#each node.children ?? [] as child (child.id)}
          <NavTreeRow node={child} depth={depth + 1} {link} {badge} {trailing} {expandedIds} {onToggleExpand} />
        {/each}
      </SidebarMenuSub>
    {/if}
  </SidebarMenuItem>
{:else}
  <SidebarMenuItem>
    <div class={navTreeStyles.row}>
      {#if link}
        {@render link({
          node,
          href: node.href ?? '/',
          class: navTreeStyles.link,
          style: leafStyle,
          content: rowContent,
        })}
      {:else}
        <a href={node.href ?? '/'} class={navTreeStyles.link} style={leafStyle}>
          {@render rowContent()}
        </a>
      {/if}
    </div>
  </SidebarMenuItem>
{/if}
