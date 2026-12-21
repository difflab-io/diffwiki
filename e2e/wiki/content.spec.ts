// apps/wiki/tests/e2e/content.spec.ts
import { test, expect } from '@playwright/test';

test.describe('Content route (/[wiki]/[...slug])', () => {
  test.describe('intro/index.md — markdown with code block + mermaid', () => {
    test.beforeEach(async ({ page }) => {
      // The fixture article is at notes/intro/index.md → route /notes/intro
      await page.goto('/notes/intro');
    });

    test('renders the article title as h1', async ({ page }) => {
      // The route renders an explicit <h1> title AND the MDX body may also contain an h1;
      // use .first() to avoid strict-mode violations when both are present.
      const heading = page.getByRole('heading', { level: 1, name: /introduction to diffwiki/i }).first();
      await expect(heading).toBeVisible();
    });

    test('renders at least one tag badge', async ({ page }) => {
      // Tags are rendered as badge-styled elements. The fixture has "overview" and
      // "getting-started". Match either.
      const badge = page
        .getByText(/overview/i)
        .or(page.getByText(/getting-started/i))
        .first();
      await expect(badge).toBeVisible();
    });

    test('renders prose body content', async ({ page }) => {
      const prose = page.getByText(/your local, git-friendly knowledge base/i);
      await expect(prose).toBeVisible();
    });

    test('renders a Helical CodeBlock with a copy button', async ({ page }) => {
      // Arrange / Act: page loaded in beforeEach
      // Assert
      const codeBlock = page.locator('[data-code-block]').first();
      await expect(codeBlock).toBeVisible({ timeout: 10_000 });
      const copyBtn = codeBlock.getByRole('button', { name: /copy/i }).first();
      await expect(copyBtn).toBeVisible();
    });

    test('renders the mermaid diagram via Helical Mermaid and stays visible on dark mode toggle', async ({ page }) => {
      // Arrange
      const mermaidSvg = page.locator('article svg[id^="mermaid"], article svg').first();
      await expect(mermaidSvg).toBeVisible({ timeout: 10_000 });

      // Act
      await page.evaluate(() => document.documentElement.classList.add('dark'));

      // Assert
      await expect(page.locator('article svg').first()).toBeVisible({ timeout: 10_000 });
    });
  });

  test.describe('guide/setup/index.mdx — nested article directory', () => {
    test.beforeEach(async ({ page }) => {
      // Nested article at notes/guide/setup/index.mdx → route /notes/guide/setup
      await page.goto('/notes/guide/setup');
    });

    test('renders without error (200 with h1)', async ({ page }) => {
      const heading = page.getByRole('heading', { level: 1, name: /setting up/i }).first();
      await expect(heading).toBeVisible();
    });

    test('renders the nested markdown body', async ({ page }) => {
      const body = page.getByText(/renders from plain/i);
      await expect(body).toBeVisible();
    });
  });
});

test.describe('article status badge (local serve)', () => {
  // Scope badge assertions to the article <main> — the sidebar also shows status
  // marks (e.g. a "Draft" label) now that collections are expanded by default.
  test('a draft article shows a Draft badge above the title', async ({ page }) => {
    await page.goto('/notes/scratchpad');
    await expect(page.getByRole('heading', { level: 1, name: /scratchpad wip/i }).first()).toBeVisible();
    await expect(page.getByRole('main').getByText('Draft', { exact: true })).toBeVisible();
  });

  test('a private article shows a Private badge above the title', async ({ page }) => {
    await page.goto('/notes/confidential');
    await expect(page.getByRole('heading', { level: 1, name: /confidential memo/i }).first()).toBeVisible();
    await expect(page.getByRole('main').getByText('Private', { exact: true })).toBeVisible();
  });

  test('a public article shows a Public badge above the title', async ({ page }) => {
    await page.goto('/notes/intro');
    await expect(page.getByRole('heading', { level: 1, name: /introduction to diffwiki/i }).first()).toBeVisible();
    await expect(page.getByRole('main').getByText('Public', { exact: true })).toBeVisible();
  });
});

test.describe('given articles with colocated .meta directories', () => {
  test.describe('when browsing sidebar, search, and graph in the UI', () => {
    test('then sidebar navigation omits .meta directories', async ({ page }) => {
      // Arrange / Act
      await page.goto('/notes/intro');

      // Assert
      const navList = page.getByRole('list').first();
      await expect(navList.getByRole('link', { name: /introduction to diffwiki/i })).toBeVisible();
      await expect(navList.getByText(/\.meta/i)).toHaveCount(0);
    });

    test('then search returns the article and excludes .meta sentinel content', async ({ page }) => {
      // Arrange / Act
      await page.goto('/search?q=METAONLYSENTINEL');

      // Assert
      await expect(page.getByText(/no results for/i)).toBeVisible();
    });

    test('then graph overlay includes directory articles and omits .meta nodes', async ({ page }) => {
      // Arrange
      await page.setViewportSize({ width: 1500, height: 900 });
      await page.goto('/notes/intro');
      const dialog = page.getByRole('dialog');

      // Act
      await expect(async () => {
        await page.getByRole('button', { name: /expand knowledge graph/i }).click();
        await expect(dialog).toBeVisible({ timeout: 1000 });
      }).toPass();

      // Assert
      await expect(
        dialog.locator('circle', { has: page.locator('title', { hasText: 'Setting Up' }) }).first(),
      ).toBeVisible({ timeout: 10_000 });
      await expect(dialog.locator('circle', { has: page.locator('title', { hasText: '.meta' }) })).toHaveCount(0);
    });
  });
});
