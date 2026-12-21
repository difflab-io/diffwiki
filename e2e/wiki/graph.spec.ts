import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { E2E_SCREENSHOTS_DIR } from './global-setup';

async function openOverlay(page: Page) {
  const expandButton = page.getByRole('button', { name: /expand knowledge graph/i });
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    await expandButton.click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  return dialog;
}

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

test.describe('Knowledge graph', () => {
  test.beforeEach(async ({ page }) => {
    // The right-hand aside (graph + TOC) only renders at the desktop breakpoint
    // (>= 84rem ≈ 1344px), so use a wide viewport.
    await page.setViewportSize({ width: 1500, height: 900 });
    await page.goto('/notes/intro');
  });

  test('renders the graph panel above the TOC', async ({ page }) => {
    // Arrange / Act: loaded in beforeEach
    const preview = page.getByRole('img', { name: /knowledge graph/i }).first();

    // Assert
    await expect(preview).toBeVisible();
    await expect(page.getByRole('button', { name: /expand knowledge graph/i })).toBeAttached();
  });

  test('expands to the full-screen overlay with aligned top-right close button and zero toolbar overlap', async ({
    page,
  }) => {
    // Arrange / Act
    const dialog = await openOverlay(page);
    const svg = dialog.getByRole('img', { name: /knowledge graph/i });
    const scopeGroup = dialog.getByRole('radiogroup', { name: /graph scope/i });
    const modeGroup = dialog.getByRole('radiogroup', { name: /graph mode/i });
    const recenterButton = dialog.getByRole('button', { name: /recenter on the current page/i });
    const closeButton = dialog.getByRole('button', { name: /close graph/i });

    // Assert
    await expect(svg).toBeVisible();
    await expect(scopeGroup).toBeVisible();
    await expect(modeGroup).toBeVisible();
    await expect(recenterButton).toBeVisible();
    await expect(closeButton).toBeVisible();

    const dialogBox = await dialog.boundingBox();
    const scopeBox = await scopeGroup.boundingBox();
    const modeBox = await modeGroup.boundingBox();
    const recenterBox = await recenterButton.boundingBox();
    const closeBox = await closeButton.boundingBox();

    expect(dialogBox).not.toBeNull();
    expect(scopeBox).not.toBeNull();
    expect(modeBox).not.toBeNull();
    expect(recenterBox).not.toBeNull();
    expect(closeBox).not.toBeNull();

    // Close icon sits in the top-right corner of the dialog, to the right of recenter,
    // vertically aligned with the toolbar controls, and never overlapping any toolbar control.
    const closeCenterY = closeBox!.y + closeBox!.height / 2;
    const recenterCenterY = recenterBox!.y + recenterBox!.height / 2;
    const modeCenterY = modeBox!.y + modeBox!.height / 2;
    const scopeCenterY = scopeBox!.y + scopeBox!.height / 2;

    expect(Math.abs(closeCenterY - recenterCenterY)).toBeLessThanOrEqual(4);
    expect(Math.abs(closeCenterY - modeCenterY)).toBeLessThanOrEqual(4);
    expect(Math.abs(closeCenterY - scopeCenterY)).toBeLessThanOrEqual(4);
    expect(closeBox!.x).toBeGreaterThanOrEqual(recenterBox!.x + recenterBox!.width);
    expect(dialogBox!.x + dialogBox!.width - (closeBox!.x + closeBox!.width)).toBeLessThanOrEqual(24);
    expect(closeBox!.y - dialogBox!.y).toBeLessThanOrEqual(24);
    expect(rectsOverlap(closeBox!, recenterBox!)).toBe(false);
    expect(rectsOverlap(closeBox!, modeBox!)).toBe(false);
    expect(rectsOverlap(closeBox!, scopeBox!)).toBe(false);

    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'graph-overlay-alignment.png'),
    });

    await closeButton.click();
    await expect(dialog).not.toBeVisible();
  });

  test('defaults fullscreen overlay to Local scope and toggles cleanly between Local and Global', async ({ page }) => {
    // Arrange
    const graphApiCalls: string[] = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/api/graph') graphApiCalls.push(req.url());
    });

    // Act — open overlay (must default to Local without fetching /api/graph)
    const dialog = await openOverlay(page);
    const localRadio = dialog.getByRole('radio', { name: 'Local' });
    const globalRadio = dialog.getByRole('radio', { name: 'Global' });
    const setupNode = dialog.locator('circle', { has: page.locator('title', { hasText: 'Setting Up' }) });
    const disconnectedNode = dialog.locator('circle', {
      has: page.locator('title', { hasText: 'Svelte Runes in diffwiki' }),
    });

    // Assert — Local default matches sidebar neighbourhood and excludes disconnected pages
    await expect(localRadio).toHaveAttribute('aria-checked', 'true');
    await expect(globalRadio).toHaveAttribute('aria-checked', 'false');
    await expect(setupNode.first()).toBeVisible({ timeout: 5_000 });
    await expect(disconnectedNode).toHaveCount(0);
    expect(graphApiCalls).toEqual([]);

    // Act — toggle to Global
    await globalRadio.click();

    // Assert — Global includes disconnected pages and settles immediately
    await expect(globalRadio).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.locator('svg[aria-label="Knowledge graph"]')).toHaveAttribute('data-graph-settled', 'true');
    await expect(disconnectedNode.first()).toBeVisible({ timeout: 5_000 });
    expect(graphApiCalls.length).toBeGreaterThanOrEqual(1);

    // Act — toggle back to Local
    await localRadio.click();

    // Assert — disconnected page is excluded again
    await expect(localRadio).toHaveAttribute('aria-checked', 'true');
    await expect(disconnectedNode).toHaveCount(0);
    await expect(setupNode.first()).toBeVisible({ timeout: 5_000 });
  });

  test('renders settled immediately without startup drift or resize simulation restart', async ({ page }) => {
    // Arrange
    const dialog = await openOverlay(page);
    const svg = dialog.locator('svg[aria-label="Knowledge graph"]');
    await dialog.getByRole('radio', { name: 'Global' }).click();
    await expect(svg).toHaveAttribute('data-graph-settled', 'true', { timeout: 5_000 });
    await expect(svg.locator('circle').first()).toBeVisible({ timeout: 5_000 });

    // Act — sample node transforms across animation frames and after a viewport resize
    const readTransforms = () =>
      svg.evaluate((el) =>
        Array.from(el.querySelectorAll('g > g')).map((node) => node.getAttribute('transform') ?? ''),
      );

    const frame0 = await readTransforms();
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    const frame2 = await readTransforms();

    await page.setViewportSize({ width: 1360, height: 820 });
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    const afterResize = await readTransforms();

    // Assert — settled coordinates never drift across frames or restart on resize
    expect(frame0.length).toBeGreaterThan(0);
    expect(frame2).toEqual(frame0);
    expect(afterResize).toEqual(frame0);
  });

  test('clicking a neighbour node in the overlay navigates to that page', async ({ page }) => {
    // Arrange
    const dialog = await openOverlay(page);
    const setupNode = dialog.locator('circle', { has: page.locator('title', { hasText: 'Setting Up' }) }).first();
    await expect(setupNode).toBeVisible({ timeout: 10_000 });

    // Act
    await setupNode.click();

    // Assert
    await expect(page).toHaveURL(/notes\/guide\/setup/);
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('heading', { name: /setting up/i }).first()).toBeVisible({ timeout: 10_000 });
  });

  test('a folder index page shows its links, not an empty graph', async ({ page }) => {
    // Arrange
    await page.goto('/notes/guide');
    const preview = page.getByRole('img', { name: /knowledge graph/i }).first();

    // Act
    const dialog = await openOverlay(page);
    const setupNode = dialog.locator('circle', { has: page.locator('title', { hasText: 'Setting Up' }) }).first();

    // Assert
    await expect(preview).toBeVisible();
    await expect(page.getByText(/no links on this page/i)).toHaveCount(0);
    await expect(setupNode).toBeVisible({ timeout: 10_000 });
  });
});
