<script lang="ts">
  import type { AppHealthResponse } from '$lib/types';

  let { health }: { health: AppHealthResponse } = $props();

  let isTooNew = $derived(health.status.state === 'too-new');
  let command = $derived(isTooNew ? 'diffwiki update' : 'diffwiki migrate');
</script>

<main
  data-testid="migration-notice"
  class="flex min-h-screen flex-col items-center justify-center bg-background px-6 py-12 text-foreground"
>
  <div class="w-full max-w-lg rounded-lg border border-border bg-card p-6 shadow-sm">
    <p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
      {isTooNew ? 'CLI Update Required' : 'Migration Required'}
    </p>
    <h1 class="mt-2 text-xl font-semibold text-foreground">
      {isTooNew ? 'Your diffwiki home is newer than this server' : 'Your diffwiki home needs a one-way migration'}
    </h1>
    <p class="mt-3 text-sm text-muted-foreground">
      {#if isTooNew}
        Home version <code class="rounded bg-muted px-1 py-0.5 text-xs">{health.status.detectedVersion}</code> is newer
        than diffwiki-app <code class="rounded bg-muted px-1 py-0.5 text-xs">{health.status.targetVersion}</code>. No
        files were modified.
      {:else}
        Home version <code class="rounded bg-muted px-1 py-0.5 text-xs">{health.status.detectedVersion ?? '0.0.0'}</code
        >
        has pending upgrade script(s) for
        <code class="rounded bg-muted px-1 py-0.5 text-xs">{health.status.targetVersion}</code>. Existing files stay
        intact until you run the migration.
      {/if}
    </p>

    {#if health.status.pendingMigrations.length > 0}
      <div class="mt-4 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
        <span class="font-medium text-foreground">Pending scripts:</span>
        {health.status.pendingMigrations.join(', ')}
      </div>
    {/if}

    <div class="mt-5">
      <p class="text-xs font-medium text-muted-foreground">Run in your terminal, then refresh this page:</p>
      <pre
        data-testid="migration-command"
        class="mt-2 overflow-x-auto rounded-md border border-border bg-muted px-3 py-2 font-mono text-sm text-foreground">{command}</pre>
    </div>

    <p class="mt-4 truncate text-xs text-muted-foreground">Home: {health.home}</p>
  </div>
</main>
