import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60_000,
    fileParallelism: process.env.DIFFWIKI_LIVE_E2E !== '1',
  },
});
