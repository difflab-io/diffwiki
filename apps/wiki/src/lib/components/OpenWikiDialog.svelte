<script lang="ts">
  import { goto } from '$app/navigation';
  import { GitBranch, Plus, X } from 'lucide-svelte';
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
  import { openWikiUrl } from '$lib/data-source';
  import { withBase } from '$lib/paths';

  let open = $state(false);
  let gitUrl = $state('');
  let opening = $state(false);
  let openError = $state<string | null>(null);

  function handleOpenChange(details: { open: boolean }) {
    open = details.open;
    if (!details.open) {
      openError = null;
    }
  }

  async function handleOpenUrl(event: SubmitEvent) {
    event.preventDefault();
    const trimmed = gitUrl.trim();
    if (!trimmed || opening) return;
    opening = true;
    openError = null;
    try {
      const { wiki } = await openWikiUrl(trimmed);
      gitUrl = '';
      open = false;
      await goto(withBase(`/${encodeURIComponent(wiki.slug)}`), { invalidateAll: true });
    } catch (err) {
      openError = err instanceof Error ? err.message : String(err);
    } finally {
      opening = false;
    }
  }
</script>

<Dialog bind:open onOpenChange={handleOpenChange}>
  <DialogTrigger>
    {#snippet asChild(triggerProps)}
      <button
        {...triggerProps()}
        type="button"
        data-testid="add-wiki-pill"
        aria-label="Add wiki from Git URL"
        class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-border bg-background px-4 py-1.5 text-sm font-medium text-muted-foreground shadow-sm transition-colors hover:border-foreground/40 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus class="size-3.5" aria-hidden="true" />
        <span>Add</span>
      </button>
    {/snippet}
  </DialogTrigger>
  <DialogBackdrop />
  <DialogContent class="max-w-md">
    <DialogHeader class="flex-row items-center justify-between">
      <DialogTitle class="flex items-center gap-2">
        <GitBranch class="size-4" aria-hidden="true" />
        Add wiki from Git URL
      </DialogTitle>
      <DialogDismiss aria-label="Close dialog">
        <X class="size-4" aria-hidden="true" />
      </DialogDismiss>
    </DialogHeader>

    <DialogDescription class="text-xs text-muted-foreground">
      Enter a Git repository URL hosting a <code class="rounded bg-muted px-1 py-0.5 font-mono">diffwiki.yaml</code> or
      <code class="rounded bg-muted px-1 py-0.5 font-mono">docs/</code> directory.
    </DialogDescription>

    <form onsubmit={handleOpenUrl} data-testid="open-git-url-form" class="mt-2 flex flex-col gap-4">
      <div class="flex flex-col gap-2">
        <div class="relative">
          <GitBranch
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="text"
            name="git-url"
            bind:value={gitUrl}
            disabled={opening}
            placeholder="github.com/owner/repo"
            aria-label="Open Git repository URL"
            class="h-9 w-full rounded-md border border-border bg-background pr-3 pl-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          />
        </div>
        {#if openError}
          <p role="alert" data-testid="open-git-url-error" class="text-xs text-destructive">
            {openError}
          </p>
        {/if}
      </div>

      <DialogFooter class="flex-row justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onclick={() => (open = false)} disabled={opening}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={opening || !gitUrl.trim()}>
          {opening ? 'Opening…' : 'Open wiki'}
        </Button>
      </DialogFooter>
    </form>
  </DialogContent>
</Dialog>
