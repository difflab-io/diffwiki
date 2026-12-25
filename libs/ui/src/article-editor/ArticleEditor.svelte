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
</script>

<form
  class="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
  onsubmit={handleSubmit}
  data-testid="article-editor"
>
  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-sm font-semibold">Edit article</span>
      {#if targetLabel}
        <Badge variant="outline" class="text-xs" data-testid="editor-target-badge">{targetLabel}</Badge>
      {/if}
    </div>
    <div class="flex items-center gap-2">
      {#if previewHtml !== undefined}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onclick={() => (showPreview = !showPreview)}
          data-testid="editor-toggle-preview"
        >
          {showPreview ? 'Write' : 'Split preview'}
        </Button>
      {/if}
      <Button type="button" variant="text" size="sm" onclick={onCancel} disabled={saving} data-testid="editor-cancel">
        Cancel
      </Button>
      <Button type="submit" variant="solid" size="sm" disabled={saving} data-testid="editor-save">
        {saving ? 'Saving…' : 'Save draft'}
      </Button>
    </div>
  </div>

  {#if error}
    <div
      class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
      role="alert"
      data-testid="editor-error"
    >
      {error}
    </div>
  {/if}

  <div class="grid gap-3 md:grid-cols-2">
    <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
      Title
      <input
        type="text"
        bind:value={draftTitle}
        disabled={saving}
        class="rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
        data-testid="editor-title-input"
      />
    </label>
    <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
      Commit note (optional)
      <input
        type="text"
        bind:value={commitMessage}
        disabled={saving}
        placeholder="Describe your edit…"
        class="rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
        data-testid="editor-message-input"
      />
    </label>
  </div>

  <div class="grid gap-4 {showPreview && previewHtml !== undefined ? 'md:grid-cols-2' : 'grid-cols-1'}">
    <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
      Markdown
      <textarea
        bind:value={draftBody}
        disabled={saving}
        rows={16}
        class="min-h-[320px] w-full resize-y rounded-md border border-input bg-background p-3 font-mono text-sm leading-relaxed text-foreground focus:border-primary focus:outline-none"
        data-testid="editor-body-input"
      ></textarea>
    </label>

    {#if showPreview && previewHtml !== undefined}
      <div class="flex flex-col gap-1">
        <span class="text-xs font-medium text-muted-foreground">Preview</span>
        <div
          class="min-h-[320px] overflow-auto rounded-md border border-border bg-background p-4 text-sm"
          data-testid="editor-preview"
        >
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html previewHtml}
        </div>
      </div>
    {/if}
  </div>
</form>
