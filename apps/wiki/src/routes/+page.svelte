<script lang="ts">
  import HomeView from '$lib/components/HomeView.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
</script>

<HomeView collections={data.collections} site={data.site} />
