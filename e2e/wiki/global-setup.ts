// e2e/wiki/global-setup.ts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error — plain-JS ESM sibling; shared with the static-export webServer.
import { seedFixtureHome } from './seed-fixture.mjs';

export const E2E_DIFFWIKI_HOME = '/tmp/diffwiki-e2e-home';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const E2E_SCREENSHOTS_DIR = path.resolve(__dirname, '../outputs/wiki/screenshots');

export default async function globalSetup(): Promise<void> {
  if (fs.existsSync(E2E_DIFFWIKI_HOME)) {
    fs.rmSync(E2E_DIFFWIKI_HOME, { recursive: true, force: true });
  }

  fs.mkdirSync(E2E_SCREENSHOTS_DIR, { recursive: true });
  seedFixtureHome(E2E_DIFFWIKI_HOME);
}
