<script lang="ts">
  import { Check, ChevronDown, GitBranch } from 'lucide-svelte';
  import {
    Select,
    SelectContent,
    SelectIndicator,
    SelectItem,
    SelectItemIndicator,
    SelectItemText,
    SelectTrigger,
    SelectValue,
  } from '@cloudvoyant/helical-svelte';
  import { lensFromKey, lensKey, workspace } from '$lib/page-workspace.svelte';

  interface LensItem {
    value: string;
    label: string;
    testid: 'lens-published' | 'lens-personal' | 'lens-learning';
    topic?: string;
    hint?: string;
  }

  const drafts = $derived(workspace.drafts);
  const slug = $derived(workspace.slug ?? '');
  const activeLens = $derived(workspace.activeLens);

  const items = $derived.by<LensItem[]>(() => {
    if (!drafts) return [];
    const out: LensItem[] = [
      { value: 'published', label: 'Published', testid: 'lens-published', hint: drafts.baseBranch },
    ];
    const personalActive = activeLens !== 'published' && activeLens.scope === 'personal';
    if (drafts.personal.changedSlugs.includes(slug) || personalActive) {
      out.push({ value: 'personal', label: 'Personal draft', testid: 'lens-personal', hint: drafts.personal.branch });
    }
    for (const pr of drafts.learning.filter((p) => p.changedSlugs.includes(slug))) {
      out.push({
        value: lensKey(pr.prNumber ? { scope: 'pr', prNumber: pr.prNumber } : { scope: 'learning', topic: pr.topic }),
        label: `Learning: ${pr.topic}`,
        testid: 'lens-learning',
        topic: pr.topic,
        hint: pr.prNumber ? `#${pr.prNumber}` : pr.branch,
      });
    }
    const current = lensKey(activeLens);
    if (!out.some((i) => i.value === current) && activeLens !== 'published') {
      const label =
        activeLens.scope === 'learning'
          ? `Learning: ${activeLens.topic}`
          : activeLens.scope === 'pr'
            ? `Learning PR #${activeLens.prNumber}`
            : activeLens.scope === 'branch'
              ? `Branch: ${activeLens.branch}`
              : 'Personal draft';
      out.push({
        value: current,
        label,
        testid: activeLens.scope === 'personal' ? 'lens-personal' : 'lens-learning',
        topic: activeLens.scope === 'learning' ? activeLens.topic : undefined,
      });
    }
    return out;
  });

  const visible = $derived(items.length > 1 || activeLens !== 'published' || workspace.activeRev !== null);

  function onValueChange(details: { value: string[] }): void {
    const next = details.value[0];
    if (next) workspace.selectLens(lensFromKey(next));
  }
</script>

{#if drafts && visible}
  <div class="flex items-center" data-testid="draft-lens-bar">
    <Select {items} value={[lensKey(activeLens)]} size="sm" {onValueChange} class="w-auto min-w-0">
      <SelectTrigger
        aria-label="Select version"
        data-testid="draft-lens-trigger"
        class="h-7 w-auto min-w-0 gap-1.5 rounded-sm border-0 bg-transparent px-2 text-xs font-medium text-foreground shadow-none hover:bg-accent hover:text-accent-foreground"
      >
        <GitBranch class="size-3.5 text-muted-foreground" aria-hidden="true" />
        <SelectValue placeholder="Published" />
        <SelectIndicator>
          <ChevronDown class="size-3.5 text-muted-foreground" aria-hidden="true" />
        </SelectIndicator>
      </SelectTrigger>
      <SelectContent class="min-w-56">
        {#each items as item (item.value)}
          <SelectItem {item} class="justify-between gap-3" data-testid={item.testid} data-topic={item.topic}>
            <SelectItemText class="truncate">{item.label}</SelectItemText>
            {#if item.hint}
              <span class="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">{item.hint}</span>
            {/if}
            <SelectItemIndicator>
              <Check class="size-3.5" aria-hidden="true" />
            </SelectItemIndicator>
          </SelectItem>
        {/each}
      </SelectContent>
    </Select>
  </div>
{/if}
