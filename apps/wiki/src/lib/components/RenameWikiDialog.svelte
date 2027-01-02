<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { Pencil, X } from 'lucide-svelte';
  import {
    Button,
    Dialog,
    DialogBackdrop,
    DialogContent,
    DialogDescription,
    DialogDismiss,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
  } from '@cloudvoyant/helical-svelte';
  import { updateWikiTitle } from '$lib/data-source';
  import type { WikiInfo } from '$lib/types';

  let {
    wiki,
    variant = 'sidebar',
  }: {
    wiki: WikiInfo;
    variant?: 'sidebar' | 'pill';
  } = $props();

  let open = $state(false);
  let titleInput = $state('');
  let syncConfig = $state(false);
  let saving = $state(false);
  let saveError = $state<string | null>(null);

  const currentTitle = $derived(wiki.title ?? wiki.slug);

  function handleOpenChange(details: { open: boolean }) {
    open = details.open;
    if (details.open) {
      titleInput = currentTitle;
      syncConfig = false;
      saveError = null;
    } else {
      saveError = null;
    }
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    const trimmed = titleInput.trim();
    if (!trimmed || saving) return;
    saving = true;
    saveError = null;
    try {
      await updateWikiTitle(wiki.slug, trimmed, { syncConfig: wiki.writable ? syncConfig : false });
      open = false;
      await invalidateAll();
    } catch (err) {
      saveError = err instanceof Error ? err.message : String(err);
    } finally {
      saving = false;
    }
  }
</script>

<Dialog bind:open onOpenChange={handleOpenChange}>
  <DialogTrigger>
    {#snippet asChild(triggerProps)}
      {#if variant === 'pill'}
        <button
          {...triggerProps()}
          type="button"
          data-testid={`rename-wiki-pill-${wiki.slug}`}
          aria-label={`Rename ${currentTitle}`}
          title={`Rename ${currentTitle}`}
          class="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted-foreground/15 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Pencil class="size-3" aria-hidden="true" />
        </button>
      {:else}
        <button
          {...triggerProps()}
          type="button"
          data-testid="sidebar-rename-wiki-button"
          aria-label={`Rename ${currentTitle}`}
          title={`Rename ${currentTitle}`}
          class="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Pencil class="size-3.5" aria-hidden="true" />
        </button>
      {/if}
    {/snippet}
  </DialogTrigger>
  <DialogBackdrop />
  <DialogContent class="max-w-md">
    <DialogHeader class="flex-row items-center justify-between">
      <DialogTitle class="flex items-center gap-2">
        <Pencil class="size-4" aria-hidden="true" />
        Rename wiki
      </DialogTitle>
      <DialogDismiss aria-label="Close dialog">
        <X class="size-4" aria-hidden="true" />
      </DialogDismiss>
    </DialogHeader>

    <DialogDescription class="text-xs text-muted-foreground">
      Update the display name for <code class="rounded bg-muted px-1 py-0.5 font-mono">{wiki.slug}</code>. Its URL slug
      and Git path stay unchanged.
    </DialogDescription>

    {#if open}
      <form
        onsubmit={handleSubmit}
        data-testid="rename-wiki-form"
        data-wiki={wiki.slug}
        class="mt-2 flex flex-col gap-4"
      >
        <div class="flex flex-col gap-2">
          <label for={`wiki-title-${variant}-${wiki.slug}`} class="text-xs font-medium text-foreground">
            Display name
          </label>
          <input
            id={`wiki-title-${variant}-${wiki.slug}`}
            type="text"
            name="wiki-title"
            bind:value={titleInput}
            disabled={saving}
            placeholder={wiki.slug}
            aria-label="Wiki display name"
            class="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          />
          {#if wiki.writable}
            <label class="mt-1 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none">
              <input
                type="checkbox"
                bind:checked={syncConfig}
                disabled={saving}
                class="size-3.5 rounded border-border accent-primary"
              />
              <span>Also update <code class="rounded bg-muted px-1 py-0.5 font-mono">diffwiki.yaml</code></span>
            </label>
          {/if}
          {#if saveError}
            <p role="alert" data-testid="rename-wiki-error" class="text-xs text-destructive">
              {saveError}
            </p>
          {/if}
        </div>

        <DialogFooter class="flex-row justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onclick={() => (open = false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={saving || !titleInput.trim()}>
            {saving ? 'Saving…' : 'Save name'}
          </Button>
        </DialogFooter>
      </form>
    {/if}
  </DialogContent>
</Dialog>
