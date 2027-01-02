import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { E2E_DIFFWIKI_HOME, E2E_SCREENSHOTS_DIR } from './global-setup';
// @ts-expect-error — plain-JS ESM sibling
import { seedFixtureHome } from './seed-fixture.mjs';

// fixtures --------------------------------------------------------------------

const HIST_SLUG = 'hist-kb';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function seedHistoryWiki(): { sha1: string; sha2: string; sha3: string; flatSha: string } {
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
    '---\ntitle: Seed Session Evidence\nkind: session-learning\nwiki: hist-kb\ncaptured_at: "2026-12-20T00:00:00.000Z"\n---\n\n## Session quote\n\nVerbatim evidence captured in commit one.\n',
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

  // Commit 3: update prose + add PR learning record with Before/Feedback/After, code diff, and .meta/artifacts/
  fs.mkdirSync(path.join(repoDir, 'recipes', 'setup', '.meta', 'artifacts'), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, 'recipes', 'setup', '.meta', 'artifacts', 'verification-after.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="80" viewBox="0 0 320 80"><rect width="320" height="80" rx="8" fill="#0f172a"/><text x="20" y="46" fill="#38bdf8" font-family="monospace" font-size="16">Setup Verified: 3/3 checks</text></svg>\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(repoDir, 'recipes', 'setup', '.meta', 'artifacts', 'report.md'),
    '# Setup Verification Report\n\nAll 3 smoke checks passed.\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(repoDir, 'recipes', 'setup', 'index.md'),
    '---\ntitle: Setup Recipe\ntags: [setup, recipe]\n---\n\n# Setup Recipe\n\nLatest updated prose from commit three.\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(repoDir, 'recipes', 'setup', '.meta', 'records', '20261224-pr-review.md'),
    [
      '---',
      'title: PR Review Clarification',
      'kind: pr-learning',
      'wiki: hist-kb',
      'captured_at: "2026-12-24T00:00:00.000Z"',
      '---',
      '',
      '## Summary',
      '',
      'Reviewer clarified recipe steps in PR #15 and added verified output proof.',
      '',
      '| Field | Value |',
      '| --- | --- |',
      '| **Project** | `difflab-io/hist-kb` |',
      '| **PR** | PR #15 |',
      '',
      '## Context',
      '',
      '### Review notes',
      '',
      '> **Reviewer (@alice):**',
      '> Show the exact config diff and attach the verification output.',
      '',
      '`recipes/setup.ts:12-20`',
      '',
      '```diff',
      '- const retries = 0;',
      '+ const retries = 3;',
      '```',
      '',
      '![Verified setup output](../artifacts/verification-after.svg)',
      '',
      '## References',
      '',
      '- [Full verification report](../artifacts/report.md)',
    ].join('\n'),
    'utf8',
  );
  git(repoDir, ['add', '-A']);
  git(repoDir, ['commit', '-m', 'docs(setup): clarify recipe steps (#15)']);
  const sha3 = git(repoDir, ['rev-parse', 'HEAD']);

  // Commit 4 & 5: pre-migration flat file next to a parent folder index.md, then migrated to directory layout
  fs.mkdirSync(path.join(repoDir, 'guides'), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, 'guides', 'index.md'),
    '---\ntitle: Guides Folder Index\n---\n\n# Guides Folder Index\n\nParent folder overview text.\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(repoDir, 'guides', 'flat-note.md'),
    '---\ntitle: Flat Pre-Migration Note\ntags: [guide]\n---\n\n# Flat Pre-Migration Note\n\nOriginal flat file body before directory migration.\n',
    'utf8',
  );
  git(repoDir, ['add', '-A']);
  git(repoDir, ['commit', '-m', 'docs(guides): add flat note beside folder index']);
  const flatSha = git(repoDir, ['rev-parse', 'HEAD']);

  fs.mkdirSync(path.join(repoDir, 'recipes', 'flat-note'), { recursive: true });
  git(repoDir, ['mv', 'guides/flat-note.md', 'recipes/flat-note/index.md']);
  git(repoDir, ['commit', '-m', 'chore(migrate): convert flat note to directory layout']);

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

  return { sha1, sha2, sha3, flatSha };
}

