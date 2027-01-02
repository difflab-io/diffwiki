<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { Editor } from '@tiptap/core';
  import {
    Bold,
    CheckSquare,
    Code,
    Code2,
    Eye,
    FileCode2,
    Heading1,
    Heading2,
    Heading3,
    Italic,
    Link2,
    List,
    ListOrdered,
    Quote,
    Redo2,
    Strikethrough,
    Table,
    Undo2,
  } from 'lucide-svelte';
  import { cn } from '@cloudvoyant/helical-ui';
  import { createHtmdExtensions, parseHtmd, serializeHtmd } from './htmd';
  import {
    editorShellClass,
    editorSourceTextareaClass,
    editorToolbarClass,
    editorToolButtonActiveClass,
    editorToolButtonClass,
    editorToolGroupClass,
    editorVisualSurfaceClass,
  } from './styles';
  import type { HtmdEditorMode, HtmdEditorProps } from './types';

  let {
    markdown = '',
    mode = 'visual',
    allowVisualMode = true,
    visualDisabledReason,
    placeholder = 'Write your article…',
    readonly = false,
    onchange,
    onmodechange,
    onsave,
    class: className,
  }: HtmdEditorProps = $props();

  let activeMode = $state<HtmdEditorMode>('visual');
  let localMarkdown = $state('');
  let lastSyncedMarkdown = $state('');
  let editorEl = $state<HTMLDivElement | null>(null);
  let editor = $state<Editor | null>(null);
  let activeMarksVersion = $state(0);
  let linkPromptOpen = $state(false);
  let linkUrl = $state('');
  let suppressUpdate = false;

  const effectiveMode = $derived<HtmdEditorMode>(allowVisualMode ? activeMode : 'source');

  $effect(() => {
    activeMode = allowVisualMode ? mode : 'source';
  });

  // Sync external markdown prop resets (for example after reload or conflict resolution).
  $effect(() => {
    const incoming = markdown;
    untrack(() => {
      if (incoming === lastSyncedMarkdown) return;
      lastSyncedMarkdown = incoming;
      localMarkdown = incoming;
      if (editor && effectiveMode === 'visual') {
        const parsed = parseHtmd(incoming);
        suppressUpdate = true;
        editor.commands.setContent(parsed.document, { emitUpdate: false });
        suppressUpdate = false;
        activeMarksVersion += 1;
      }
    });
  });

  // Sync editable state into TipTap.
  $effect(() => {
    if (editor) {
      editor.setEditable(!readonly);
    }
  });

  // Mount / destroy TipTap whenever visual mode is active.
  $effect(() => {
    if (effectiveMode !== 'visual' || !editorEl) return;
    const initial = parseHtmd(untrack(() => localMarkdown));
    const initialEditable = !untrack(() => readonly);
    const initialPlaceholder = untrack(() => placeholder);
    const instance = new Editor({
      element: editorEl,
      extensions: createHtmdExtensions({ placeholder: initialPlaceholder }),
      content: initial.document,
      editable: initialEditable,
      editorProps: {
        attributes: {
          'data-testid': 'htmd-visual-editor',
          role: 'textbox',
          'aria-label': 'Article visual editor',
          'aria-multiline': 'true',
          class: 'htmd-prosemirror focus:outline-none',
        },
        handleKeyDown: (_view, event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            onsave?.();
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed }) => {
        if (suppressUpdate) return;
        const nextMd = serializeHtmd(ed.getJSON());
        localMarkdown = nextMd;
        lastSyncedMarkdown = nextMd;
        onchange?.(nextMd);
        activeMarksVersion += 1;
      },
      onSelectionUpdate: () => {
        activeMarksVersion += 1;
      },
      onTransaction: () => {
        activeMarksVersion += 1;
      },
    });
    editor = instance;
    return () => {
      instance.destroy();
      if (editor === instance) editor = null;
    };
  });

  onMount(() => {
    localMarkdown = markdown;
    lastSyncedMarkdown = markdown;
  });

  onDestroy(() => {
    editor?.destroy();
    editor = null;
  });

  function switchMode(next: HtmdEditorMode) {
    if (next === effectiveMode) return;
    if (next === 'visual' && !allowVisualMode) return;
    if (effectiveMode === 'visual' && editor) {
      const serialized = serializeHtmd(editor.getJSON());
      localMarkdown = serialized;
      lastSyncedMarkdown = serialized;
      onchange?.(serialized);
    }
    linkPromptOpen = false;
    activeMode = next;
    onmodechange?.(next);
  }

  function handleSourceInput(event: Event) {
    const value = (event.currentTarget as HTMLTextAreaElement).value;
    localMarkdown = value;
    lastSyncedMarkdown = value;
    onchange?.(value);
  }

  function handleSourceKeydown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      onsave?.();
    }
  }

  function isActive(name: string, attrs?: Record<string, unknown>): boolean {
    void activeMarksVersion;
    return editor?.isActive(name, attrs) ?? false;
  }

  function openLinkPrompt() {
    if (!editor) return;
    linkUrl = String(editor.getAttributes('link').href ?? '');
    linkPromptOpen = true;
  }

  function applyLink(event: SubmitEvent) {
    event.preventDefault();
    if (!editor) return;
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href: trimmed }).run();
    }
    linkPromptOpen = false;
  }
