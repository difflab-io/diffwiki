<script lang="ts">
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
</script>

<main class="w-full min-w-0 px-4 py-8 sm:px-6 md:py-10 lg:px-10">
  <div class="mx-auto w-full min-w-0 max-w-[var(--content-max)]">
    {@render children()}
  </div>
</main>
