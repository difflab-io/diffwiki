import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { E2E_DIFFWIKI_HOME, E2E_SCREENSHOTS_DIR } from './global-setup';
// @ts-expect-error — plain-JS ESM sibling
import { seedFixtureHome } from './seed-fixture.mjs';

const HIST_SLUG = 'hist-kb';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function seedHistoryWiki(): { sha1: string; sha2: string; sha3: string } {
  const repoDir = path.join(E2E_DIFFWIKI_HOME, 'wikis', HIST_SLUG, 'repo');
  fs.rmSync(path.join(E2E_DIFFWIKI_HOME, 'wikis', HIST_SLUG), { recursive: true, force: true });
  fs.mkdirSync(repoDir, { recursive: true });
  git(repoDir, ['init', '-b', 'main']);
  git(repoDir, ['config', 'user.name', 'Alice']);
  git(repoDir, ['config', 'user.email', 'alice@example.test']);

  // Commit 1: original pre-rename path + tracked learning record
  fs.mkdirSync(path.join(repoDir, 'guides', 'old-setup', '.meta', 'records'), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, 'guides', 'old-setup', 'index.md'),
    '---\ntitle: Legacy Setup Guide\ntags: [setup]\n---\n\n# Legacy Setup Guide\n\nOriginal pre-rename prose from commit one.\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(repoDir, 'guides', 'old-setup', '.meta', 'records', '20261220-seed-evidence.md'),
    '---\ntitle: Seed Session Evidence\nkind: session-learning\nwiki: hist-kb\ncaptured_at: "2026-12-20T00:00:00.000Z"\n---\n\nVerbatim evidence captured in commit one.\n',
    'utf8',
  );
  git(repoDir, ['add', '-A']);
  git(repoDir, ['commit', '-m', 'docs(setup): initial setup guide (#11)']);
  const sha1 = git(repoDir, ['rev-parse', 'HEAD']);

  // Commit 2: rename directory guides/old-setup -> recipes/setup
  fs.mkdirSync(path.join(repoDir, 'recipes'), { recursive: true });
  git(repoDir, ['mv', 'guides/old-setup', 'recipes/setup']);
  git(repoDir, ['commit', '-m', 'docs(setup): move setup under recipes (#12)']);
  const sha2 = git(repoDir, ['rev-parse', 'HEAD']);

  // Commit 3: update prose + add PR learning record
  fs.writeFileSync(
    path.join(repoDir, 'recipes', 'setup', 'index.md'),
    '---\ntitle: Setup Recipe\ntags: [setup, recipe]\n---\n\n# Setup Recipe\n\nLatest updated prose from commit three.\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(repoDir, 'recipes', 'setup', '.meta', 'records', '20261224-pr-review.md'),
    '---\ntitle: PR Review Clarification\nkind: pr-learning\nwiki: hist-kb\ncaptured_at: "2026-12-24T00:00:00.000Z"\n---\n\nReviewer clarified recipe steps in PR #15.\n',
    'utf8',
  );
  git(repoDir, ['add', '-A']);
  git(repoDir, ['commit', '-m', 'docs(setup): clarify recipe steps (#15)']);
  const sha3 = git(repoDir, ['rev-parse', 'HEAD']);

  // Register hist-kb in wikis.json
  const wikisFile = path.join(E2E_DIFFWIKI_HOME, 'wikis.json');
  const reg = JSON.parse(fs.readFileSync(wikisFile, 'utf8')) as { version: number; wikis: Record<string, unknown>[] };
  reg.wikis = reg.wikis.filter((w) => w.slug !== HIST_SLUG);
  reg.wikis.push({
    id: `path:${repoDir}#.`,
    slug: HIST_SLUG,
    title: 'History KB',
    source: { kind: 'local', defaultBranch: 'main' },
    path: repoDir,
    repoRoot: repoDir,
    subPath: '.',
    managed: true,
    writable: true,
    createdAt: new Date().toISOString(),
  });
  fs.writeFileSync(wikisFile, `${JSON.stringify(reg, null, 2)}\n`, 'utf8');

  return { sha1, sha2, sha3 };
}

function restoreFixture(): void {
  fs.rmSync(path.join(E2E_DIFFWIKI_HOME, 'wikis', HIST_SLUG), { recursive: true, force: true });
  seedFixtureHome(E2E_DIFFWIKI_HOME);
}

