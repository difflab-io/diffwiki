import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const E2E_DEV_PORT = Number(process.env.E2E_DEV_PORT ?? 3100);
const E2E_PROD_PORT = Number(process.env.E2E_PROD_PORT ?? 4400);
const E2E_STATIC_PORT = Number(process.env.E2E_STATIC_PORT ?? 5055);

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${E2E_DEV_PORT}`;
export const PROD_URL = `http://127.0.0.1:${E2E_PROD_PORT}`;
export const STATIC_URL = process.env.STATIC_URL ?? `http://127.0.0.1:${E2E_STATIC_PORT}`;

const E2E_DIFFWIKI_HOME = '/tmp/diffwiki-e2e-home';
const E2E_REMOTES_DIR = '/tmp/diffwiki-e2e-remotes';
const E2E_GITCONFIG = path.join(E2E_REMOTES_DIR, 'gitconfig');
const E2E_SHIM_BIN = path.join(E2E_REMOTES_DIR, 'bin');

const offlineGitEnv = {
  DIFFWIKI_HOME: E2E_DIFFWIKI_HOME,
  DIFFWIKI_LOG: 'debug',
  GIT_CONFIG_GLOBAL: E2E_GITCONFIG,
  GIT_CONFIG_NOSYSTEM: '1',
  PATH: `${E2E_SHIM_BIN}:${process.env.PATH ?? ''}`,
};

export default defineConfig({
  testDir: '.',
  outputDir: '../outputs/wiki',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  globalSetup: './global-setup.ts',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : [
        {
          command: `mkdir -p ../outputs/wiki/screenshots && bun run --cwd ../../apps/wiki dev:e2e -- --port ${E2E_DEV_PORT} > ../outputs/wiki/server.log 2>&1`,
          url: BASE_URL,
          reuseExistingServer: !process.env.CI && !process.env.E2E_DEV_PORT,
          timeout: 120_000,
          env: { ...offlineGitEnv, DIFFWIKI_FORCE_BUILD: '1' },
        },
        {
          command: `node ../../apps/wiki/bin/wiki-server.mjs --port ${E2E_PROD_PORT}`,
          url: PROD_URL,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          env: { ...offlineGitEnv, HOST: '127.0.0.1' },
        },
        {
          command: `node seed-fixture.mjs && node ../../apps/wiki/bin/export.mjs --out ../../apps/wiki/dist-site-e2e --base / && node ../../apps/wiki/bin/serve-static.mjs ../../apps/wiki/dist-site-e2e --port ${E2E_STATIC_PORT}`,
          url: STATIC_URL,
          reuseExistingServer: !process.env.CI,
          timeout: 300_000,
          env: { DIFFWIKI_HOME: E2E_DIFFWIKI_HOME, DIFFWIKI_FORCE_BUILD: '1' },
        },
      ],
});
