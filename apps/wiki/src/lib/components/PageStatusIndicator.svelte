<script lang="ts">
  import { page } from '$app/state';
  import AudienceBadge from './AudienceBadge.svelte';
  import DraftMark from './DraftMark.svelte';
  import { stripBase } from '$lib/paths';
  import { resolvePath } from '$lib/resolve-path';
  import type { Audience, PublishStatus, WikiTree } from '$lib/types';

  interface Resolved {
    audience?: Audience;
    status?: PublishStatus;
  }

  let { tree }: { tree: WikiTree[] } = $props();

  const resolved = $derived.by<Resolved | null>(() => {
    const pathname = stripBase(page.url.pathname);
    const r = resolvePath(tree, pathname);
    if (!r || !r.wiki) return null;
    const node = r.chain.at(-1);
    return node
      ? { audience: node.audience, status: node.status }
      : { audience: r.wiki.audience, status: r.wiki.status };
  });
</script>

{#if resolved}
  {#if resolved.status === 'draft'}
    <DraftMark class="shrink-0" />
  {:else}
    <AudienceBadge audience={resolved.audience} class="shrink-0" />
  {/if}
{/if}
