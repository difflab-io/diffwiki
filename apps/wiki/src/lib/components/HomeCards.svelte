<script lang="ts">
  import {
    Boxes,
    BookOpen,
    Code,
    Compass,
    Database,
    FileText,
    GitBranch,
    Map as MapIcon,
    Rocket,
    Search,
    Sparkles,
    Terminal,
  } from 'lucide-svelte';
  import { withBase } from '$lib/paths';
  import type { HomeCard } from '$lib/types';

  const ICONS: Record<string, typeof Rocket> = {
    rocket: Rocket,
    'book-open': BookOpen,
    code: Code,
    compass: Compass,
    search: Search,
    'git-branch': GitBranch,
    sparkles: Sparkles,
    'file-text': FileText,
    boxes: Boxes,
    database: Database,
    terminal: Terminal,
    map: MapIcon,
  };

  let { cards }: { cards: HomeCard[] } = $props();
</script>

{#if cards.length > 0}
  <div class="grid w-full max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
    {#each cards as card (card.link)}
      {@const Icon = card.icon ? ICONS[card.icon] : undefined}
      <a
        href={withBase(card.link)}
        class="group flex items-start gap-3 rounded-xl border border-border bg-background p-4 text-left shadow-sm transition-colors hover:border-primary/50 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {#if Icon}
          <span
            class="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground transition-colors group-hover:border-primary/40 group-hover:text-primary"
          >
            <Icon class="size-5" aria-hidden="true" />
          </span>
        {/if}
        <span class="min-w-0">
          <span class="block font-semibold text-foreground">{card.title}</span>
          {#if card.subtitle}
            <span class="mt-0.5 block text-sm text-muted-foreground">{card.subtitle}</span>
          {/if}
        </span>
      </a>
    {/each}
  </div>
{/if}
