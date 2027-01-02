import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const appRoot = fileURLToPath(new URL('.', import.meta.url));
const appPkg = JSON.parse(readFileSync(path.resolve(appRoot, 'package.json'), 'utf8')) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appPkg.version),
  },
  optimizeDeps: {
    exclude: ['diffwiki-core', 'shiki'],
  },
  server: {
    watch: {
      ignored: ['**/.tmp/**'],
    },
  },
  ssr: {
    noExternal: [/^@diffwiki\//, /^diffwiki-search/, /^diffwiki-graph/],
    external: ['diffwiki-core', 'chokidar', '@vscode/ripgrep'],
  },
  plugins: [tailwindcss(), sveltekit()],
});
