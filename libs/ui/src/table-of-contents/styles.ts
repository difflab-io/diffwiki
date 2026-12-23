// api -------------------------------------------------------------------------

export const tableOfContentsStyles = {
  nav: 'sticky top-[calc(var(--nav-h)+1.5rem)] text-[0.8125rem]',
  title: 'mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground',
  list: 'border-l border-border',
  link: '-ml-px block border-l-2 py-0.5 leading-snug text-muted-foreground transition-colors hover:text-foreground',
  linkActive: 'font-medium text-foreground',
} as const;
