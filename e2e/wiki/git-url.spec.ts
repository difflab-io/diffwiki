// e2e/wiki/git-url.spec.ts
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { E2E_DIFFWIKI_HOME, E2E_SCREENSHOTS_DIR } from './global-setup';
// @ts-expect-error — plain-JS ESM sibling
import { seedFixtureHome } from './seed-fixture.mjs';

function readRegisteredSlugs(): string[] {
  const raw = fs.readFileSync(path.join(E2E_DIFFWIKI_HOME, 'wikis.json'), 'utf8');
  const parsed = JSON.parse(raw) as { wikis: { slug: string }[] };
  return parsed.wikis.map((w) => w.slug);
}

function resetFixtureWikis(): void {
  const wikisRoot = path.join(E2E_DIFFWIKI_HOME, 'wikis');
  for (const name of fs.readdirSync(wikisRoot)) {
    if (name !== 'notes' && name !== 'devlog') {
      fs.rmSync(path.join(wikisRoot, name), { recursive: true, force: true });
    }
  }
  seedFixtureHome(E2E_DIFFWIKI_HOME);
}

test.describe('Git URL wiki loading', () => {
  test.afterAll(() => {
    resetFixtureWikis();
  });

  test.describe('given an offline remote repo with diffwiki.yaml', () => {
    test.beforeAll(() => {
      resetFixtureWikis();
    });

    test.describe('when visiting /github.com/e2e/valid-yaml', () => {
      test('clones, registers, and redirects to the loaded wiki', async ({ page }) => {
        // Arrange
        expect(readRegisteredSlugs()).not.toContain('valid-yaml');

        // Act
        await page.goto('/github.com/e2e/valid-yaml');
        await expect(page).toHaveURL(/\/valid-yaml$/);
        await expect(page.getByRole('heading', { level: 1, name: /valid yaml wiki/i }).first()).toBeVisible();
        await page.screenshot({
          path: path.join(E2E_SCREENSHOTS_DIR, 'git-url-loaded-wiki.png'),
          fullPage: true,
        });

        // Assert
        expect(readRegisteredSlugs()).toContain('valid-yaml');
        expect(fs.existsSync(path.join(E2E_DIFFWIKI_HOME, 'wikis', 'valid-yaml', 'repo', 'diffwiki.yaml'))).toBe(true);
      });

      test('revisiting the same Git URL reuses the registered wiki without duplicating it', async ({ page }) => {
        // Arrange
        const slugsBefore = readRegisteredSlugs();

        // Act
        await page.goto('/github.com/e2e/valid-yaml');

        // Assert
        await expect(page).toHaveURL(/\/valid-yaml$/);
        expect(readRegisteredSlugs()).toEqual(slugsBefore);
      });
    });
  });

  test.describe('given an offline remote repo with only a docs/ directory', () => {
    test('loads docs/ fallback via the homepage Add pill dialog', async ({ page }) => {
      // Arrange
      await page.goto('/');
      const addPill = page.getByTestId('add-wiki-pill');
      const form = page.getByTestId('open-git-url-form');
      await expect(async () => {
        await addPill.click();
        await expect(form).toBeVisible({ timeout: 1000 });
      }).toPass();
      const input = form.getByRole('textbox', { name: /open git repository url/i });

      // Act
      await input.fill('https://github.com/e2e/docs-only.git');
      await form.getByRole('button', { name: /open wiki/i }).click();

      // Assert
      await expect(page).toHaveURL(/\/docs-only$/, { timeout: 20_000 });
      await expect(page.getByRole('heading', { level: 1, name: /docs fallback wiki/i }).first()).toBeVisible();
      await expect(page.getByTestId('sidebar-active-wiki')).toHaveAttribute('data-wiki', 'docs-only');
      expect(readRegisteredSlugs()).toContain('docs-only');
    });
  });

  test.describe('given an offline remote repo with neither diffwiki.yaml nor docs/', () => {
    test('returns 422 WikiSourceNotFoundError and leaves no leftover clone directory', async ({ page }) => {
      // Arrange
      const wikisRoot = path.join(E2E_DIFFWIKI_HOME, 'wikis');
      const dirsBefore = new Set(fs.readdirSync(wikisRoot));

      // Act
      const response = await page.goto('/github.com/e2e/invalid-empty');
      await expect(page.getByTestId('wiki-source-error')).toBeVisible();
      await page.screenshot({
        path: path.join(E2E_SCREENSHOTS_DIR, 'git-url-invalid-source.png'),
        fullPage: true,
      });

      // Assert
      expect(response?.status()).toBe(422);
      expect(readRegisteredSlugs()).not.toContain('invalid-empty');
      const dirsAfter = new Set(fs.readdirSync(wikisRoot));
      expect([...dirsAfter].sort()).toEqual([...dirsBefore].sort());
    });
  });
});
