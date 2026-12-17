<script lang="ts">
  import { Badge } from '@cloudvoyant/helical-svelte';
  import { cn } from '$lib/utils';

  let { variant = 'label', class: className }: { variant?: 'label' | 'dot'; class?: string } = $props();
</script>

{#if variant === 'dot'}
  <span
    role="img"
    aria-label="Draft"
    title="Draft — not yet published"
    class={cn('inline-block size-1.5 shrink-0 rounded-full bg-info', className)}
  ></span>
{:else}
  <Badge
    variant="subtle"
    color="info"
    size="sm"
    title="Draft — not yet published"
    class={cn('shrink-0 font-semibold no-underline hover:no-underline', className)}
  >
    Draft
  </Badge>
{/if}
