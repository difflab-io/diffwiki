import { mergeAttributes, Node, type AnyExtension, type JSONContent } from '@tiptap/core';
import { Link } from '@tiptap/extension-link';
import { Placeholder } from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import { MarkdownManager } from '@tiptap/markdown';
import { StarterKit } from '@tiptap/starter-kit';
import { marked } from 'marked';
import type { HtmdParseResult } from './types';

// types -----------------------------------------------------------------------

export interface HtmdExtensionOptions {
  placeholder?: string;
}

// api -------------------------------------------------------------------------

/**
 * Fallback block node that preserves raw HTML blocks and Markdown reference
 * definitions verbatim through graphical HTMD edit cycles.
 */
export const HtmdUnparsedBlock = Node.create({
  name: 'htmdUnparsedBlock',
  group: 'block',
  atom: true,
  selectable: true,
  defining: true,

  addAttributes() {
    return {
      kind: { default: 'raw' },
      source: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-htmd-raw-block]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const kind = String(node.attrs.kind ?? 'raw');
    const source = String(node.attrs.source ?? '');
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-htmd-raw-block': kind,
        class:
          'my-3 rounded-md border border-dashed border-border bg-muted/40 px-3 py-2 font-mono text-xs text-muted-foreground',
      }),
      [
        'div',
        { class: 'mb-1 text-[10px] font-sans font-medium uppercase tracking-wider text-muted-foreground/80' },
        `Raw ${kind} block (preserved on save)`,
      ],
      ['pre', { class: 'm-0 overflow-x-auto whitespace-pre-wrap text-foreground/85' }, source],
    ];
  },

  markdownTokenName: 'html',

  parseMarkdown(token) {
    const source = String(token.raw ?? token.text ?? '').replace(/\n+$/, '');
    if (!source.trim() || /^<p>\s*<\/p>$/.test(source.trim())) {
      return { type: 'paragraph' };
    }
    return {
      type: 'htmdUnparsedBlock',
      attrs: { kind: String(token.type ?? 'html'), source },
    };
  },

  renderMarkdown(node) {
    return String(node.attrs?.source ?? '');
  },
});

/** Preserve Markdown reference-style link definitions verbatim. */
export const HtmdReferenceDefinition = Node.create({
  name: 'htmdReferenceDefinition',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      source: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-htmd-ref-def]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-htmd-ref-def': 'true',
        class:
          'my-2 rounded border border-dashed border-border bg-muted/30 px-2.5 py-1.5 font-mono text-xs text-muted-foreground',
      }),
      String(node.attrs.source ?? ''),
    ];
  },

  markdownTokenName: 'def',

  parseMarkdown(token) {
    const source = String(token.raw ?? '').replace(/\n+$/, '');
    return {
      type: 'htmdReferenceDefinition',
      attrs: { source },
    };
  },

  renderMarkdown(node) {
    return String(node.attrs?.source ?? '');
  },
});

/** Build the ordered TipTap v3 extension list shared by the HTMD codec and editor. */
export function createHtmdExtensions(options: HtmdExtensionOptions = {}): AnyExtension[] {
  const extensions: AnyExtension[] = [
    StarterKit.configure({
      link: false,
    }),
    Link.configure({
      openOnClick: false,
      autolink: false,
      HTMLAttributes: {
        rel: null,
        target: null,
      },
    }),
    TableKit.configure({
      table: { resizable: false },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    HtmdUnparsedBlock,
    HtmdReferenceDefinition,
  ];
  if (options.placeholder) {
    extensions.push(Placeholder.configure({ placeholder: options.placeholder }));
  }
  return extensions;
}

/** Synchronously parse Markdown into ProseMirror/TipTap JSON content. */
export function parseHtmd(markdown: string): HtmdParseResult {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.trim()) {
    return {
      document: { type: 'doc', content: [{ type: 'paragraph' }] },
      hasUnsupportedBlocks: false,
    };
  }
  const document = getCodec().parse(normalized);
  return {
    document,
    hasUnsupportedBlocks: containsNodeType(document, 'htmdUnparsedBlock'),
  };
}

/** Synchronously serialize ProseMirror/TipTap JSON content back into clean GFM Markdown. */
export function serializeHtmd(document: JSONContent): string {
  const raw = getCodec().serialize(document);
  const cleaned = collapseExtraBlankLinesOutsideFences(raw).trimEnd();
  return cleaned ? `${cleaned}\n` : '';
}

// helpers ---------------------------------------------------------------------

let cachedCodec: MarkdownManager | undefined;

function getCodec(): MarkdownManager {
  if (!cachedCodec) {
    cachedCodec = new MarkdownManager({
      marked,
      markedOptions: { gfm: true },
      extensions: createHtmdExtensions(),
    });
  }
  return cachedCodec;
}

function containsNodeType(node: JSONContent | undefined, target: string): boolean {
  if (!node) return false;
  if (node.type === target) return true;
  return (node.content ?? []).some((child) => containsNodeType(child, target));
}

function collapseExtraBlankLinesOutsideFences(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inFence = false;
  let fenceMarker = '';
  let blankRun = 0;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!inFence) {
      const open = /^(```+|~~~+)/.exec(trimmed);
      if (open) {
        inFence = true;
        fenceMarker = open[1][0];
        blankRun = 0;
        out.push(line);
        continue;
      }
      if (line.trim() === '') {
        blankRun += 1;
        if (blankRun <= 1) out.push('');
        continue;
      }
      blankRun = 0;
      out.push(line);
    } else {
      out.push(line);
      if (trimmed.startsWith(fenceMarker.repeat(3)) && trimmed.slice(3).replaceAll(fenceMarker, '').trim() === '') {
        inFence = false;
        fenceMarker = '';
      }
    }
  }
  return out.join('\n');
}
