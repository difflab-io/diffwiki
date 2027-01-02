import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { E2E_DIFFWIKI_HOME, E2E_SCREENSHOTS_DIR } from './global-setup';
import { STATIC_URL } from './playwright.config';
// @ts-expect-error — plain-JS ESM sibling
import { seedFixtureHome } from './seed-fixture.mjs';

// fixtures --------------------------------------------------------------------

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

// e2e -------------------------------------------------------------------------

test.describe('given a contributor browsing a writable wiki with pending drafts and a read-only wiki', () => {
  test.beforeAll(() => {
    seedEditableAndReadOnlyWikis();
    fs.mkdirSync(E2E_SCREENSHOTS_DIR, { recursive: true });
  });

  test.afterAll(() => {
    restoreFixture();
  });

  test('when editing in HTMD visual and source modes, saving, resolving a 409 conflict, and publishing, then drafts persist cleanly and main updates', async ({
    page,
    request,
  }) => {
    // 1. Default view shows published main (hiding learning/recipes proposal) with Edit button ready
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${EDIT_SLUG}/recipes/setup`);
    await expect(page.getByText('Published main baseline prose.')).toBeVisible();
    await expect(page.getByText('System learning proposal on learning/recipes.')).toHaveCount(0);
    await expect(page.getByTestId('draft-lens-bar')).toBeVisible();
    await expect(page.getByTestId('edit-article-button')).toBeVisible();
    await expect(page.getByTestId('article-editor')).toHaveCount(0);
    await expect(page.locator('aside[aria-label="Page context"]')).toBeVisible();
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase5-default-published-view.png'),
      fullPage: true,
    });

    // 2. Click Edit -> open HTMD graphical editor, edit title, tags, prose, and insert table
    await page.getByTestId('edit-article-button').click();
    await expect(page.getByTestId('article-editor')).toBeVisible();
    await expect(page.getByTestId('htmd-visual-editor')).toBeVisible();

    await page.getByTestId('editor-title-input').fill('Setup Guide Revised');
    const tagsInput = page.getByTestId('editor-tags-input');
    await tagsInput.fill('htmd');
    await tagsInput.press('Enter');

    const visual = page.getByTestId('htmd-visual-editor');
    await visual.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Graphical HTMD draft edit on user/alice.');

    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase2-htmd-visual-editor.png'),
      fullPage: true,
    });

    // Toggle to Markdown source mode and add a GFM table + verify visual text round-tripped
    await page.getByTestId('htmd-mode-source').click();
    const sourceArea = page.getByTestId('htmd-source-editor');
    await expect(sourceArea).toBeVisible();
    const currentSource = await sourceArea.inputValue();
    expect(currentSource).toContain('Graphical HTMD draft edit on user/alice.');
    await sourceArea.fill(`${currentSource.trimEnd()}\n\n| Step | Status |\n| --- | --- |\n| Edit | Ready |\n`);
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase2-htmd-source-mode.png'),
      fullPage: true,
    });

    // Toggle back to Visual mode to confirm the GFM table renders graphically, then save draft
    await page.getByTestId('htmd-mode-visual').click();
    await expect(page.getByTestId('htmd-visual-editor').locator('table')).toBeVisible();
    await page.getByTestId('editor-save-button').click();

    await expect(page.getByTestId('article-editor')).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]draft=personal/);
    await expect(page.getByRole('heading', { level: 1, name: 'Setup Guide Revised' })).toBeVisible();
    await expect(page.getByTestId('article-tags')).toContainText('htmd');
    await expect(page.getByText('Graphical HTMD draft edit on user/alice.')).toBeVisible();
    await expect(page.locator('main table')).toContainText('Ready');
    await expect(page.getByTestId('active-draft-badge')).toContainText('user/alice');
    await expect(page.getByTestId('article-status-banner')).toContainText('Saved draft on user/alice');
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase2-saved-personal-draft.png'),
      fullPage: true,
    });

    // Reloading on ?draft=personal preserves the saved HTMD edits
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Setup Guide Revised' })).toBeVisible();
    await expect(page.getByText('Graphical HTMD draft edit on user/alice.')).toBeVisible();

    // 3. Switch to Learning: recipes lens -> verify overlap banner, trigger 409 conflict recovery, then publish
    await page.getByTestId('draft-lens-trigger').click();
    await page.getByTestId('lens-learning').click();
    await expect(page).toHaveURL(/[?&]draft=learning(%3A|:)recipes/);
    await expect(page.getByText('System learning proposal on learning/recipes.')).toBeVisible();
    await expect(page.getByTestId('active-draft-badge')).toContainText('learning/recipes');
    await expect(page.getByTestId('draft-overlap-banner')).toBeVisible();
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase5-learning-draft-lens.png'),
      fullPage: true,
    });

    // Open editor on learning/recipes, then advance learning/recipes behind the scenes to trigger 409 conflict
    await page.getByTestId('edit-article-button').click();
    await expect(page.getByTestId('article-editor')).toBeVisible();

    const concurrentPut = await request.put(`/api/drafts/${EDIT_SLUG}/recipes/setup`, {
      data: {
        title: 'Setup Guide',
        body: '# Setup Guide\n\nConcurrent update on learning/recipes.\n',
        selector: { scope: 'learning', topic: 'recipes' },
      },
    });
    expect(concurrentPut.status()).toBe(200);

    await page.getByTestId('htmd-mode-source').click();
    await page.getByTestId('htmd-source-editor').fill('My local conflicting edit.\n');
    await page.getByTestId('editor-save-button').click();

    await expect(page.getByTestId('editor-conflict-banner')).toBeVisible();
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase2-conflict-banner.png'),
      fullPage: true,
    });

    // Reload latest from conflict banner, confirm concurrent update loaded in source & visual mode, then cancel back
    await page.getByTestId('editor-conflict-reload').click();
    await expect(page.getByTestId('editor-conflict-banner')).toHaveCount(0);
    await expect(page.getByTestId('htmd-source-editor')).toHaveValue(/Concurrent update on learning\/recipes\./);
    await page.getByTestId('htmd-mode-visual').click();
    await expect(page.getByTestId('htmd-visual-editor')).toContainText('Concurrent update on learning/recipes.');
    await page.getByTestId('editor-cancel-button').click();
    await expect(page.getByTestId('article-editor')).toHaveCount(0);

    // 4. Click Publish in TopNav from learning/recipes -> updates published main and clears ?draft
    await page.getByTestId('publish-page-button').click();
    await expect(page).not.toHaveURL(/[?&]draft=/);
    await expect(page.getByTestId('article-status-banner')).toContainText('Published recipes/setup to main');
    await expect(page.getByText('Concurrent update on learning/recipes.')).toBeVisible();
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'phase5-published-main-after.png'),
      fullPage: true,
    });
  });

  test('when opening a read-only wiki, then edit and draft mutation controls stay hidden and PUT returns 403 while version history remains accessible', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${RO_SLUG}/intro`);
    await expect(page.getByRole('heading', { level: 1, name: 'Read Only Intro' })).toBeVisible();
    await expect(page.getByTestId('read-only-badge')).toBeVisible();
    await expect(page.getByTestId('edit-article-button')).toHaveCount(0);
    await expect(page.getByTestId('discard-draft-button')).toHaveCount(0);
    await expect(page.getByTestId('publish-page-button')).toHaveCount(0);

    const denied = await request.put(`/api/drafts/${RO_SLUG}/intro`, {
      data: { title: 'Read Only Intro', body: '# Blocked\n', selector: { scope: 'personal' } },
    });
    expect(denied.status()).toBe(403);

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

  test('when opening the static export, then edit and rename controls stay absent and zero /api/* requests fire', async ({
    page,
  }) => {
    const apiRequests: string[] = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname.startsWith('/api/')) {
        apiRequests.push(req.url());
      }
    });

    await page.goto(`${STATIC_URL}/`);
    await expect(page.getByTestId('wiki-pills')).toBeVisible();
    await expect(page.getByTestId('rename-wiki-pill-notes')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-rename-wiki-button')).toHaveCount(0);

    await page.goto(`${STATIC_URL}/notes/intro`);
    await expect(page.getByRole('heading', { level: 1, name: /introduction to diffwiki/i })).toBeVisible();
    await expect(page.getByTestId('edit-article-button')).toHaveCount(0);
    await expect(page.getByTestId('article-editor')).toHaveCount(0);
    expect(apiRequests).toEqual([]);
  });
});
