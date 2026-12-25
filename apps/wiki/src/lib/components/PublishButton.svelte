<script lang="ts">
  import { Button } from '@cloudvoyant/helical-svelte';
  import { publishDraftPage } from '$lib/data-source';
  import type { DraftSelector, PublishPageResult } from '$lib/types';

  let {
    wiki,
    slug,
    selector,
    disabled = false,
    onPublished,
  }: {
    wiki: string;
    slug: string;
    selector: DraftSelector;
    disabled?: boolean;
    onPublished: (result: PublishPageResult) => void | Promise<void>;
  } = $props();

  let publishing = $state(false);
  let error = $state<string | null>(null);

  async function handlePublish(): Promise<void> {
    if (publishing || disabled) return;
    publishing = true;
    error = null;
    try {
      const result = await publishDraftPage(wiki, slug, { selector });
      await onPublished(result);
    } catch (err: unknown) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      publishing = false;
    }
  }
</script>

<div class="inline-flex flex-col items-end gap-1">
  <Button
    variant="solid"
    size="sm"
    disabled={disabled || publishing}
    onclick={handlePublish}
    data-testid="publish-page-button"
  >
    {publishing ? 'Publishing…' : 'Publish Page'}
  </Button>
  {#if error}
    <span class="text-xs text-destructive" role="alert" data-testid="publish-error">{error}</span>
  {/if}
</div>
