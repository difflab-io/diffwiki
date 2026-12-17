// types -----------------------------------------------------------------------

export interface TocItem {
  value: string;
  label: string;
  depth: number;
}

export interface TableOfContentsProps {
  items: readonly TocItem[];
  title?: string;
  class?: string;
}
