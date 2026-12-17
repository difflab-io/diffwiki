<script lang="ts">
  import { ChevronRight } from 'lucide-svelte';
  import { cn } from '@cloudvoyant/helical-ui';
  import { breadcrumbsStyles } from './styles';
  import type { BreadcrumbsProps } from './types';

  let { items, link, class: className }: BreadcrumbsProps = $props();
</script>

{#if items.length > 0}
  <nav aria-label="Breadcrumb" class={cn(breadcrumbsStyles.nav, className)}>
    {#each items as item, i (`${i}-${item.label}`)}
      {@const isLast = i === items.length - 1}
      {@const isLink = !isLast && Boolean(item.href)}
      {#if i > 0}
        <ChevronRight class={breadcrumbsStyles.separator} aria-hidden="true" />
      {/if}
      {#if isLink && item.href}
        {#if link}
          {@render link({ href: item.href, class: breadcrumbsStyles.link, label: item.label })}
        {:else}
          <a href={item.href} class={breadcrumbsStyles.link}>
            {item.label}
          </a>
        {/if}
      {:else}
        <span
          class={cn(breadcrumbsStyles.label, isLast && breadcrumbsStyles.current)}
          aria-current={isLast ? 'page' : undefined}
        >
          {item.label}
        </span>
      {/if}
    {/each}
  </nav>
{/if}
