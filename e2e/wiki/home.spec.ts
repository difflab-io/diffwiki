// e2e/wiki/home.spec.ts
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { E2E_SCREENSHOTS_DIR } from './global-setup';

test.describe('Home route (/)', () => {
  test.describe('given remembered writable and read-only wikis', () => {
    test.beforeEach(async ({ page }) => {
      await page.goto('/');
    });

    test('renders the diffwiki wordmark and search input', async ({ page }) => {
      // Arrange / Act: home route loaded in beforeEach
      // Assert
      await expect(page.getByRole('link', { name: /diffwiki/i }).first()).toBeVisible();
      const searchInput = page.getByRole('searchbox').or(page.getByPlaceholder(/search/i));
      await expect(searchInput.first()).toBeVisible();
    });

    test('renders sidebar Search button navigating to /search', async ({ page }) => {
      // Arrange
      const searchButton = page.getByRole('button', { name: /^search$/i });
      await expect(searchButton).toBeVisible();

      // Act / Assert
      await expect(async () => {
        await searchButton.click();
        await expect(page).toHaveURL(/\/search/, { timeout: 1000 });
      }).toPass();
    });

    test('renders remembered wiki pills with writable and read-only states', async ({ page }) => {
      // Arrange
      const pills = page.getByTestId('wiki-pills');
      const notesPill = pills.locator('a[data-wiki="notes"]');
      const devlogPill = pills.locator('a[data-wiki="devlog"]');

      // Act
      await expect(notesPill).toBeVisible();
      await expect(devlogPill).toBeVisible();
      await page.screenshot({
        path: path.join(E2E_SCREENSHOTS_DIR, 'home-remembered-wikis.png'),
        fullPage: true,
      });

      // Assert
      await expect(notesPill).toHaveAttribute('data-writable', 'true');
      await expect(notesPill.getByTestId('readonly-indicator')).toHaveCount(0);
      await expect(devlogPill).toHaveAttribute('data-writable', 'false');
      await expect(devlogPill.getByTestId('readonly-indicator')).toBeVisible();
    });

    test('opens the Helical UI Git URL dialog from the Add pill button', async ({ page }) => {
      // Arrange
      const addPill = page.getByTestId('add-wiki-pill');
      const form = page.getByTestId('open-git-url-form');
      await expect(addPill).toBeVisible();
      await expect(form).toBeHidden();

      // Act
      await expect(async () => {
        await addPill.click();
        await expect(form).toBeVisible({ timeout: 1000 });
      }).toPass();
      await page.screenshot({
        path: path.join(E2E_SCREENSHOTS_DIR, 'home-add-wiki-dialog.png'),
        fullPage: true,
      });

      // Assert
      await expect(form.getByRole('textbox', { name: /open git repository url/i })).toBeVisible();
    });

    test('renders the active wiki folders directly in the sidebar without a wrapper node', async ({ page }) => {
      // Arrange & Act: home route loaded in beforeEach
      const activeHeader = page.getByTestId('sidebar-active-wiki');
      const menu = page.locator('[data-sidebar="menu"]').first();

      // Assert
      await expect(activeHeader).toHaveAttribute('data-wiki', 'notes');
      await expect(menu.getByRole('link', { name: /introduction to diffwiki/i })).toBeVisible();
    });

    test('renames a wiki display name via dialog and reflects it across pills, sidebar, and breadcrumbs', async ({
      page,
      request,
    }) => {
      // Arrange
      await page.setViewportSize({ width: 1440, height: 900 });
      const renameTrigger = page.getByTestId('rename-wiki-pill-notes');
      const form = page.getByTestId('rename-wiki-form');
      await expect(renameTrigger).toBeVisible();

      try {
        // Act: open rename dialog from home pill and save a new display name
        await expect(async () => {
          await renameTrigger.click();
          await expect(form).toBeVisible({ timeout: 1000 });
        }).toPass();

        const input = form.getByRole('textbox', { name: /wiki display name/i });
        await input.fill('Personal Knowledge');
        await form.getByRole('button', { name: /save name/i }).click();
        await expect(form).toBeHidden();

        // Assert: homepage pill and sidebar active wiki update immediately
        await expect(page.getByTestId('wiki-pills').locator('a[data-wiki="notes"]')).toContainText(
          'Personal Knowledge',
        );
        await expect(page.getByTestId('sidebar-active-wiki')).toHaveText('Personal Knowledge');
        await page.screenshot({
          path: path.join(E2E_SCREENSHOTS_DIR, 'home-wiki-renamed.png'),
          fullPage: true,
        });

        // Navigate into an article and confirm breadcrumbs + sidebar reflect the updated display name
        await page.goto('/notes/intro');
        await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toContainText('Personal Knowledge');
        await expect(page.getByTestId('sidebar-active-wiki')).toHaveText('Personal Knowledge');
      } finally {
        // Restore original fixture display name for downstream specs
        await request.patch('/api/wikis/notes', { data: { title: 'notes' } });
      }
    });
  });
});
