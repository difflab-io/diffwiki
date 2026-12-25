import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Live GitHub E2E files share one remote `difflab-io/diffwiki-e2e` main branch; run files sequentially to avoid PR merge races.
    fileParallelism: false,
  },
});
