import adapterNode from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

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
  },
};

export default config;
