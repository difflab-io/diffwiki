<script lang="ts">
  import { Globe, Lock, Shield } from 'lucide-svelte';
  import { Badge } from '@cloudvoyant/helical-svelte';
  import { cn } from '$lib/utils';
  import type { Audience } from '$lib/types';

  const META = {
    public: { Icon: Globe, label: 'Public', hint: 'Public — published to the static site', color: 'success' },
    private: {
      Icon: Lock,
      label: 'Private',
      hint: 'Private — never published to the static site',
      color: 'secondary',
    },
    system: {
      Icon: Shield,
      label: 'System',
      hint: 'System — diffwiki-internal; hidden unless showSystem is enabled',
      color: 'warn',
    },
  } as const;

  let { audience = 'public', class: className }: { audience?: Audience; class?: string } = $props();

  const meta = $derived(META[audience] ?? META.public);
  const Icon = $derived(meta.Icon);
</script>

<Badge variant="subtle" color={meta.color} size="sm" title={meta.hint} class={cn('gap-1', className)}>
  <Icon class="size-3 shrink-0" aria-hidden="true" />
  {meta.label}
</Badge>
