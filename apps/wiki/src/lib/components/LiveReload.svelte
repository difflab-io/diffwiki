<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { invalidateGraphCache, IS_STATIC } from '$lib/data-source';
  import { workspace } from '$lib/page-workspace.svelte';
  import { withBase } from '$lib/paths';

  $effect(() => {
    if (IS_STATIC) return;

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !workspace.editing) void invalidateAll();
    };
    document.addEventListener('visibilitychange', onVisible);

    const es = new EventSource(withBase('/api/watch'));
    es.onmessage = () => {
      invalidateGraphCache();
      if (!workspace.editing) void invalidateAll();
    };
    es.onerror = () => {
      /* EventSource auto-reconnects; nothing to do */
    };

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      es.close();
    };
  });
</script>
