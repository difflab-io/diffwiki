<script lang="ts">
  import { Page, PageGutter } from '@cloudvoyant/helical-svelte';
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let { children, aside }: { children: Snippet; aside?: Snippet } = $props();
</script>

<Page
  class={cn(
    'block min-h-0 w-full px-4 py-8 sm:px-6 md:py-10 lg:px-8',
    'min-[84rem]:grid min-[84rem]:py-0 grid-cols-[minmax(var(--toc-w),1fr)_minmax(0,var(--content-max))_minmax(var(--toc-w),1fr)] grid-rows-[auto] [grid-template-areas:"left_content_right"] min-[84rem]:gap-x-10',
  )}
>
  <div aria-hidden="true" class="hidden min-[84rem]:block [grid-area:left]"></div>

  <div class="mx-auto w-full min-w-0 max-w-[var(--content-max)] min-[84rem]:mx-0 min-[84rem]:py-10 [grid-area:content]">
    {@render children()}
  </div>

  {#if aside}
    <PageGutter
      side="right"
      class="hidden min-[84rem]:block ml-auto top-[var(--nav-h)] h-auto max-h-[calc(100svh-var(--nav-h))] w-[var(--toc-w)] overflow-auto overflow-x-hidden p-0 md:w-[var(--toc-w)] md:p-0 lg:w-[var(--toc-w)] lg:p-0 min-[84rem]:py-10"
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
