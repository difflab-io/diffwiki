<script lang="ts">
  import ArticleView from '$lib/components/ArticleView.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
</script>

<ArticleView pageData={data.pageData} metaRoute={data.metaRoute} />
