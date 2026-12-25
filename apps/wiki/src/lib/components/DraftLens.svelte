<script lang="ts">
  import { Badge, Button } from '@cloudvoyant/helical-svelte';
  import type { DraftListResult, DraftSelector } from '$lib/types';

  let {
    drafts,
    slug,
    activeLens,
    onSelectLens,
  }: {
    drafts: DraftListResult | null;
    slug: string;
    activeLens: 'published' | DraftSelector;
    onSelectLens: (lens: 'published' | DraftSelector) => void;
  } = $props();

  const matchingLearning = $derived(drafts ? drafts.learning.filter((pr) => pr.changedSlugs.includes(slug)) : []);
  const hasPersonalDraft = $derived(Boolean(drafts?.personal.changedSlugs.includes(slug)));
  const pageOverlaps = $derived(drafts ? drafts.overlaps.filter((o) => o.slug === slug) : []);
  const personalOutOfDate = $derived(Boolean(drafts?.personal.outOfDate));

  function isSelected(lens: 'published' | DraftSelector): boolean {
    if (lens === 'published') return activeLens === 'published';
    if (activeLens === 'published') return false;
    if (lens.scope !== activeLens.scope) return false;
    if (lens.scope === 'learning' && activeLens.scope === 'learning') return lens.topic === activeLens.topic;
    if (lens.scope === 'pr' && activeLens.scope === 'pr') return lens.prNumber === activeLens.prNumber;
    if (lens.scope === 'branch' && activeLens.scope === 'branch') return lens.branch === activeLens.branch;
    return true;
  }
</script>

{#if drafts && (hasPersonalDraft || matchingLearning.length > 0 || activeLens !== 'published' || personalOutOfDate)}
  <div class="mb-4 flex flex-col gap-2" data-testid="draft-lens-bar">
    <div class="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
      <span class="font-medium text-muted-foreground">View:</span>
      <Button
        variant={isSelected('published') ? 'solid' : 'outline'}
        size="sm"
        onclick={() => onSelectLens('published')}
        data-testid="lens-published"
      >
        Published ({drafts.baseBranch})
      </Button>

      {#if hasPersonalDraft || (activeLens !== 'published' && activeLens.scope === 'personal')}
        <Button
          variant={isSelected({ scope: 'personal' }) ? 'solid' : 'outline'}
          size="sm"
          onclick={() => onSelectLens({ scope: 'personal' })}
          data-testid="lens-personal"
        >
          Personal ({drafts.personal.branch})
        </Button>
      {/if}

      {#each matchingLearning as pr (pr.branch)}
        {@const selector: DraftSelector = pr.prNumber
          ? { scope: 'pr', prNumber: pr.prNumber }
          : { scope: 'learning', topic: pr.topic }}
        <Button
          variant={isSelected(selector) ? 'solid' : 'outline'}
          size="sm"
          onclick={() => onSelectLens(selector)}
          data-testid="lens-learning"
          data-topic={pr.topic}
        >
          Learning: {pr.topic}
          {#if pr.prNumber}
            <Badge variant="outline" class="ml-1 px-1 py-0 text-[10px]">#{pr.prNumber}</Badge>
          {/if}
        </Button>
      {/each}
    </div>

    {#if personalOutOfDate}
      <div
        class="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        role="status"
        data-testid="personal-out-of-date-banner"
      >
        Your personal branch <code>{drafts.personal.branch}</code> is behind <code>{drafts.baseBranch}</code>. Run
        <code>diffwiki pull</code> to rebase.
      </div>
    {/if}

    {#if pageOverlaps.length > 0}
      <div
        class="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        role="status"
        data-testid="draft-overlap-banner"
      >
        This page has overlapping drafts across: {pageOverlaps[0].branches.join(', ')}. Select the exact draft lens
        above before editing or publishing.
      </div>
    {/if}
  </div>
{/if}
