<script lang="ts">
  import { untrack } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import { Plus, RefreshCw, Save, X } from 'lucide-svelte';
  import { Badge, Button, Notice } from '@cloudvoyant/helical-svelte';
  import { HtmdEditor } from '@diffwiki/ui';
  import { DataFetchError, saveDraftPage } from '$lib/data-source';
  import { workspace } from '$lib/page-workspace.svelte';
  import type { Audience, DraftPageSnapshot, DraftSelector, SaveDraftResponse } from '$lib/types';

  let {
    wiki,
    slug,
    snapshot,
    selector,
    onsaved,
    oncancel,
    onreload,
  }: {
    wiki: string;
    slug: string;
    snapshot: DraftPageSnapshot;
    selector: DraftSelector;
    onsaved: (res: SaveDraftResponse) => void | Promise<void>;
    oncancel: () => void;
    onreload: () => Promise<DraftPageSnapshot | null>;
  } = $props();

  interface ConflictInfo {
    message: string;
    expectedSha?: string;
    actualSha?: string;
  }

  function splitLeadingH1(body: string, expectedTitle: string): { content: string; hadH1: boolean } {
    const match = /^#[ \t]+(.+?)[ \t]*\r?\n+/.exec(body);
    if (!match) return { content: body, hadH1: false };
    const heading = match[1].trim();
    if (!expectedTitle || heading.toLowerCase() === expectedTitle.trim().toLowerCase()) {
      return { content: body.slice(match[0].length), hadH1: true };
    }
    return { content: body, hadH1: false };
  }

  let title = $state('');
  let tags = $state<string[]>([]);
  let tagDraft = $state('');
  let audience = $state<Audience>('public');
  let body = $state('');
  let hadLeadingH1 = $state(false);
  let baseSha = $state<string | undefined>(undefined);
  let format = $state<'md' | 'mdx'>('md');
  let initialFingerprint = $state('');

  let saving = $state(false);
  let reloading = $state(false);
  let saveError = $state<string | null>(null);
  let conflict = $state<ConflictInfo | null>(null);
  let confirmDiscard = $state(false);
  let allowNextNavigate = false;

  function hydrateFromSnapshot(snap: DraftPageSnapshot) {
    const split = splitLeadingH1(snap.body, snap.title);
    const nextTitle = snap.title;
    const nextTags = [...(snap.tags ?? [])];
    const nextAudience = snap.audience ?? 'public';
    const nextBody = split.content;
    title = nextTitle;
    tags = nextTags;
    audience = nextAudience;
    body = nextBody;
    hadLeadingH1 = split.hadH1;
    baseSha = snap.baseSha;
    format = snap.format ?? 'md';
    saveError = null;
    conflict = null;
    confirmDiscard = false;
    initialFingerprint = fingerprint(nextTitle, nextTags, nextAudience, nextBody);
  }

  function fingerprint(t: string, tg: string[], aud: Audience, b: string): string {
    return JSON.stringify({ t: t.trim(), tg, aud, b });
  }

  // Hydrate whenever a new snapshot object is supplied.
  $effect(() => {
    const snap = snapshot;
    untrack(() => hydrateFromSnapshot(snap));
  });

  const isDirty = $derived(fingerprint(title, tags, audience, body) !== initialFingerprint);

  $effect(() => {
    workspace.dirty = isDirty;
    workspace.saving = saving;
  });

  $effect(() => {
    if (typeof window === 'undefined') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  });

  beforeNavigate((navigation) => {
    if (allowNextNavigate || !isDirty) return;
    navigation.cancel();
    confirmDiscard = true;
  });

  function addTagFromDraft() {
    const raw = tagDraft.trim();
    if (!raw) return;
    const parts = raw
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const next = [...tags];
    for (const part of parts) {
      if (!next.includes(part)) next.push(part);
    }
    tags = next;
    tagDraft = '';
  }

  function removeTag(target: string) {
    tags = tags.filter((t) => t !== target);
  }

  function handleTagKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addTagFromDraft();
    } else if (event.key === 'Backspace' && !tagDraft && tags.length > 0) {
      tags = tags.slice(0, -1);
    }
  }

  function composeBodyToSave(): string {
    const trimmedTitle = title.trim();
    const cleanedBody = body.replace(/^\n+/, '');
    if (hadLeadingH1 && trimmedTitle && !/^#[ \t]+/m.test(cleanedBody.split('\n')[0] ?? '')) {
      return cleanedBody ? `# ${trimmedTitle}\n\n${cleanedBody}` : `# ${trimmedTitle}\n`;
    }
    return cleanedBody;
  }

  async function saveWithSha(overrideSha?: string) {
    if (saving) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      saveError = 'Article title cannot be empty.';
      return;
    }
    saving = true;
    saveError = null;
    conflict = null;
    try {
      const res = await saveDraftPage(wiki, slug, {
        title: trimmedTitle,
        body: composeBodyToSave(),
        tags,
        audience,
        selector,
        baseSha: overrideSha ?? baseSha,
      });
      baseSha = res.baseSha;
      initialFingerprint = fingerprint(title, tags, audience, body);
      workspace.dirty = false;
      allowNextNavigate = true;
      await onsaved(res);
    } catch (err) {
      if (err instanceof DataFetchError && err.status === 409 && err.payload?.code === 'DraftConflictError') {
        conflict = {
          message: err.message,
          expectedSha: err.payload.expectedSha,
          actualSha: err.payload.actualSha,
        };
      } else {
        saveError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      saving = false;
    }
  }

  async function handleReloadLatest() {
    if (reloading) return;
    reloading = true;
    saveError = null;
    try {
      const latest = await onreload();
      if (latest) {
        hydrateFromSnapshot(latest);
      } else {
        saveError = 'Could not load the latest draft revision.';
      }
    } catch (err) {
      saveError = err instanceof Error ? err.message : String(err);
    } finally {
      reloading = false;
    }
  }

  function handleRequestCancel() {
    if (isDirty) {
      confirmDiscard = true;
      return;
    }
    allowNextNavigate = true;
    oncancel();
  }

  function handleConfirmDiscard() {
    workspace.dirty = false;
    allowNextNavigate = true;
    confirmDiscard = false;
    oncancel();
  }
