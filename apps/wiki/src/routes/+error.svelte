<script lang="ts">
  import { page } from '$app/state';
</script>

{#if page.status === 404}
  <div class="flex min-h-[40vh] flex-col items-center justify-center gap-2 px-6 text-center">
    <p class="text-lg font-semibold text-foreground">Page not found</p>
    <p class="text-sm text-muted-foreground">That wiki or article doesn&rsquo;t exist.</p>
  </div>
{:else if page.status === 422}
  <div
    class="flex min-h-[40vh] flex-col items-center justify-center gap-2 px-6 text-center"
    data-testid="wiki-source-error"
  >
    <p class="text-lg font-semibold text-foreground">No wiki source found</p>
    <p class="max-w-md text-sm text-muted-foreground">
      {page.error?.message || 'This repository has neither diffwiki.yaml nor a docs/ directory.'}
    </p>
  </div>
{:else if page.status === 503}
  <div class="flex min-h-[40vh] flex-col items-center justify-center gap-3 px-6 text-center">
    <p class="text-lg font-semibold text-foreground">Migration or update required</p>
    <p class="max-w-md text-sm text-muted-foreground">
      {page.error?.message || 'Run `diffwiki migrate` or `diffwiki update`, then reload this page.'}
    </p>
  </div>
{:else}
  <div class="flex min-h-[40vh] flex-col items-center justify-center gap-2 px-6 text-center">
    <p class="text-lg font-semibold text-foreground">Couldn&rsquo;t load this page</p>
    <p class="max-w-md text-sm text-muted-foreground">
      {page.error?.message || 'Something went wrong while loading the content.'}
    </p>
  </div>
{/if}
