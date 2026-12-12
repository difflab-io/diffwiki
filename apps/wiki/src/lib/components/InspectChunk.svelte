<script lang="ts">
  import { ScanText } from 'lucide-svelte';
  import { Popover, PopoverContent, PopoverTrigger } from '@cloudvoyant/helical-svelte';
  import type { SearchResultItem } from '$lib/types';

  let { result, engineLabel }: { result: SearchResultItem; engineLabel: string } = $props();
</script>

{#if result.rawChunk}
  <Popover positioning={{ placement: 'bottom-end' }}>
    <PopoverTrigger
      aria-label="Inspect matched chunk"
      title="Inspect matched chunk"
      data-testid="inspect-chunk"
      class="rounded p-1 text-muted-foreground/60 hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ScanText class="size-4" aria-hidden="true" />
    </PopoverTrigger>
    <PopoverContent class="w-96 max-w-[90vw]">
      <div class="mb-2 flex items-baseline justify-between gap-2 border-b border-border pb-2">
        <span class="truncate text-sm font-medium text-foreground">{result.title}</span>
        <span class="shrink-0 font-mono text-xs text-muted-foreground">
          {engineLabel}{typeof result.score === 'number' ? ` · ${result.score.toFixed(2)}` : ''}
        </span>
      </div>
      <p class="mb-2 font-mono text-xs text-muted-foreground">
        source: {result.coll}/{result.slug}{typeof result.line === 'number' ? ` · L${result.line}` : ''}
      </p>
      <p class="mb-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground/70 uppercase">
        Raw chunk (verbatim)
      </p>
      <pre
        class="mb-3 max-h-64 overflow-auto rounded bg-muted p-2 font-mono text-xs whitespace-pre-wrap text-foreground">
{result.rawChunk}</pre>
      {#if result.snippetFromBody}
        <p class="mb-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground/70 uppercase">
          Displayed snippet — body preview
        </p>
        <p class="mb-1 text-xs text-muted-foreground/80">
          qmd matched this doc on its title/frontmatter, so the chunk above is metadata. The row shows the
          document&rsquo;s opening body instead (not derived from the chunk).
        </p>
        <p class="text-sm text-muted-foreground">{result.snippet ?? '—'}</p>
      {:else}
        <p class="mb-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground/70 uppercase">
          Cleaned chunk (full)
        </p>
        <p class="max-h-48 overflow-auto text-sm text-muted-foreground">
          {result.cleanedChunk ?? result.snippet ?? '—'}
        </p>
      {/if}
    </PopoverContent>
  </Popover>
{/if}
