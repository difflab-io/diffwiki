<script lang="ts">
  import type { SiteCopyright } from '$lib/types';

  let { copyright }: { copyright?: SiteCopyright } = $props();
</script>

{#if copyright?.text}
  <footer class="mt-auto px-4 pt-12 pb-6 text-center text-xs text-muted-foreground">
    <p>
      {#if copyright.url}
        <a
          href={copyright.url}
          target="_blank"
          rel="noreferrer noopener"
          class="underline-offset-4 transition-colors hover:text-foreground hover:underline"
        >
          {copyright.text}
        </a>
      {:else}
        {copyright.text}
      {/if}
    </p>
  </footer>
{/if}
