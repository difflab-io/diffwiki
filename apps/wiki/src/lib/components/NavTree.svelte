<script lang="ts">
  import { page } from '$app/state';
  import { NavTree as UiNavTree, type NavTreeNode } from '@diffwiki/ui';
  import { stripMetaSuffix, workspace } from '$lib/page-workspace.svelte';
  import { stripBase, withBase } from '$lib/paths';
  import type { Audience, NodeMeta, TreeNode } from '$lib/types';
  import AudienceIcon from './AudienceIcon.svelte';
  import DraftMark from './DraftMark.svelte';
  import GitBadge from './GitBadge.svelte';

  const EXPANDED_STORAGE_KEY = 'diffwiki:nav-expanded';

  interface Inherit {
    audienceHidden: boolean;
    draftAncestor: boolean;
  }

  interface NodeDecoration {
    meta?: NodeMeta;
    showLock: boolean;
    audience?: Audience;
    showDraft: boolean;
  }

  let { nodes }: { nodes: TreeNode[] } = $props();

  let expandedIds = $state<Set<string>>(new Set());

  $effect(() => {
    expandedIds = readExpandedIds();
  });

  const currentPath = $derived.by(() => {
    const raw = stripBase(page.url.pathname);
    return workspace.metaOpen ? stripMetaSuffix(raw) : raw;
  });

  const mapped = $derived.by(() => {
    const decorations = new Map<string, NodeDecoration>();
    const convert = (node: TreeNode, inherit: Inherit): NavTreeNode => {
      const id = node.name + (node.path ?? '');
      const showLock = !inherit.audienceHidden && (node.audience === 'private' || node.audience === 'system');
      const showDraft = node.status === 'draft' || inherit.draftAncestor;
      const nextInherit: Inherit = {
        audienceHidden: inherit.audienceHidden || node.audience === 'private' || node.audience === 'system',
        draftAncestor: inherit.draftAncestor || node.status === 'draft',
      };
      decorations.set(id, { meta: node.meta, showLock, audience: node.audience, showDraft });
      return {
        id,
        label: node.title ?? node.name,
        href: node.path ?? '/',
        children: node.children?.map((child) => convert(child, nextInherit)),
      };
    };
    const uiNodes = nodes.map((node) => convert(node, { audienceHidden: false, draftAncestor: false }));
    return { uiNodes, decorations };
  });

  function handleToggleExpand(id: string, open: boolean) {
    const next = new Set(expandedIds);
    if (open) next.add(id);
    else next.delete(id);
    expandedIds = next;
    writeExpandedIds(next);
  }

  function readExpandedIds(): Set<string> {
    if (typeof window === 'undefined') return new Set();
    try {
      const raw = sessionStorage.getItem(EXPANDED_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.filter((item): item is string => typeof item === 'string'));
    } catch {
      /* storage unavailable */
    }
    return new Set();
  }

  function writeExpandedIds(ids: ReadonlySet<string>): void {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...ids]));
    } catch {
      /* storage unavailable */
    }
  }
</script>

{#if mapped.uiNodes.length > 0}
  <UiNavTree nodes={mapped.uiNodes} {expandedIds} onToggleExpand={handleToggleExpand}>
    {#snippet badge(node)}
      {@const dec = mapped.decorations.get(node.id)}
      {#if dec?.meta?.branch || dec?.meta?.writable === false}
        <GitBadge branch={dec.meta.branch} behind={dec.meta.behind} writable={dec.meta.writable} />
      {/if}
      {#if dec?.showLock}
        <AudienceIcon audience={dec.audience} />
      {/if}
    {/snippet}

    {#snippet trailing(node)}
      {@const dec = mapped.decorations.get(node.id)}
      {#if dec?.showDraft}
        <DraftMark variant="dot" class="shrink-0 self-center" />
      {/if}
    {/snippet}

    {#snippet link({ href, class: linkClass, style, onclick, content })}
      <a
        href={withBase(href)}
        aria-current={currentPath === href ? 'page' : undefined}
        class={linkClass}
        {style}
        {onclick}
      >
        {@render content()}
      </a>
    {/snippet}
  </UiNavTree>
{/if}
