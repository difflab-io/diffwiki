<script lang="ts">
  import { page } from '$app/state';
</script>

{#if page.status === 404}
  <div class="flex min-h-[40vh] flex-col items-center justify-center gap-2 px-6 text-center">
    <p class="text-lg font-semibold text-foreground">Page not found</p>
    <p class="text-sm text-muted-foreground">That collection or article doesn&rsquo;t exist.</p>
  </div>
{:else}
  <div class="flex min-h-[40vh] flex-col items-center justify-center gap-2 px-6 text-center">
    <p class="text-lg font-semibold text-foreground">Couldn&rsquo;t load this page</p>
    <p class="max-w-md text-sm text-muted-foreground">
      {page.error?.message || 'Something went wrong while loading the content.'}
    </p>
  </div>
{/if}
