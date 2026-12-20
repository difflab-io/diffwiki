import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const lib = fileURLToPath(new URL('./src/lib', import.meta.url));

export default defineConfig({
  plugins: [svelte()],
  resolve: {
    conditions: ['browser'],
    alias: [{ find: /^\$lib\//, replacement: `${lib}/` }],
  },
  test: {
    include: ['src/**/*.spec.ts', 'tests/unit/**/*.test.ts', 'tests/e2e/**/*.test.ts', 'tests/*.e2e.test.ts'],
    environment: 'node',
    passWithNoTests: true,
  },
});
