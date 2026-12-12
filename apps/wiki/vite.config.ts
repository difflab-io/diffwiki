import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const appRoot = fileURLToPath(new URL('.', import.meta.url));
const monorepoUiEntry = path.resolve(appRoot, '../../libs/ui/src/index.ts');
const vendoredUiEntry = path.resolve(appRoot, 'vendor/ui/index.ts');
const diffwikiUiEntry = existsSync(monorepoUiEntry) ? monorepoUiEntry : vendoredUiEntry;

export default defineConfig({
  resolve: {
    alias: {
      '@diffwiki/ui': diffwikiUiEntry,
    },
  },
  optimizeDeps: {
    exclude: ['diffwiki-core'],
  },
  ssr: {
    external: ['diffwiki-core', 'chokidar'],
  },
  plugins: [tailwindcss(), sveltekit()],
});
