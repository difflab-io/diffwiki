import { chmodSync } from 'node:fs';
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/bin.ts'],
  format: ['esm'],
  clean: true,
  target: 'es2022',
  banner: { js: '#!/usr/bin/env node' },
  noExternal: [/^@diffwiki\/tsutils/, /^@diffwiki\/tsinstall/, /^diffwiki-search/],
  async onSuccess() {
    chmodSync('dist/bin.js', 0o755);
  },
});
