<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { X } from 'lucide-svelte';
  import type { Snippet } from 'svelte';
  import { withBase } from '$lib/paths';
  import { cn } from '$lib/utils';

  interface Props {
    class?: string;
    placeholder?: string;
    autoFocus?: boolean;
    shortcut?: boolean;
    leading?: Snippet;
  }

  let { class: className, placeholder = 'Search', autoFocus = false, shortcut = false, leading }: Props = $props();

  const urlQuery = $derived(page.url.searchParams.get('q') ?? '');
  const initialQuery = page.url.searchParams.get('q') ?? '';
  let lastUrlQuery = initialQuery;
  let value = $state(initialQuery);
  let isMac = $state(true);
  let inputEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (urlQuery !== lastUrlQuery) {
      lastUrlQuery = urlQuery;
      value = urlQuery;
    }
  });

  $effect(() => {
    if (autoFocus && inputEl) {
      inputEl.focus();
    }
  });

  $effect(() => {
    if (!shortcut) return;
    isMac = /mac|iphone|ipad|ipod/i.test(navigator.userAgent);
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputEl?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const formValue = inputEl?.value ?? value;
    const q = formValue.trim();
    if (!q) return;
    value = q;
    const next = new URLSearchParams();
    next.set('q', q);
    const w = page.url.searchParams.get('w');
    const prefix = page.url.searchParams.get('prefix');
    const engine = page.url.searchParams.get('engine');
    const type = page.url.searchParams.get('type');
    if (w) next.set('w', w);
    if (prefix) next.set('prefix', prefix);
    if (engine) next.set('engine', engine);
    if (type) next.set('type', type);
    void goto(`${withBase('/search')}?${next.toString()}`);
  }
</script>

{#snippet clearButton()}
  {#if value}
    <button
      type="button"
      aria-label="Clear search"
      onclick={() => (value = '')}
      class="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
    >
      <X class="size-3.5" aria-hidden="true" />
    </button>
  {:else if shortcut}
    <kbd
      class="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 items-center rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground select-none sm:flex"
    >
      {isMac ? '⌘K' : 'Ctrl K'}
    </kbd>
  {/if}
{/snippet}

{#if leading}
  <form onsubmit={submit} action={withBase('/search')} method="get" role="search" class={cn('relative', className)}>
    <div
      class={cn(
        'flex w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 text-sm focus-within:ring-2 focus-within:ring-ring',
        value ? 'pr-8' : shortcut ? 'pr-14' : '',
      )}
    >
      {@render leading()}
      <input
        bind:this={inputEl}
        type="search"
        name="q"
        bind:value
        {placeholder}
        aria-label="Search"
        class={cn(
          'min-w-24 flex-1 border-0 bg-transparent px-1 py-0.5 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-0',
          '[&::-webkit-search-cancel-button]:appearance-none',
        )}
      />
    </div>
    {@render clearButton()}
  </form>
{:else}
  <form onsubmit={submit} action={withBase('/search')} method="get" role="search" class="relative">
    <input
      bind:this={inputEl}
      type="search"
      name="q"
      bind:value
      {placeholder}
      aria-label="Search"
      class={cn(
        'w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring',
        '[&::-webkit-search-cancel-button]:appearance-none',
        value ? 'pr-8' : shortcut ? 'pr-14' : '',
        className,
      )}
    />
    {@render clearButton()}
  </form>
{/if}
