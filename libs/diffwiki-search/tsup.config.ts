import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/bm25.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  target: 'es2022',
  external: ['@vscode/ripgrep'],
  noExternal: [/^@diffwiki\/tsutils/, 'fzf'],
});
