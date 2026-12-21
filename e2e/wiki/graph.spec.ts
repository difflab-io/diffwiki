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
    const historyGroup = dialog.getByRole('group', { name: /graph node history/i });
    const scopeGroup = dialog.getByRole('radiogroup', { name: /graph scope/i });
    const modeGroup = dialog.getByRole('radiogroup', { name: /graph mode/i });
    const recenterButton = dialog.getByRole('button', { name: /recenter on the current page/i });
    const closeButton = dialog.getByRole('button', { name: /close graph/i });
    const introCircle = dialog.locator('circle[aria-label="Introduction to diffwiki"]').first();

    // Assert
    await expect(svg).toBeVisible();
    await expect(historyGroup).toBeVisible();
    await expect(scopeGroup).toBeVisible();
    await expect(modeGroup).toBeVisible();
    await expect(recenterButton).toBeVisible();
    await expect(closeButton).toBeVisible();
    await expect(introCircle).toBeVisible();

    // Circular node buttons must suppress the browser's rectangular focus outline box.
    const introOutlineStyle = await introCircle.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(introOutlineStyle).toBe('none');

    const dialogBox = await dialog.boundingBox();
    const historyBox = await historyGroup.boundingBox();
    const scopeBox = await scopeGroup.boundingBox();
    const modeBox = await modeGroup.boundingBox();
    const recenterBox = await recenterButton.boundingBox();
    const closeBox = await closeButton.boundingBox();

    expect(dialogBox).not.toBeNull();
    expect(historyBox).not.toBeNull();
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
    const historyCenterY = historyBox!.y + historyBox!.height / 2;

    expect(Math.abs(closeCenterY - recenterCenterY)).toBeLessThanOrEqual(4);
    expect(Math.abs(closeCenterY - modeCenterY)).toBeLessThanOrEqual(4);
    expect(Math.abs(closeCenterY - scopeCenterY)).toBeLessThanOrEqual(4);
    expect(Math.abs(closeCenterY - historyCenterY)).toBeLessThanOrEqual(4);
    expect(historyBox!.x - dialogBox!.x).toBeLessThanOrEqual(24);
    expect(historyBox!.y - dialogBox!.y).toBeLessThanOrEqual(24);
    expect(closeBox!.x).toBeGreaterThanOrEqual(recenterBox!.x + recenterBox!.width);
    expect(dialogBox!.x + dialogBox!.width - (closeBox!.x + closeBox!.width)).toBeLessThanOrEqual(24);
    expect(closeBox!.y - dialogBox!.y).toBeLessThanOrEqual(24);
    expect(rectsOverlap(closeBox!, recenterBox!)).toBe(false);
    expect(rectsOverlap(closeBox!, modeBox!)).toBe(false);
    expect(rectsOverlap(closeBox!, scopeBox!)).toBe(false);
    expect(rectsOverlap(closeBox!, historyBox!)).toBe(false);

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

  test('hovering or clicking a neighbour node shows the popover with no below-node labels, reorients on click, and supports Back/Forward history', async ({
    page,
  }) => {
    // Arrange
    const dialog = await openOverlay(page);
    const svg = dialog.locator('svg[aria-label="Knowledge graph"]');
    const introNode = dialog.locator('circle[aria-label="Introduction to diffwiki"]').first();
    const setupNode = dialog.locator('circle[aria-label="Setting Up"]').first();
    const backButton = dialog.getByRole('button', { name: /previous graph node/i });
    const nextButton = dialog.getByRole('button', { name: /next graph node/i });
    const pinnedTooltip = dialog.getByTestId('graph-node-tooltip');
    const hoverTooltip = dialog.getByTestId('graph-hover-tooltip');
    await expect(introNode).toBeVisible({ timeout: 10_000 });
    await expect(setupNode).toBeVisible({ timeout: 10_000 });
    await expect(backButton).toBeDisabled();
    await expect(nextButton).toBeDisabled();
    // Popover replaces all below-node SVG text labels.
    await expect(svg.locator('text')).toHaveCount(0);
    await expect(pinnedTooltip).toBeVisible();
    await expect(pinnedTooltip).toContainText('Current page');
    await expect(pinnedTooltip).toContainText('Introduction to diffwiki');

    const expectNodeCentered = async (node: typeof setupNode) => {
      const svgBox = await svg.boundingBox();
      const nodeBox = await node.boundingBox();
      expect(svgBox).not.toBeNull();
      expect(nodeBox).not.toBeNull();
      const svgCenterX = svgBox!.x + svgBox!.width / 2;
      const svgCenterY = svgBox!.y + svgBox!.height / 2;
      const nodeCenterX = nodeBox!.x + nodeBox!.width / 2;
      const nodeCenterY = nodeBox!.y + nodeBox!.height / 2;
      expect(Math.abs(nodeCenterX - svgCenterX)).toBeLessThanOrEqual(8);
      expect(Math.abs(nodeCenterY - svgCenterY)).toBeLessThanOrEqual(8);
    };

    // Act — hover the neighbour node while Introduction is pinned (must not dismiss pinned popover)
    await setupNode.hover();

    // Assert — pinned popover stays visible AND hover popover previews Setting Up
    await expect(pinnedTooltip).toBeVisible();
    await expect(pinnedTooltip).toContainText('Introduction to diffwiki');
    await expect(hoverTooltip).toBeVisible();
    await expect(hoverTooltip).toContainText('Page');
    await expect(hoverTooltip).toContainText('Setting Up');
    await expect(hoverTooltip).not.toContainText('/notes/guide/setup');
    await expect(hoverTooltip.getByRole('button', { name: /dismiss/i })).toHaveCount(0);
    await expect(svg.locator('text')).toHaveCount(0);

    // Act — click the neighbour node (must not redirect immediately; pins and reorients)
    await setupNode.click();

    // Assert — page URL stays on /notes/intro, dialog stays open, no square focus outline, node reoriented to center, Back enabled
    await expect(page).toHaveURL(/\/notes\/intro$/);
    await expect(dialog).toBeVisible();
    expect(await setupNode.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
    await expectNodeCentered(setupNode);
    await expect(backButton).toBeEnabled();
    await expect(nextButton).toBeDisabled();
    await expect(pinnedTooltip).toContainText('Page');
    await expect(pinnedTooltip).toContainText('Setting Up');
    const newTabLink = pinnedTooltip.getByRole('link', { name: /new tab/i });
    await expect(newTabLink).toHaveAttribute('href', '/notes/guide/setup');
    await expect(newTabLink).toHaveAttribute('target', '_blank');

    await page.screenshot({
      path: path.join(E2E_SCREENSHOTS_DIR, 'graph-node-tooltip.png'),
    });

    // Act — hover Introduction while Setting Up is pinned (Setting Up's pinned popover must stay open)
    await introNode.hover();
    await expect(pinnedTooltip).toBeVisible();
    await expect(pinnedTooltip).toContainText('Setting Up');
    await expect(hoverTooltip).toBeVisible();
    await expect(hoverTooltip).toContainText('Introduction to diffwiki');

    // Act — navigate Back to the prior node (Introduction to diffwiki)
    await backButton.click();

    // Assert — graph reorients back to Introduction to diffwiki, Back disables, Forward enables
    await expect(page).toHaveURL(/\/notes\/intro$/);
    await expectNodeCentered(introNode);
    await expect(pinnedTooltip).toContainText('Introduction to diffwiki');
    await expect(pinnedTooltip).toContainText('Current page');
    await expect(backButton).toBeDisabled();
    await expect(nextButton).toBeEnabled();

    // Act — navigate Forward back to Setting Up
    await nextButton.click();

    // Assert — graph reorients forward to Setting Up, Back enables, Forward disables
    await expect(page).toHaveURL(/\/notes\/intro$/);
    await expectNodeCentered(setupNode);
    await expect(pinnedTooltip).toContainText('Setting Up');
    await expect(backButton).toBeEnabled();
    await expect(nextButton).toBeDisabled();

    // Act — click the Setting Up title inside the popover to visit the page
    await pinnedTooltip.getByRole('button', { name: 'Setting Up' }).click();

    // Assert — router navigates to the target page and closes the overlay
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
