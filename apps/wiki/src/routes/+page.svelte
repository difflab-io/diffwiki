<script lang="ts">
  import HomeView from '$lib/components/HomeView.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
</script>

<HomeView wikis={data.wikis} site={data.site} migrationRequired={data.migrationRequired} />
