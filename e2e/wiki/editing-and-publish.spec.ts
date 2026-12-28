import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { E2E_DIFFWIKI_HOME, E2E_SCREENSHOTS_DIR } from './global-setup';
// @ts-expect-error — plain-JS ESM sibling
import { seedFixtureHome } from './seed-fixture.mjs';

const EDIT_SLUG = 'edit-kb';
const RO_SLUG = 'ro-kb';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function seedEditableAndReadOnlyWikis(): void {
  const wikisFile = path.join(E2E_DIFFWIKI_HOME, 'wikis.json');
  const reg = JSON.parse(fs.readFileSync(wikisFile, 'utf8')) as { version: number; wikis: Record<string, unknown>[] };
  reg.wikis = reg.wikis.filter((w) => w.slug !== EDIT_SLUG && w.slug !== RO_SLUG);

  // 1. Writable Git wiki with published main + open learning/recipes branch + user/alice checkout
  const editRepo = path.join(E2E_DIFFWIKI_HOME, 'wikis', EDIT_SLUG, 'repo');
  fs.rmSync(path.join(E2E_DIFFWIKI_HOME, 'wikis', EDIT_SLUG), { recursive: true, force: true });
  fs.mkdirSync(path.join(editRepo, 'recipes', 'setup'), { recursive: true });
  git(editRepo, ['init', '-b', 'main']);
  git(editRepo, ['config', 'user.name', 'Alice']);
  git(editRepo, ['config', 'user.email', 'alice@example.test']);
  fs.writeFileSync(path.join(editRepo, 'diffwiki.yaml'), 'title: Editable KB\npath: .\n', 'utf8');
  fs.writeFileSync(
    path.join(editRepo, 'recipes', 'setup', 'index.md'),
    '---\ntitle: Setup Guide\ntags: [recipe]\n---\n\n# Setup Guide\n\nPublished main baseline prose.\n',
    'utf8',
  );
  git(editRepo, ['add', '-A']);
  git(editRepo, ['commit', '-m', 'docs(setup): seed published main']);

  // Create a learning/recipes draft branch with an unpublished proposal
  git(editRepo, ['checkout', '-b', 'learning/recipes']);
  fs.writeFileSync(
    path.join(editRepo, 'recipes', 'setup', 'index.md'),
    '---\ntitle: Setup Guide\ntags: [recipe]\n---\n\n# Setup Guide\n\nSystem learning proposal on learning/recipes.\n',
    'utf8',
  );
  git(editRepo, ['add', '-A']);
  git(editRepo, ['commit', '-m', 'docs(recipes): system learning draft']);

  // Switch primary checkout to user/alice at main (published default view must hide learning/recipes!)
  git(editRepo, ['checkout', '-B', 'user/alice', 'main']);

  reg.wikis.push({
    id: `path:${editRepo}#.`,
    slug: EDIT_SLUG,
    title: 'Editable KB',
    source: { kind: 'local', defaultBranch: 'main' },
    path: editRepo,
    repoRoot: editRepo,
    subPath: '.',
    managed: true,
    writable: true,
    createdAt: new Date().toISOString(),
  });

  // 2. Read-only Git wiki
  const roRepo = path.join(E2E_DIFFWIKI_HOME, 'wikis', RO_SLUG, 'repo');
  fs.rmSync(path.join(E2E_DIFFWIKI_HOME, 'wikis', RO_SLUG), { recursive: true, force: true });
  fs.mkdirSync(path.join(roRepo, 'docs', 'intro'), { recursive: true });
  git(roRepo, ['init', '-b', 'main']);
  git(roRepo, ['config', 'user.name', 'Maintainer']);
  git(roRepo, ['config', 'user.email', 'maint@example.test']);
  fs.writeFileSync(
    path.join(roRepo, 'docs', 'intro', 'index.md'),
    '---\ntitle: Read Only Intro\ntags: [docs]\n---\n\n# Read Only Intro\n\nSubscribers can read and view history.\n',
    'utf8',
  );
  git(roRepo, ['add', '-A']);
  git(roRepo, ['commit', '-m', 'docs: seed read-only wiki']);

  reg.wikis.push({
    id: `path:${roRepo}#.`,
    slug: RO_SLUG,
    title: 'Read-Only KB',
    source: { kind: 'remote', remoteUrl: 'https://github.com/oss/ro-kb.git', forge: 'github', defaultBranch: 'main' },
    path: path.join(roRepo, 'docs'),
    repoRoot: roRepo,
    subPath: 'docs',
    managed: true,
    writable: false,
    createdAt: new Date().toISOString(),
  });

  fs.writeFileSync(wikisFile, `${JSON.stringify(reg, null, 2)}\n`, 'utf8');
}