test.describe('given a seeded wiki with multi-commit renamed page history and .meta/records', () => {
  let shas: { sha1: string; sha2: string; sha3: string };

  test.beforeAll(() => {
    shas = seedHistoryWiki();
  });

  test.afterAll(() => {
    restoreFixture();
  });

  test('when toggling inline provenance meta and stepping through commits in the overlay History sidebar, then all meta records flow continuously inline with > meta breadcrumb and ?rev/?meta survive reload', async ({
    page,
    request,
  }) => {
    // Arrange
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${HIST_SLUG}/recipes/setup`);
    await expect(page.getByRole('heading', { level: 1, name: 'Setup Recipe' })).toBeVisible();
    await expect(page.getByText('Latest updated prose from commit three.')).toBeVisible();
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
    await expect(page.locator('aside[aria-label="Page context"]')).toBeVisible();

    // Verify Meta icon sits to the left of History icon in TopNav
    const metaBtn = page.getByTestId('toggle-meta-button');
    const histBtn = page.getByTestId('open-history-button');
    const [metaBox, histBox] = await Promise.all([metaBtn.boundingBox(), histBtn.boundingBox()]);
    expect(metaBox).not.toBeNull();
    expect(histBox).not.toBeNull();
    expect(metaBox!.x).toBeLessThan(histBox!.x);

    // Act — click Meta icon in TopNav on latest commit (which has 2 tracked provenance records)
    await expect(async () => {
      await metaBtn.click();
      await expect(page.getByTestId('meta-record-view')).toBeVisible({ timeout: 1000 });
    }).toPass();

    // Assert — URL ?meta=1, > meta breadcrumb, and BOTH provenance records flow continuously inline
    await expect(page).toHaveURL(/[?&]meta=1/);
    await expect(page.locator('header nav')).toContainText('meta');
    const metaItems = page.getByTestId('meta-record-item');
    await expect(metaItems).toHaveCount(2);
    await expect(page.getByTestId('meta-record-view')).toContainText('Seed Session Evidence');
    await expect(page.getByTestId('meta-record-view')).toContainText('Verbatim evidence captured in commit one.');
    await expect(page.getByTestId('meta-record-view')).toContainText('PR Review Clarification');
    await expect(page.getByTestId('meta-record-view')).toContainText('Reviewer clarified recipe steps in PR #15.');

    fs.mkdirSync(E2E_SCREENSHOTS_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'version-history-meta.png'),
      fullPage: true,
    });

    // Reload directly on ?meta=1 and verify continuous inline multi-record hydration
    await page.reload();
    await expect(page.getByTestId('meta-record-view')).toBeVisible();
    await expect(page.getByTestId('meta-record-item')).toHaveCount(2);
    await expect(page.locator('header nav')).toContainText('meta');

    // Return to article prose -> clears ?meta
    await page.getByTestId('meta-back-to-article').click();
    await expect(page).not.toHaveURL(/[?&]meta=/);
    await expect(page.getByRole('heading', { level: 1, name: 'Setup Recipe' })).toBeVisible();

    // Act — open History overlay sidebar via History icon in TopNav
    const drawer = page.getByTestId('version-history-drawer');
    await expect(async () => {
      await histBtn.click();
      await expect(drawer).toBeVisible({ timeout: 1000 });
    }).toPass();

    await expect(page.getByTestId('right-widget-history')).toHaveCount(0);
    await expect(page.getByTestId('history-revision-meta')).toHaveCount(0);
    await expect(page.getByTestId('history-revision-item')).toHaveCount(3);

    // Select the oldest pre-rename commit (sha1) -> updates URL ?rev=<sha1>
    await page.locator(`[data-testid="history-revision-item"][data-sha="${shas.sha1}"]`).click();

    // Assert — Helical Notice + historical prose with overlay History sidebar open
    await expect(page).toHaveURL(new RegExp(`[?&]rev=${shas.sha1}`));
    await expect(page.getByRole('heading', { level: 1, name: 'Legacy Setup Guide' })).toBeVisible();
    await expect(page.getByTestId('history-revision-prose')).toContainText(
      'Original pre-rename prose from commit one.',
    );
    await expect(page.getByTestId('history-revision-detail')).toContainText('guides/old-setup');

    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'version-history-drawer.png'),
      fullPage: true,
    });

    // Toggle Meta while on ?rev=<sha1> -> shows ONLY the 1 record present at commit 1
    await metaBtn.click();
    await expect(page).toHaveURL(new RegExp(`[?&]rev=${shas.sha1}.*[?&]meta=1`));
    await expect(page.locator('header nav')).toContainText('meta');
    await expect(page.getByTestId('meta-record-item')).toHaveCount(1);
    await expect(page.getByTestId('meta-record-view')).toContainText('Seed Session Evidence');
    await expect(page.getByTestId('meta-record-view')).toContainText('Added in commit');

    // Return to latest clears ?rev (staying on ?meta=1 shows 2 records), then Back to article restores current prose
    await page.getByTestId('history-return-latest').click();
    await expect(page).not.toHaveURL(/[?&]rev=/);
    await expect(page.getByTestId('meta-record-item')).toHaveCount(2);

    await page.getByTestId('meta-back-to-article').click();
    await expect(page).not.toHaveURL(/[?&]meta=/);
    await expect(page.getByRole('heading', { level: 1, name: 'Setup Recipe' })).toBeVisible();
    await expect(page.getByText('Latest updated prose from commit three.')).toBeVisible();

    const revApi = await request.get(`/api/doc/${HIST_SLUG}/recipes/setup/revisions/${shas.sha1}`);
    expect(revApi.status()).toBe(200);
    fs.writeFileSync(
      path.join(E2E_SCREENSHOTS_DIR, 'version-history-revision.json'),
      `${JSON.stringify(await revApi.json(), null, 2)}\n`,
      'utf8',
    );
  });
});