</script>

<div class={cn(editorShellClass, className)} data-testid="htmd-editor" data-mode={effectiveMode}>
  <div class={editorToolbarClass} role="toolbar" aria-label="Formatting toolbar">
    <div class={editorToolGroupClass}>
      {#if effectiveMode === 'visual'}
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('heading', { level: 1 }) && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Heading 1"
          title="Heading 1"
          onclick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
        >
          <Heading1 class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('heading', { level: 2 }) && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Heading 2"
          title="Heading 2"
          onclick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
        >
          <Heading2 class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('heading', { level: 3 }) && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Heading 3"
          title="Heading 3"
          onclick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
        >
          <Heading3 class="size-3.5" aria-hidden="true" />
        </button>
        <span class="mx-1 h-4 w-px bg-border" aria-hidden="true"></span>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('bold') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Bold"
          title="Bold"
          onclick={() => editor?.chain().focus().toggleBold().run()}
        >
          <Bold class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('italic') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Italic"
          title="Italic"
          onclick={() => editor?.chain().focus().toggleItalic().run()}
        >
          <Italic class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('strike') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Strikethrough"
          title="Strikethrough"
          onclick={() => editor?.chain().focus().toggleStrike().run()}
        >
          <Strikethrough class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('code') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Inline code"
          title="Inline code"
          onclick={() => editor?.chain().focus().toggleCode().run()}
        >
          <Code class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('link') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Link"
          title="Add or edit link"
          onclick={openLinkPrompt}
        >
          <Link2 class="size-3.5" aria-hidden="true" />
        </button>
        <span class="mx-1 h-4 w-px bg-border" aria-hidden="true"></span>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('bulletList') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Bullet list"
          title="Bullet list"
          onclick={() => editor?.chain().focus().toggleBulletList().run()}
        >
          <List class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('orderedList') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Ordered list"
          title="Ordered list"
          onclick={() => editor?.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('taskList') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Task list"
          title="Task list"
          onclick={() => editor?.chain().focus().toggleTaskList().run()}
        >
          <CheckSquare class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('blockquote') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Blockquote"
          title="Blockquote"
          onclick={() => editor?.chain().focus().toggleBlockquote().run()}
        >
          <Quote class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('codeBlock') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Code block"
          title="Code block"
          onclick={() => editor?.chain().focus().toggleCodeBlock().run()}
        >
          <Code2 class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={cn(editorToolButtonClass, isActive('table') && editorToolButtonActiveClass)}
          disabled={readonly}
          aria-label="Insert table"
          title="Insert 2×2 table"
          onclick={() => editor?.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run()}
        >
          <Table class="size-3.5" aria-hidden="true" />
        </button>
        <span class="mx-1 h-4 w-px bg-border" aria-hidden="true"></span>
        <button
          type="button"
          class={editorToolButtonClass}
          disabled={readonly || !(editor?.can().undo() ?? false)}
          aria-label="Undo"
          title="Undo"
          onclick={() => editor?.chain().focus().undo().run()}
        >
          <Undo2 class="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class={editorToolButtonClass}
          disabled={readonly || !(editor?.can().redo() ?? false)}
          aria-label="Redo"
          title="Redo"
          onclick={() => editor?.chain().focus().redo().run()}
        >
          <Redo2 class="size-3.5" aria-hidden="true" />
        </button>
      {:else}
        <span class="px-1.5 text-xs text-muted-foreground">
          {visualDisabledReason ?? 'Raw Markdown source'}
        </span>
      {/if}
    </div>

    <div class="flex items-center gap-0.5 rounded-md border border-border bg-background p-0.5">
      <button
        type="button"
        data-testid="htmd-mode-visual"
        disabled={!allowVisualMode}
        title={allowVisualMode ? 'Visual HTMD editor' : (visualDisabledReason ?? 'Visual mode unavailable')}
        class={cn(
          'inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40',
          effectiveMode === 'visual' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
        )}
        onclick={() => switchMode('visual')}
      >
        <Eye class="size-3" aria-hidden="true" />
        Visual
      </button>
      <button
        type="button"
        data-testid="htmd-mode-source"
        class={cn(
          'inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium transition-colors',
          effectiveMode === 'source' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
        )}
        onclick={() => switchMode('source')}
      >
        <FileCode2 class="size-3" aria-hidden="true" />
        Markdown
      </button>
    </div>
  </div>

  {#if linkPromptOpen && effectiveMode === 'visual'}
    <form
      onsubmit={applyLink}
      data-testid="htmd-link-form"
      class="flex items-center gap-2 border-b border-border bg-muted/20 px-3 py-1.5"
    >
      <input
        type="text"
        bind:value={linkUrl}
        placeholder="./sibling.md or https://..."
        aria-label="Link URL"
        class="h-7 flex-1 rounded-sm border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <button
        type="submit"
        class="h-7 cursor-pointer rounded-sm bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90"
      >
        Apply
      </button>
      <button
        type="button"
        class="h-7 cursor-pointer rounded-sm border border-border px-2 text-xs text-muted-foreground hover:text-foreground"
        onclick={() => (linkPromptOpen = false)}
      >
        Cancel
      </button>
    </form>
  {/if}

  {#if effectiveMode === 'visual'}
    <div bind:this={editorEl} class={editorVisualSurfaceClass}></div>
  {:else}
    <textarea
      value={localMarkdown}
      oninput={handleSourceInput}
      onkeydown={handleSourceKeydown}
      disabled={readonly}
      {placeholder}
      aria-label="Article Markdown source"
      data-testid="htmd-source-editor"
      class={editorSourceTextareaClass}
      spellcheck="false"
    ></textarea>
  {/if}
</div>

<style>
  :global(.htmd-prosemirror) {
    min-height: 22rem;
  }
  :global(.htmd-prosemirror > * + *) {
    margin-top: 0.75rem;
  }
  :global(.htmd-prosemirror h1) {
    font-size: 1.75rem;
    font-weight: 700;
    line-height: 1.25;
    letter-spacing: -0.02em;
  }
  :global(.htmd-prosemirror h2) {
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1.3;
    margin-top: 1.5rem;
  }
  :global(.htmd-prosemirror h3) {
    font-size: 1.1rem;
    font-weight: 600;
    line-height: 1.35;
    margin-top: 1.25rem;
  }
  :global(.htmd-prosemirror ul) {
    list-style-type: disc;
    padding-left: 1.5rem;
  }
  :global(.htmd-prosemirror ol) {
    list-style-type: decimal;
    padding-left: 1.5rem;
  }
  :global(.htmd-prosemirror ul[data-type='taskList']) {
    list-style: none;
    padding-left: 0;
  }
  :global(.htmd-prosemirror ul[data-type='taskList'] li) {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
  }
  :global(.htmd-prosemirror ul[data-type='taskList'] li > label) {
    margin-top: 0.2rem;
  }
  :global(.htmd-prosemirror blockquote) {
    border-left: 3px solid var(--border);
    padding-left: 1rem;
    color: var(--muted-foreground);
  }
  :global(.htmd-prosemirror code) {
    border-radius: 0.25rem;
    background: var(--muted);
    padding: 0.1rem 0.35rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.85em;
  }
  :global(.htmd-prosemirror pre) {
    overflow-x: auto;
    border-radius: 0.5rem;
    border: 1px solid var(--border);
    background: var(--muted);
    padding: 0.75rem 1rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.85em;
  }
  :global(.htmd-prosemirror pre code) {
    background: transparent;
    padding: 0;
  }
  :global(.htmd-prosemirror a) {
    color: var(--primary);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  :global(.htmd-prosemirror table) {
    width: 100%;
    border-collapse: collapse;
    margin: 1rem 0;
    font-size: 0.875rem;
  }
  :global(.htmd-prosemirror th),
  :global(.htmd-prosemirror td) {
    border: 1px solid var(--border);
    padding: 0.45rem 0.65rem;
    text-align: left;
    vertical-align: top;
  }
  :global(.htmd-prosemirror th) {
    background: var(--muted);
    font-weight: 600;
  }
  :global(.htmd-prosemirror p.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    float: left;
    height: 0;
    pointer-events: none;
    color: var(--muted-foreground);
  }
</style>
