<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let { children, aside }: { children: Snippet; aside?: Snippet } = $props();
</script>

<div
  class={cn(
    'w-full px-4 py-8 sm:px-6 md:py-10 lg:px-8',
    'min-[84rem]:grid min-[84rem]:grid-cols-[1fr_minmax(0,var(--content-max))_1fr] min-[84rem]:items-start min-[84rem]:gap-x-10',
  )}
>
  <div aria-hidden="true" class="hidden min-[84rem]:block"></div>

  <div class="mx-auto w-full min-w-0 max-w-[var(--content-max)] min-[84rem]:mx-0">
    {@render children()}
  </div>

  <div class="hidden min-[84rem]:block">
    {#if aside}
      <aside class="sticky top-[calc(var(--nav-h)+1.5rem)] self-start" style="width: var(--toc-w)">
        {@render aside()}
      </aside>
    {/if}
  </div>
</div>
