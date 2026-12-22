<script lang="ts">
  import { Badge } from '@cloudvoyant/helical-svelte';
  import { TableOfContents } from '@diffwiki/ui';
  import type { PageData } from '$lib/types';
  import ArticleBody from './ArticleBody.svelte';
  import DirListing from './DirListing.svelte';
  import KnowledgeGraph from './KnowledgeGraph.svelte';
  import PageLayout from './PageLayout.svelte';

  let { pageData }: { pageData: PageData } = $props();

  const tocItems = $derived(
    pageData.kind === 'doc'
      ? pageData.toc.map((item) => ({
          value: item.slug,
          label: item.text,
          depth: item.depth,
        }))
      : [],
  );

  function formatDate(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? iso
      : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
</script>

{#if pageData.kind === 'listing'}
  <PageLayout>
    <DirListing title={pageData.title} entries={pageData.entries} />
  </PageLayout>
{:else}
  <PageLayout>
    {#snippet aside()}
      <KnowledgeGraph graph={pageData.graph} />
      <TableOfContents items={tocItems} />
    {/snippet}

    <h1 class="mb-3 text-3xl font-bold tracking-tight">{pageData.title}</h1>

    {#if pageData.updated}
      <p class="mb-4 text-xs text-muted-foreground">Updated {formatDate(pageData.updated)}</p>
    {/if}

    {#if pageData.tags.length > 0}
      <div class="mb-6 flex flex-wrap gap-2" data-testid="article-tags">
        {#each pageData.tags as tag (tag)}
          <Badge variant="surface" color="secondary" class="rounded-full px-2.5">{tag}</Badge>
        {/each}
      </div>
    {/if}

    {#key `${pageData.wiki}/${pageData.slug}`}
      <ArticleBody html={pageData.html} />
    {/key}
  </PageLayout>
{/if}
