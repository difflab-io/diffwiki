<script lang="ts">
  import { Page, PageGutter } from '@cloudvoyant/helical-svelte';
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let { children, aside }: { children: Snippet; aside?: Snippet } = $props();
</script>

<Page
  class={cn(
    'block min-h-0 w-full px-4 py-8 sm:px-6 md:py-10 lg:px-8',
    'min-[84rem]:grid grid-rows-[auto] [grid-template-areas:"left_content_right"] min-[84rem]:gap-x-10',
    aside
      ? 'grid-cols-[1fr_minmax(0,var(--content-max))_minmax(var(--toc-w),1fr)]'
      : 'grid-cols-[1fr_minmax(0,var(--content-max))_1fr]',
  )}
>
  <div aria-hidden="true" class="hidden min-[84rem]:block [grid-area:left]"></div>

  <div class="mx-auto w-full min-w-0 max-w-[var(--content-max)] min-[84rem]:mx-0 [grid-area:content]">
    {@render children()}
  </div>

  {#if aside}
    <PageGutter
      side="right"
      class="hidden min-[84rem]:block top-[calc(var(--nav-h)+1.5rem)] h-auto max-h-[calc(100svh-var(--nav-h)-2.5rem)] w-[var(--toc-w)] overflow-auto overflow-x-hidden p-0 md:w-[var(--toc-w)] md:p-0 lg:w-[var(--toc-w)] lg:p-0"
      contentClass="flex h-auto"
    >
      <aside aria-label="Page context">
        {@render aside()}
      </aside>
    </PageGutter>
  {:else}
    <div aria-hidden="true" class="hidden min-[84rem]:block [grid-area:right]"></div>
  {/if}
</Page>
