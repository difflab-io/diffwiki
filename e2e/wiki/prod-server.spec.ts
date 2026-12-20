import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { PROD_URL } from './playwright.config';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const wikiOutputsDir = path.join(repoRoot, 'e2e/outputs/wiki');
const wikiServerBin = path.join(repoRoot, 'apps/wiki/bin/wiki-server.mjs');

async function findFreePort(start: number): Promise<number> {
  const isFree = (port: number) =>
    new Promise<boolean>((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(port, '127.0.0.1');
    });
  for (let p = start; p < start + 100; p += 1) {
    if (await isFree(p)) return p;
  }
  throw new Error('no free port found');
}

async function waitForHealth(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not become healthy at ${url}`);
}

/**
 * Exercises the BUILT production server (the published `diffwiki-app` bin), not
 * the vite dev server. Catches bin-only regressions the dev suite can't see:
 *   - the bin must serve dist/client/ static assets (else the app can't hydrate)
 *   - server routes must not 500 (e.g. a bundled js-yaml 4 breaking frontmatter)
 */
test.describe('production server (bin)', () => {
  test('serves routes without 500 and SSR-renders highlighted code', async ({ request }) => {
    for (const route of ['/', '/notes', '/notes/intro']) {
      const res = await request.get(PROD_URL + route);
      expect(res.status(), `${route} status`).toBe(200);
    }
    const html = await (await request.get(PROD_URL + '/notes/intro')).text();
    expect(html, 'article HTML contains Shiki-highlighted code').toContain('class="shiki');
  });

  test('serves the built client assets', async ({ request }) => {
    const home = await (await request.get(PROD_URL + '/')).text();
    const asset = home.match(/\/assets\/[^"]+\.js/)?.[0];
    expect(asset, 'home references a built client JS asset').toBeTruthy();
    expect((await request.get(PROD_URL + asset!)).status(), 'client asset served').toBe(200);
    expect((await request.get(PROD_URL + '/favicon.svg')).status(), 'favicon served').toBe(200);
  });

  test('hydrates: article renders code + copy button with no failed asset requests', async ({ page }) => {
    const host = new URL(PROD_URL).host;
    const failed: string[] = [];
    page.on('response', (r) => {
      const u = new URL(r.url());
      if (u.host === host && r.status() >= 400) failed.push(`${r.status()} ${u.pathname}`);
    });

    await page.goto(PROD_URL + '/notes/intro', { waitUntil: 'load' });
    const codeBlock = page.locator('[data-code-block]').first();
    await expect(codeBlock).toBeVisible({ timeout: 10_000 });
    await expect(codeBlock.getByRole('button', { name: /copy/i }).first()).toBeVisible();
    expect(failed, 'no 4xx/5xx from the production server').toEqual([]);
  });

  test.describe('given a running production server', () => {
    let healthStatus: number;
    let healthBody: {
      ok: boolean;
      version: string;
      home: string;
      status: { state: string; targetVersion: string };
    };

    test.beforeAll(async ({ request }) => {
      // Arrange & Act
      const res = await request.get(`${PROD_URL}/api/health`);
      healthStatus = res.status();
      healthBody = await res.json();
      await fs.mkdir(wikiOutputsDir, { recursive: true });
      await fs.writeFile(path.join(wikiOutputsDir, 'health.json'), `${JSON.stringify(healthBody, null, 2)}\n`, 'utf8');
    });

    test.describe('when requesting GET /api/health', () => {
      test('then status is 200 JSON with version and home', () => {
        // Assert
        expect(healthStatus).toBe(200);
        expect(healthBody.ok).toBe(true);
        expect(healthBody.version).toMatch(/^\d+\.\d+\.\d+/);
        expect(healthBody.home.length).toBeGreaterThan(0);
      });

      test('then status.state reports current', () => {
        // Assert
        expect(['current', 'fresh']).toContain(healthBody.status.state);
      });
    });
  });

  test.describe('given a production server started on a pending-migration home', () => {
    let tempHome: string;
    let configBefore: string;
    let serverProc: ChildProcess;
    let serverUrl: string;
    const appLogEvents: Array<{ timestamp: string; stream: string; line: string }> = [];

    test.beforeAll(async () => {
      // Arrange
      tempHome = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-e2e-mig-home-')));
      await fs.mkdir(path.join(tempHome, 'collections', 'notes'), { recursive: true });
      await fs.writeFile(path.join(tempHome, 'collections', 'notes', 'hello.md'), '# Legacy\n', 'utf8');
      await fs.writeFile(
        path.join(tempHome, 'registry.json'),
        JSON.stringify({
          version: 1,
          collections: [{ name: 'notes', type: 'global', path: path.join(tempHome, 'collections', 'notes') }],
        }),
        'utf8',
      );
      configBefore = JSON.stringify({ version: '0.19.0' }, null, 2);
      await fs.writeFile(path.join(tempHome, 'config.json'), configBefore, 'utf8');

      const port = await findFreePort(4460);
      serverUrl = `http://127.0.0.1:${port}`;
      serverProc = spawn('node', [wikiServerBin, '--port', String(port)], {
        env: {
          ...process.env,
          DIFFWIKI_HOME: tempHome,
          DIFFWIKI_LOG: 'debug',
          DIFFWIKI_TEST_MIGRATION_SPEC: 'collections-to-wikis:0.0.0:0.99.0',
          HOST: '127.0.0.1',
          PORT: String(port),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const capture = (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
        for (const line of chunk.toString('utf8').split(/\r?\n/)) {
          if (line.trim()) appLogEvents.push({ timestamp: new Date().toISOString(), stream, line });
        }
      };
      serverProc.stdout?.on('data', capture('stdout'));
      serverProc.stderr?.on('data', capture('stderr'));
      await waitForHealth(serverUrl);
    });

    test.afterAll(async () => {
      serverProc.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        serverProc.once('close', () => resolve());
        setTimeout(() => {
          serverProc.kill('SIGKILL');
          resolve();
        }, 2000);
      });
      await fs.mkdir(wikiOutputsDir, { recursive: true });
      await fs.writeFile(
        path.join(wikiOutputsDir, 'app.log.jsonl'),
        `${appLogEvents.map((e) => JSON.stringify(e)).join('\n')}\n`,
        'utf8',
      );
      await fs.writeFile(
        path.join(wikiOutputsDir, 'app.pretty.log'),
        [
          '=== Production Server (Pending Migration Home) Debug Log ===',
          `Server URL: ${serverUrl}`,
          `Temp Home:  ${tempHome}`,
          '',
          ...appLogEvents.map((e) => `${e.timestamp} [${e.stream}] ${e.line}`),
          '',
        ].join('\n'),
        'utf8',
      );
      await fs.rm(tempHome, { recursive: true, force: true });
    });

    test.describe('when loading the home page', () => {
      test('then MigrationNotice renders with the diffwiki migrate command', async ({ page, request }) => {
        // Act
        const apiRes = await request.get(`${serverUrl}/api/collections`);
        await page.goto(serverUrl, { waitUntil: 'networkidle' });
        const notice = page.getByTestId('migration-notice');
        await expect(notice).toBeVisible();

        await fs.mkdir(wikiOutputsDir, { recursive: true });
        await page.screenshot({ path: path.join(wikiOutputsDir, 'migration-notice.png'), fullPage: true });

        // Assert
        expect(apiRes.status()).toBe(503);
        await expect(page.getByTestId('migration-command')).toHaveText('diffwiki migrate');
        await expect(notice).toContainText('collections-to-wikis');
      });

      test('then config.json and legacy files on disk stay untouched', async () => {
        // Assert
        const configAfter = await fs.readFile(path.join(tempHome, 'config.json'), 'utf8');
        const legacyArticle = await fs.readFile(path.join(tempHome, 'collections', 'notes', 'hello.md'), 'utf8');
        expect(configAfter).toBe(configBefore);
        expect(legacyArticle).toBe('# Legacy\n');
      });
    });
  });
});
