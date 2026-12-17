<script lang="ts">
  import { Lock, Shield } from 'lucide-svelte';
  import { cn } from '$lib/utils';
  import type { Audience } from '$lib/types';

  const META = {
    private: {
      Icon: Lock,
      label: 'Private',
      hint: 'Private — never published to the static site',
    },
    system: {
      Icon: Shield,
      label: 'System',
      hint: 'System — diffwiki-internal; hidden unless showSystem is enabled',
    },
  } as const;

  let { audience, class: className }: { audience?: Audience; class?: string } = $props();

  const meta = $derived(audience === 'private' || audience === 'system' ? META[audience] : null);
</script>

{#if meta}
  {@const Icon = meta.Icon}
  <span
    role="img"
    aria-label={meta.label}
    title={meta.hint}
    class={cn('ml-1.5 inline-flex shrink-0 items-center text-muted-foreground/70', className)}
  >
    <Icon class="size-3" aria-hidden="true" />
  </span>
{/if}
