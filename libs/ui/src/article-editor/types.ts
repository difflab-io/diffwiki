// types -----------------------------------------------------------------------

export interface ArticleEditorProps {
  /** Initial article display title. */
  title: string;
  /** Initial raw Markdown body (without YAML frontmatter). */
  body: string;
  /** Optional rendered HTML preview of the body (passed by host app when live preview is desired). */
  previewHtml?: string;
  /** Short target badge label (e.g. "Personal draft: user/alice" or "Learning PR #4: learning/recipes"). */
  targetLabel?: string;
  /** Disables inputs while saving. */
  saving?: boolean;
  /** Optional error or conflict message banner rendered inside the editor header. */
  error?: string | null;
  /** Callback when the user submits changes. */
  onSave: (draft: { title: string; body: string; message?: string }) => void | Promise<void>;
  /** Callback when the user cancels editing. */
  onCancel: () => void;
}
