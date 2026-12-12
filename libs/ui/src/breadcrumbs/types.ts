import type { Snippet } from 'svelte';

// types -----------------------------------------------------------------------

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface BreadcrumbLinkProps {
  href: string;
  class: string;
  label: string;
}

export interface BreadcrumbsProps {
  items: readonly BreadcrumbItem[];
  link?: Snippet<[BreadcrumbLinkProps]>;
  class?: string;
}
