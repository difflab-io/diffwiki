import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import adapterNode from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const appRoot = fileURLToPath(new URL('.', import.meta.url));
const monorepoUiEntry = path.resolve(appRoot, '../../libs/ui/src/index.ts');
const vendoredUiEntry = path.resolve(appRoot, 'vendor/ui/index.ts');
const diffwikiUiEntry = existsSync(monorepoUiEntry) ? monorepoUiEntry : vendoredUiEntry;

const rawBase = (process.env.DIFFWIKI_BASE || '').trim().replace(/\/+$/, '');
const base = rawBase === '' || rawBase === '/' ? '' : rawBase.startsWith('/') ? rawBase : `/${rawBase}`;
const out = process.env.DIFFWIKI_OUT_DIR || 'dist';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapterNode({ out }),
    appDir: 'assets',
    paths: {
      base,
      relative: false,
    },
    alias: {
      '@diffwiki/ui': diffwikiUiEntry,
    },
  },
};

export default config;
