<script lang="ts">
  import { FileText, Folder } from 'lucide-svelte';
  import { withBase } from '$lib/paths';
  import type { ListingEntry } from '$lib/types';

  let { title, entries }: { title: string; entries: ListingEntry[] } = $props();
</script>

<div>
  <h1 class="mb-6 text-3xl font-bold tracking-tight">{title}</h1>

  {#if entries.length === 0}
    <p class="text-sm text-muted-foreground">This collection is empty.</p>
  {:else}
    <ul class="grid gap-2 sm:grid-cols-2">
      {#each entries as entry (entry.path)}
        <li>
          <a
            href={withBase(entry.path)}
            class="flex items-center gap-2.5 rounded-lg border border-border bg-background p-3 transition-colors hover:bg-muted"
          >
            {#if entry.isDir}
              <Folder class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {:else}
              <FileText class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {/if}
            <span class="truncate text-sm font-medium">{entry.title}</span>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</div>
