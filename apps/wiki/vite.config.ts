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

const monorepoTsutilsDir = path.resolve(appRoot, '../../libs/tsutils/src');
const vendoredTsutilsDir = path.resolve(appRoot, 'vendor/tsutils');
const tsutilsDir = existsSync(monorepoTsutilsDir) ? monorepoTsutilsDir : vendoredTsutilsDir;

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appPkg.version),
  },
  resolve: {
    alias: {
      '@diffwiki/ui': diffwikiUiEntry,
      '@diffwiki/tsutils/logx': path.join(tsutilsDir, 'logx.ts'),
      '@diffwiki/tsutils/pathx': path.join(tsutilsDir, 'pathx.ts'),
      '@diffwiki/tsutils/service': path.join(tsutilsDir, 'service.ts'),
      '@diffwiki/tsutils/slug': path.join(tsutilsDir, 'slug.ts'),
    },
  },
  optimizeDeps: {
    exclude: ['diffwiki-core'],
  },
  ssr: {
    noExternal: [/^diffwiki-search/],
    external: ['diffwiki-core', 'chokidar'],
  },
  plugins: [tailwindcss(), sveltekit()],
});