function restoreFixture(): void {
  fs.rmSync(path.join(E2E_DIFFWIKI_HOME, 'wikis', EDIT_SLUG), { recursive: true, force: true });
  fs.rmSync(path.join(E2E_DIFFWIKI_HOME, 'wikis', RO_SLUG), { recursive: true, force: true });
  seedFixtureHome(E2E_DIFFWIKI_HOME);
}

test.describe('given a live local wiki server with an open learning/recipes PR and a read-only wiki', () => {
  test.beforeAll(() => {
    seedEditableAndReadOnlyWikis();
    fs.mkdirSync(E2E_SCREENSHOTS_DIR, { recursive: true });
  });

  test.afterAll(() => {
    restoreFixture();
  });

  test('when opening the wiki, editing a published page, switching to learning draft via toolbar query params, editing, and publishing, then UI keeps drafts hidden by default, preserves query params across reload, and updates main cleanly', async ({
    page,
  }) => {
    // 1. Default view shows published main (hiding learning/recipes proposal) with original right gutter & toolbar lens menu
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${EDIT_SLUG}/recipes/setup`);
    await expect(page.getByText('Published main baseline prose.')).toBeVisible();
    await expect(page.getByText('System learning proposal on learning/recipes.')).toHaveCount(0);
    await expect(page.getByTestId('draft-lens-bar')).toBeVisible();
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
    await expect(page.locator('aside[aria-label="Page context"]')).toBeVisible();
    await expect(page.getByRole('main').getByText('Public', { exact: true })).toBeVisible();
    await expect(page.locator('header').getByText('Public', { exact: true })).toHaveCount(0);
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase5-default-published-view.png'),
      fullPage: true,
    });

    // 2. Click Edit in TopNav on published page -> defaults to Personal draft (user/alice)
    const editBtn = page.getByTestId('edit-article-button');
    const editor = page.getByTestId('article-editor');
    await expect(async () => {
      await editBtn.click();
      await expect(editor).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(page.getByTestId('editor-target-badge')).toContainText('user/alice');
    await page.getByTestId('editor-body-input').fill('# Setup Guide\n\nPersonal draft edit on user/alice.\n');
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase5-personal-editor.png'),
      fullPage: true,
    });
    await page.getByTestId('editor-save').click();
    await expect(page).toHaveURL(/[?&]draft=personal/);
    await expect(page.getByTestId('article-status-banner')).toContainText('user/alice');
    await expect(page.getByText('Personal draft edit on user/alice.')).toBeVisible();

    // 3. Switch to Learning: recipes lens via TopNav version menu -> updates URL query param and renders in same UI
    await page.getByTestId('draft-lens-trigger').click();
    await page.getByTestId('lens-learning').click();
    await expect(page).toHaveURL(/[?&]draft=learning(%3A|:)recipes/);
    await expect(page.getByText('System learning proposal on learning/recipes.')).toBeVisible();
    await expect(page.getByTestId('active-draft-badge')).toContainText('learning/recipes');
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase5-learning-draft-lens.png'),
      fullPage: true,
    });

    // Reloading directly on ?draft=learning:recipes preserves the draft view
    await page.reload();
    await expect(page.getByText('System learning proposal on learning/recipes.')).toBeVisible();
    await expect(page.getByTestId('active-draft-badge')).toContainText('learning/recipes');

    await page.getByTestId('edit-article-button').click();
    await expect(page.getByTestId('editor-target-badge')).toContainText('learning/recipes');
    await page.getByTestId('editor-body-input').fill('# Setup Guide\n\nRefined learning proposal ready to publish.\n');
    await page.getByTestId('editor-save').click();
    await expect(page.getByText('Refined learning proposal ready to publish.')).toBeVisible();

    // 4. Click Publish in TopNav from learning/recipes -> updates published main and clears ?draft
    await page.getByTestId('publish-page-button').click();
    await expect(page).not.toHaveURL(/[?&]draft=/);
    await expect(page.getByTestId('article-status-banner')).toContainText('Published recipes/setup to main');
    await expect(page.getByText('Refined learning proposal ready to publish.')).toBeVisible();
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase5-published-main-after.png'),
      fullPage: true,
    });
  });

  test('when opening a read-only wiki, then Edit and Publish stay hidden while History works', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${RO_SLUG}/intro`);
    await expect(page.getByRole('heading', { level: 1, name: 'Read Only Intro' })).toBeVisible();
    await expect(page.getByTestId('read-only-badge')).toBeVisible();
    await expect(page.getByTestId('edit-article-button')).toHaveCount(0);
    await expect(page.getByTestId('publish-page-button')).toHaveCount(0);

    const openHist = page.getByTestId('open-history-button');
    const drawer = page.getByTestId('version-history-drawer');
    await expect(async () => {
      await openHist.click();
      await expect(drawer).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(page.getByTestId('history-revision-item')).toHaveCount(1);
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase5-read-only-history.png'),
      fullPage: true,
    });
  });
});