function restoreFixture(): void {
  fs.rmSync(path.join(E2E_DIFFWIKI_HOME, 'wikis', HIST_SLUG), { recursive: true, force: true });
  seedFixtureHome(E2E_DIFFWIKI_HOME);
}

// e2e -------------------------------------------------------------------------

test.describe('given a reader inspecting a page with renamed commit history and provenance records', () => {
  let shas: { sha1: string; sha2: string; sha3: string; flatSha: string };

  test.beforeAll(() => {
    shas = seedHistoryWiki();
  });

  test.afterAll(() => {
    restoreFixture();
  });

  test('when opening the provenance view and stepping through past versions in the History sidebar, then records flow inline with a meta breadcrumb and survive reload', async ({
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

    // Act — click Meta icon in TopNav -> navigates to dedicated /<wiki>/<slug>/meta route
    await expect(async () => {
      await metaBtn.click();
      await expect(page.getByTestId('meta-record-view')).toBeVisible({ timeout: 1000 });
    }).toPass();

    // Assert — /meta route, > meta breadcrumb, right gutter TOC has records + subheadings (no KnowledgeGraph), BOTH records flow inline
    await expect(page).toHaveURL(new RegExp(`/${HIST_SLUG}/recipes/setup/meta$`));
    await expect(page.locator('header nav')).toContainText('meta');
    const metaItems = page.getByTestId('meta-record-item');
    await expect(metaItems).toHaveCount(2);
    await expect(page.getByTestId('meta-record-view')).toContainText('Seed Session Evidence');
    await expect(page.getByTestId('meta-record-view')).toContainText('Verbatim evidence captured in commit one.');
    await expect(page.getByTestId('meta-record-view')).toContainText('PR Review Clarification');
    await expect(page.getByTestId('meta-record-view')).toContainText('Reviewer clarified recipe steps in PR #15');
    // Verify folded CodeBlock filename header + non-empty code content + embedded .meta/artifacts/ SVG image
    const codeBlock = page.locator('[data-testid="meta-record-view"] [data-code-block]').first();
    await expect(codeBlock).toBeVisible();
    await expect(codeBlock).toContainText('recipes/setup.ts:12-20');
    await expect(codeBlock).toContainText('const retries = 3;');
    const artifactImg = page.locator('[data-testid="meta-record-view"] img[alt="Verified setup output"]');
    await expect(artifactImg).toBeVisible();
    await expect(async () => {
      const loaded = await artifactImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);
      expect(loaded).toBe(true);
    }).toPass();
    const reportRes = await request.get(`/api/doc/${HIST_SLUG}/recipes/setup/meta/artifacts/report.md`);
    expect(reportRes.status()).toBe(200);
    expect(await reportRes.text()).toContain('All 3 smoke checks passed.');
    const toc = page.locator('aside[aria-label="Page context"] nav[aria-label="Table of contents"]');
    await expect(toc).toContainText('Seed Session Evidence');
    await expect(toc).toContainText('Session quote');
    await expect(toc).toContainText('PR Review Clarification');
    await expect(toc).toContainText('Review notes');
    await expect(
      page.locator('aside[aria-label="Page context"] button[aria-label="Open knowledge graph"]'),
    ).toHaveCount(0);

    fs.mkdirSync(E2E_SCREENSHOTS_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'version-history-meta.png'),
      fullPage: true,
    });

    // Reload directly on /<wiki>/<slug>/meta and verify continuous inline multi-record hydration
    await page.reload();
    await expect(page.getByTestId('meta-record-view')).toBeVisible();
    await expect(page.getByTestId('meta-record-item')).toHaveCount(2);
    await expect(page.locator('header nav')).toContainText('meta');

    // Return to article prose -> leaves /meta route
    await page.getByTestId('meta-back-to-article').click();
    await expect(page).toHaveURL(new RegExp(`/${HIST_SLUG}/recipes/setup$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Setup Recipe' })).toBeVisible();

    // Act — open History overlay sidebar via History icon in TopNav
    const drawer = page.getByTestId('version-history-drawer');
    await expect(async () => {
      await histBtn.click();
      await expect(drawer).toBeVisible({ timeout: 1000 });
    }).toPass();

    await expect(page.getByTestId('right-widget-history')).toHaveCount(0);
    await expect(page.getByTestId('history-revision-meta')).toHaveCount(0);
    await expect(page.getByTestId('history-revision-item')).toHaveCount(2);
    await expect(page.locator(`[data-testid="history-revision-item"][data-sha="${shas.sha2}"]`)).toHaveCount(0);

    // Select the oldest pre-rename commit (sha1) -> updates URL ?rev=<sha1>
    await page.locator(`[data-testid="history-revision-item"][data-sha="${shas.sha1}"]`).click();

    // Assert — Helical Notice + historical prose with overlay History sidebar open
    await expect(page).toHaveURL(new RegExp(`/${HIST_SLUG}/recipes/setup\\?rev=${shas.sha1}`));
    await expect(page.getByRole('heading', { level: 1, name: 'Legacy Setup Guide' })).toBeVisible();
    await expect(page.getByTestId('history-revision-prose')).toContainText(
      'Original pre-rename prose from commit one.',
    );
    await expect(page.getByTestId('history-revision-detail')).toContainText('guides/old-setup');

    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'version-history-drawer.png'),
      fullPage: true,
    });

    // Clicking the most recent revision item in History returns to the current version without the older-version Notice
    await page.locator(`[data-testid="history-revision-item"][data-sha="${shas.sha3}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/${HIST_SLUG}/recipes/setup$`));
    await expect(page.getByTestId('history-revision-detail')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Setup Recipe' })).toBeVisible();

    // Re-select sha1, then toggle Meta while on ?rev=<sha1> -> navigates to /meta?rev=<sha1> and shows ONLY the 1 record present at commit 1
    await page.locator(`[data-testid="history-revision-item"][data-sha="${shas.sha1}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/${HIST_SLUG}/recipes/setup\\?rev=${shas.sha1}`));
    await metaBtn.click();
    await expect(page).toHaveURL(new RegExp(`/${HIST_SLUG}/recipes/setup/meta\\?rev=${shas.sha1}`));
    await expect(page.locator('header nav')).toContainText('meta');
    await expect(page.getByTestId('meta-record-item')).toHaveCount(1);
    await expect(page.getByTestId('meta-record-view')).toContainText('Seed Session Evidence');
    await expect(page.getByTestId('meta-record-view')).toContainText('Added in commit');

    // Return to latest clears ?rev (staying on /meta shows 2 records), then Back to article restores current prose
    await page.getByTestId('history-return-latest').click();
    await expect(page).toHaveURL(new RegExp(`/${HIST_SLUG}/recipes/setup/meta$`));
    await expect(page.getByTestId('meta-record-item')).toHaveCount(2);

    await page.getByTestId('meta-back-to-article').click();
    await expect(page).toHaveURL(new RegExp(`/${HIST_SLUG}/recipes/setup$`));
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

  test('when viewing a pre-migration revision of a flat file beside a folder index.md, then the flat article renders instead of the folder index', async ({
    page,
  }) => {
    // Arrange & Act
    await page.goto(`/${HIST_SLUG}/recipes/flat-note?rev=${shas.flatSha}`);

    // Assert
    await expect(page.getByRole('heading', { level: 1, name: 'Flat Pre-Migration Note' })).toBeVisible();
    await expect(page.getByTestId('history-revision-prose')).toContainText(
      'Original flat file body before directory migration.',
    );
    await expect(page.getByTestId('history-revision-prose')).not.toContainText('Parent folder overview text.');
  });
});
