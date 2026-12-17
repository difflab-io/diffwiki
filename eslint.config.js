import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  // SvelteKit app (apps/wiki) and private UI library (libs/ui) — browser globals
  {
    files: ['apps/wiki/**/*.ts', 'libs/ui/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },
  {
    ignores: [
      '**/dist/',
      '**/dist-static/',
      '**/dist-static-bp/',
      '**/node_modules/',
      '**/vendor/',
      '**/.svelte-kit/',
      '**/.output/',
    ],
  },
);
