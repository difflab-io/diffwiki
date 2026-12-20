<script lang="ts">
  import { ArrowDown, GitBranch, Lock } from 'lucide-svelte';

  let { branch, behind, writable = true }: { branch?: string; behind?: number; writable?: boolean } = $props();
</script>

<span class="ml-1.5 inline-flex shrink-0 items-center gap-1 text-[0.6875rem] font-normal text-muted-foreground">
  {#if !writable}
    <span class="inline-flex items-center" title="Read-only wiki" data-testid="sidebar-readonly">
      <Lock class="size-3" aria-hidden="true" />
      <span class="sr-only">Read-only</span>
    </span>
  {/if}
  {#if branch}
    <span class="inline-flex items-center gap-0.5" title={`branch: ${branch}`}>
      <GitBranch class="size-3" aria-hidden="true" />
      {branch}
    </span>
  {/if}
  {#if behind !== undefined && behind > 0}
    <span class="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-500" title={`${behind} behind remote`}>
      <ArrowDown class="size-3" aria-hidden="true" />
      {behind}
    </span>
  {/if}
</span>
