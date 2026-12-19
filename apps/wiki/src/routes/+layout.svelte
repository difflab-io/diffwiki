<script lang="ts">
  import '../app.css';
  import '$lib/logging';
  import { useTheme } from '@cloudvoyant/helical-svelte';
  import type { ThemeMode } from '@cloudvoyant/helical-ui';
  import type { Snippet } from 'svelte';
  import AppShell from '$lib/components/AppShell.svelte';
  import LiveReload from '$lib/components/LiveReload.svelte';
  import MigrationNotice from '$lib/components/MigrationNotice.svelte';
  import RouteProgress from '$lib/components/RouteProgress.svelte';
  import type { LayoutData } from './$types';

  const COLOR_MODE_KEY = 'diffwiki:color-mode';
  const THEME_KEY = 'diffwiki:theme';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  useTheme({
    defaultTheme: readSavedTheme(),
    defaultMode: readSavedMode(),
    onThemeChange: (next) => {
      if (typeof window === 'undefined') return;
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* storage unavailable */
      }
    },
    onModeChange: (next) => {
      if (typeof window === 'undefined') return;
      try {
        localStorage.setItem(COLOR_MODE_KEY, next);
      } catch {
        /* storage unavailable */
      }
    },
  });

  function readSavedMode(): ThemeMode {
    if (typeof window === 'undefined') return 'system';
    try {
      const saved = localStorage.getItem(COLOR_MODE_KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      /* storage unavailable */
    }
    return 'system';
  }

  function readSavedTheme(): string {
    if (typeof window === 'undefined') return 'helical-ui';
    try {
      return localStorage.getItem(THEME_KEY) || 'helical-ui';
    } catch {
      /* storage unavailable */
    }
    return 'helical-ui';
  }
</script>

<RouteProgress />
{#if data.health && !data.health.ok}
  <MigrationNotice health={data.health} />
{:else}
  <AppShell tree={data.tree} site={data.site}>
    {@render children()}
  </AppShell>
  <LiveReload />
{/if}
