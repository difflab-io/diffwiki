<script lang="ts">
  import SearchView from '$lib/components/SearchView.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
</script>

<SearchView initialSearch={data.search} wikis={data.wikis} modes={data.modes} defaultMode={data.defaultMode} />
