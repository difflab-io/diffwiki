import type { JSONContent } from '@tiptap/core';

// types -----------------------------------------------------------------------

export type HtmdEditorMode = 'visual' | 'source';

export interface HtmdParseResult {
  document: JSONContent;
  hasUnsupportedBlocks: boolean;
}

export interface HtmdEditorProps {
  /** Current Markdown body content (without YAML frontmatter). */
  markdown: string;
  /** Active editing mode (`visual` graphical HTMD or raw `source` Markdown). */
  mode?: HtmdEditorMode;
  /** When false (for example `.mdx` files), keeps the editor in raw source mode with an explanation. */
  allowVisualMode?: boolean;
  /** Short human-readable reason shown when visual mode is disabled. */
  visualDisabledReason?: string;
  /** Placeholder text when the document is empty. */
  placeholder?: string;
  /** Disable editing controls while saving or locked. */
  readonly?: boolean;
  /** Fired whenever the user modifies Markdown content in visual or source mode. */
  onchange?: (markdown: string) => void;
  /** Fired when the user switches between visual and source modes. */
  onmodechange?: (mode: HtmdEditorMode) => void;
  /** Fired on Cmd/Ctrl+S keyboard save shortcut. */
  onsave?: () => void;
  /** Optional root container class. */
  class?: string;
}
