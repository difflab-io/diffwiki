// e2e/wiki/search.spec.ts
import path from 'node:path';
import { test as base, expect } from '@playwright/test';
import { E2E_SCREENSHOTS_DIR } from './global-setup';

const test = base.extend<{ noClientErrors: void }>({
  noClientErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await use();
      expect(errors, `uncaught client-side errors:\n${errors.join('\n')}`).toEqual([]);
    },
    { auto: true },
  ],
});

test.describe('Search route (/search)', () => {
  test('reflects the query term from the URL in the results meta', async ({ page }) => {
    // Arrange / Act
    await page.goto('/search?q=intro');

    // Assert
    await expect(page.getByTestId('search-meta')).toContainText('intro');
  });

  test('renders an auto-focused query input on the page', async ({ page }) => {
    // Arrange / Act
    await page.goto('/search');

    // Assert
    const input = page.getByRole('searchbox').first();
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
  });

  test('renders the wiki filter menu with an "All wikis" option', async ({ page }) => {
    // Arrange
    await page.goto('/search?q=intro');
    const filter = page.getByRole('button', { name: /filter by wiki/i });
    const option = page.getByRole('menuitem', { name: /all wikis/i });

    // Act / Assert
    await expect(filter).toBeVisible();
    await expect(filter).toContainText(/all wikis/i);
    await expect(async () => {
      if (await option.isVisible()) return;
      await filter.click();
      await expect(option).toBeVisible({ timeout: 1000 });
    }).toPass();
  });

  test('mode menu always contains the native · bm25 option', async ({ page }) => {
    // Arrange
    await page.goto('/search?q=intro');
    const modeButton = page.getByRole('button', { name: /search mode/i });
    const option = page.getByRole('menuitem', { name: /native · bm25/i });

    // Act / Assert
    await expect(modeButton).toBeVisible();
    await expect(async () => {
      if (await option.isVisible()) return;
      await modeButton.click();
      await expect(option).toBeVisible({ timeout: 1000 });
    }).toPass();
  });

  test('mode menu button label matches the engine and type params when provided', async ({ page }) => {
    // Arrange / Act
    await page.goto('/search?q=intro&engine=native&type=basic');

    // Assert
    const modeButton = page.getByRole('button', { name: /search mode/i });
    await expect(modeButton).toBeVisible();
    await expect(modeButton).toContainText(/native · bm25/i);
  });

  test('renders either a results list or a no-results message for a non-empty query', async ({ page }) => {
    // Arrange / Act
    await page.goto('/search?q=intro');

    // Assert
    const results = page.getByTestId('search-results');
    const noResults = page.getByText(/no results for/i);
    await expect(results.or(noResults).first()).toBeVisible();
  });

  test('wiki filter restricts results to that wiki and prefix filters to nested folders', async ({ page }) => {
    // Arrange
    const results = page.getByTestId('search-results');

    // Act / Assert: unfiltered search surfaces both wikis
    await page.goto('/search?q=diffwiki');
    await expect(results).toBeVisible();
    await expect(results.locator('li[data-wiki="notes"]').first()).toBeVisible();
    await expect(results.locator('li[data-wiki="devlog"]').first()).toBeVisible();

    // Act / Assert: filtered by wiki `notes`
    await page.goto('/search?q=diffwiki&w=notes');
    await expect(results).toBeVisible();
    await expect(results.locator('li[data-wiki="notes"]').first()).toBeVisible();
    await expect(results.locator('li[data-wiki="devlog"]')).toHaveCount(0);

    // Act / Assert: filtered by wiki `devlog`
    await page.goto('/search?q=diffwiki&w=devlog');
    await expect(results).toBeVisible();
    await expect(results.locator('li[data-wiki="devlog"]').first()).toBeVisible();
    await expect(results.locator('li[data-wiki="notes"]')).toHaveCount(0);

    // Act / Assert: filtered by wiki `notes` + folder prefix `svelte`
    await page.goto('/search?q=diffwiki&w=notes&prefix=svelte');
    await expect(results).toBeVisible();
    await expect(page.getByTestId('wiki-filter-pill')).toBeVisible();
    await expect(page.getByTestId('prefix-filter-pill')).toContainText('svelte/');
    await expect(results.locator('li[data-wiki="notes"][data-slug="svelte/runes"]')).toHaveCount(1);
    await expect(results.locator('li[data-wiki="notes"][data-slug="intro"]')).toHaveCount(0);
    await expect(results.locator('li[data-wiki="devlog"]')).toHaveCount(0);
    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'search-wiki-prefix-filter.png'),
      fullPage: true,
    });
  });

  test('shows a hint when the query is empty', async ({ page }) => {
    // Arrange / Act
    await page.goto('/search');

    // Assert
    await expect(page.getByText(/search from the bar above/i)).toBeVisible();
  });

  test('navigates from the home search box to /search with the query in the URL', async ({ page }) => {
    // Arrange
    await page.goto('/');
    const searchInput = page.getByRole('searchbox').first();
    await expect(searchInput).toBeVisible();

    // Act
    await searchInput.fill('diffwiki');
    await searchInput.press('Enter');

    // Assert
    await expect(page).toHaveURL(/\/search\?.*q=diffwiki/);
    await expect(page.getByTestId('search-meta')).toContainText('diffwiki');
  });

  test('⌘K on /search keeps the active query instead of wiping it', async ({ page }) => {
    // Arrange
    await page.goto('/search?q=intro');
    await expect(page.getByTestId('search-meta')).toContainText('intro');

    // Act
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${modifier}+k`);

    // Assert
    await expect(page).toHaveURL(/\/search\?.*q=intro/);
    await expect(page.getByRole('searchbox').first()).toBeFocused();
  });
});
