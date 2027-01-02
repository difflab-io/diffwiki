// api -------------------------------------------------------------------------

export const editorShellClass = 'flex flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xs';

export const editorToolbarClass =
  'flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-2.5 py-1.5';

export const editorToolGroupClass = 'flex flex-wrap items-center gap-0.5';

export const editorToolButtonClass =
  'inline-flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-sm px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40';

export const editorToolButtonActiveClass = 'bg-accent text-foreground';

export const editorVisualSurfaceClass =
  'min-h-[24rem] px-5 py-4 text-sm leading-7 text-foreground focus-within:outline-none';

export const editorSourceTextareaClass =
  'min-h-[24rem] w-full resize-y bg-background px-5 py-4 font-mono text-sm leading-6 text-foreground placeholder:text-muted-foreground focus:outline-none';