</script>

<div data-testid="article-editor" class="flex flex-col gap-4">
  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
    <div class="flex flex-wrap items-center gap-2">
      <Badge variant="outline" class="rounded-full text-[11px]" data-testid="editor-branch-badge">
        Editing {snapshot.branch}
      </Badge>
      {#if isDirty}
        <Badge variant="subtle" color="secondary" class="rounded-full text-[11px]" data-testid="editor-dirty-badge">
          Unsaved changes
        </Badge>
      {/if}
    </div>
    <div class="flex items-center gap-2">
      <Button
        variant="text"
        size="sm"
        class="h-8 gap-1.5 rounded-sm px-2.5 text-xs"
        disabled={saving}
        onclick={handleRequestCancel}
        data-testid="editor-cancel-button"
      >
        <X class="size-3.5" aria-hidden="true" />
        Cancel
      </Button>
      <Button
        variant="solid"
        size="sm"
        class="h-8 gap-1.5 rounded-sm px-3 text-xs"
        disabled={saving || !title.trim()}
        onclick={() => saveWithSha()}
        data-testid="editor-save-button"
      >
        <Save class="size-3.5" aria-hidden="true" />
        {saving ? 'Saving…' : 'Save draft'}
      </Button>
    </div>
  </div>

  {#if confirmDiscard}
    <Notice variant="warning" title="Discard unsaved changes?" data-testid="editor-discard-confirm">
      <div class="mt-2 flex flex-wrap items-center gap-2">
        <Button
          variant="solid"
          size="sm"
          class="h-7 rounded-sm px-2.5 text-xs"
          onclick={handleConfirmDiscard}
          data-testid="editor-confirm-discard-button"
        >
          Discard edits
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-7 rounded-sm px-2.5 text-xs"
          onclick={() => (confirmDiscard = false)}
        >
          Keep editing
        </Button>
      </div>
    </Notice>
  {/if}

  {#if conflict}
    <Notice variant="warning" title="Draft changed on another commit" data-testid="editor-conflict-banner">
      <p class="text-xs">
        {conflict.message}
        {#if conflict.actualSha}
          (latest commit <code class="font-mono">{conflict.actualSha.slice(0, 7)}</code>)
        {/if}
      </p>
      <div class="mt-2 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          class="h-7 gap-1.5 rounded-sm px-2.5 text-xs"
          disabled={reloading || saving}
          onclick={handleReloadLatest}
          data-testid="editor-conflict-reload"
        >
          <RefreshCw class="size-3" aria-hidden="true" />
          {reloading ? 'Reloading…' : 'Reload latest'}
        </Button>
        {#if conflict.actualSha}
          <Button
            variant="solid"
            size="sm"
            class="h-7 gap-1.5 rounded-sm px-2.5 text-xs"
            disabled={reloading || saving}
            onclick={() => saveWithSha(conflict?.actualSha)}
            data-testid="editor-conflict-overwrite"
          >
            Overwrite with my edits
          </Button>
        {/if}
      </div>
    </Notice>
  {/if}

  {#if saveError}
    <Notice variant="error" data-testid="editor-error-banner">{saveError}</Notice>
  {/if}

  <div class="flex flex-col gap-3">
    <input
      type="text"
      bind:value={title}
      disabled={saving}
      placeholder="Article title"
      aria-label="Article title"
      data-testid="editor-title-input"
      class="w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-3xl font-bold tracking-tight text-foreground placeholder:text-muted-foreground hover:border-border focus:border-border focus:outline-none"
    />

    <div class="flex flex-wrap items-center gap-3 text-xs">
      <label class="inline-flex items-center gap-1.5 text-muted-foreground">
        <span>Audience</span>
        <select
          bind:value={audience}
          disabled={saving}
          aria-label="Article audience"
          data-testid="editor-audience-select"
          class="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="public">Public</option>
          <option value="private">Private</option>
        </select>
      </label>

      <div class="flex flex-1 flex-wrap items-center gap-1.5" data-testid="editor-tags-container">
        {#each tags as tag (tag)}
          <Badge variant="solid" color="secondary" class="gap-1 rounded-full px-2.5 py-0.5 text-xs">
            <span>{tag}</span>
            <button
              type="button"
              disabled={saving}
              aria-label={`Remove tag ${tag}`}
              onclick={() => removeTag(tag)}
              class="ml-0.5 cursor-pointer rounded-full hover:text-foreground"
            >
              <X class="size-3" aria-hidden="true" />
            </button>
          </Badge>
        {/each}
        <div class="inline-flex items-center gap-1">
          <input
            type="text"
            bind:value={tagDraft}
            disabled={saving}
            onkeydown={handleTagKeydown}
            placeholder="Add tag…"
            aria-label="Add article tag"
            data-testid="editor-tags-input"
            class="h-7 w-28 rounded-md border border-border bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button
            type="button"
            disabled={saving || !tagDraft.trim()}
            aria-label="Add tag"
            onclick={addTagFromDraft}
            class="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            <Plus class="size-3" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  </div>

  <HtmdEditor
    markdown={body}
    mode={format === 'mdx' ? 'source' : 'visual'}
    allowVisualMode={format !== 'mdx'}
    visualDisabledReason={format === 'mdx'
      ? 'MDX files open in Markdown source mode to preserve JSX components.'
      : undefined}
    readonly={saving}
    onchange={(next) => {
      body = next;
    }}
    onsave={() => void saveWithSha()}
  />
</div>
