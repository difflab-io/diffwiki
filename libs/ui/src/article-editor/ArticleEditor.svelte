<script lang="ts">
  import { Badge, Button } from '@cloudvoyant/helical-svelte';
  import type { ArticleEditorProps } from './types';

  let {
    title,
    body,
    previewHtml,
    targetLabel,
    saving = false,
    error = null,
    onSave,
    onCancel,
  }: ArticleEditorProps = $props();

  let draftTitle = $state('');
  let draftBody = $state('');
  let commitMessage = $state('');
  let showPreview = $state(false);

  const split = $derived(showPreview && previewHtml !== undefined);

  $effect(() => {
    draftTitle = title;
    draftBody = body;
  });

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (saving) return;
    await onSave({
      title: draftTitle.trim() || title,
      body: draftBody,
      ...(commitMessage.trim() ? { message: commitMessage.trim() } : {}),
    });
  }

  const segment = 'h-6 rounded-sm px-2 text-[11px] font-medium transition-colors';
</script>

<form
  class="flex flex-col overflow-hidden rounded-lg border border-border bg-background"
  onsubmit={handleSubmit}
  data-testid="article-editor"
>
  <div class="flex h-10 items-center justify-between gap-2 border-b border-border px-3">
    <div class="flex min-w-0 items-center gap-2">
      {#if targetLabel}
        <Badge
          variant="outline"
          class="truncate rounded-full text-[11px] text-muted-foreground"
          data-testid="editor-target-badge"
        >
          {targetLabel}
        </Badge>
      {/if}
    </div>
    {#if previewHtml !== undefined}
      <div class="flex items-center gap-0.5 rounded-md bg-muted/60 p-0.5" role="group" aria-label="Editor mode">
        <button
          type="button"
          class="{segment} {split
            ? 'text-muted-foreground hover:text-foreground'
            : 'bg-background text-foreground shadow-sm'}"
          aria-pressed={!split}
          onclick={() => (showPreview = false)}
        >
          Write
        </button>
        <button
          type="button"
          class="{segment} {split
            ? 'bg-background text-foreground shadow-sm'
            : 'text-muted-foreground hover:text-foreground'}"
          aria-pressed={split}
          onclick={() => (showPreview = !showPreview)}
          data-testid="editor-toggle-preview"
        >
          Split preview
        </button>
      </div>
    {/if}
  </div>

  {#if error}
    <div
      class="border-b border-destructive/30 bg-destructive/5 px-4 py-2 text-xs text-destructive"
      role="alert"
      data-testid="editor-error"
    >
      {error}
    </div>
  {/if}

  <div class="px-4 pt-4">
    <input
      type="text"
      bind:value={draftTitle}
      disabled={saving}
      aria-label="Title"
      placeholder="Untitled"
      class="w-full border-0 bg-transparent p-0 text-2xl font-bold tracking-tight text-foreground placeholder:text-muted-foreground focus:outline-none"
      data-testid="editor-title-input"
    />
  </div>

  <div class="grid gap-4 p-4 {split ? 'md:grid-cols-2' : 'grid-cols-1'}">
    <textarea
      bind:value={draftBody}
      disabled={saving}
      rows={18}
      aria-label="Markdown"
      class="min-h-[360px] w-full resize-y rounded-md border border-border bg-muted/20 p-3 font-mono text-[13px] leading-relaxed text-foreground focus:border-ring focus:outline-none"
      data-testid="editor-body-input"
    ></textarea>

    {#if split}
      <div class="min-h-[360px] overflow-auto rounded-md border border-border p-4 text-sm" data-testid="editor-preview">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html previewHtml}
      </div>
    {/if}
  </div>

  <div class="flex flex-wrap items-center gap-2 border-t border-border bg-muted/20 px-3 py-2">
    <input
      type="text"
      bind:value={commitMessage}
      disabled={saving}
      aria-label="Commit note (optional)"
      placeholder="Commit note (optional)"
      class="h-7 min-w-0 flex-1 rounded-sm border-0 bg-transparent px-1 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
      data-testid="editor-message-input"
    />
    <Button
      type="button"
      variant="text"
      size="sm"
      class="h-7 px-2 text-xs"
      onclick={onCancel}
      disabled={saving}
      data-testid="editor-cancel"
    >
      Cancel
    </Button>
    <Button
      type="submit"
      variant="solid"
      size="sm"
      class="h-7 px-2.5 text-xs"
      disabled={saving}
      data-testid="editor-save"
    >
      {saving ? 'Saving…' : 'Save draft'}
    </Button>
  </div>
</form>
