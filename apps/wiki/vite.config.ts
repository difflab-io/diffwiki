import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const appRoot = fileURLToPath(new URL('.', import.meta.url));
const appPkg = JSON.parse(readFileSync(path.resolve(appRoot, 'package.json'), 'utf8')) as { version: string };
const monorepoUiEntry = path.resolve(appRoot, '../../libs/ui/src/index.ts');
const vendoredUiEntry = path.resolve(appRoot, 'vendor/ui/index.ts');
const diffwikiUiEntry = existsSync(monorepoUiEntry) ? monorepoUiEntry : vendoredUiEntry;

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appPkg.version),
  },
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
