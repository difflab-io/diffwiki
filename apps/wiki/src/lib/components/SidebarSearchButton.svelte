<script lang="ts">
  import { goto } from '$app/navigation';
  import { Search } from 'lucide-svelte';
  import { withBase } from '$lib/paths';
  import { cn } from '$lib/utils';

  let { class: className }: { class?: string } = $props();

  let isMac = $state(false);

  $effect(() => {
    isMac = /mac|iphone|ipad|ipod/i.test(navigator.userAgent);
  });

  function handleClick() {
    void goto(withBase('/search'));
  }
</script>

<button
  type="button"
  onclick={handleClick}
  aria-label="Search"
  class={cn(
    'flex w-full items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring',
    className,
  )}
>
  <Search class="size-4 shrink-0" aria-hidden="true" />
  <span class="flex-1 text-left">Search</span>
  <kbd
    class="pointer-events-none hidden items-center rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground select-none sm:flex"
  >
    {isMac ? '⌘K' : 'Ctrl K'}
  </kbd>
</button>
