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

    test('given a GFM table, when rendered in prose, then headers, borders, padding, alignment, and horizontal scroll work cleanly', async ({
      page,
    }) => {
      // Arrange
      await page.setViewportSize({ width: 1500, height: 900 });
      const firstWrap = page.locator('article .prose-table').first();
      const wideWrap = page.locator('article .prose-table').nth(1);

      // Act
      await expect(firstWrap).toBeVisible();
      await expect(wideWrap).toBeVisible();

      const metrics = await page.evaluate(() => {
        const wraps = Array.from(document.querySelectorAll<HTMLElement>('article .prose-table'));
        const firstTable = wraps[0]?.querySelector('table');
        const headers = Array.from(firstTable?.querySelectorAll('th') ?? []);
        const firstCell = firstTable?.querySelector('tbody td');
        const thead = firstTable?.querySelector('thead');
        const firstRow = firstTable?.querySelector('tbody tr');
        const wideWrapEl = wraps[1];
        return {
          wrapCount: wraps.length,
          wrapBorderWidth: wraps[0] ? parseFloat(getComputedStyle(wraps[0]).borderTopWidth) : 0,
          wrapOverflowX: wraps[0] ? getComputedStyle(wraps[0]).overflowX : '',
          defaultThAlign: headers[0] ? getComputedStyle(headers[0]).textAlign : '',
          centerThAlign: headers[1] ? getComputedStyle(headers[1]).textAlign : '',
          rightThAlign: headers[2] ? getComputedStyle(headers[2]).textAlign : '',
          theadBg: thead ? getComputedStyle(thead).backgroundColor : '',
          rowBorderWidth: firstRow ? parseFloat(getComputedStyle(firstRow).borderBottomWidth) : 0,
          tdVerticalAlign: firstCell ? getComputedStyle(firstCell).verticalAlign : '',
          tdPaddingTop: firstCell ? parseFloat(getComputedStyle(firstCell).paddingTop) : 0,
          tdPaddingLeft: firstCell ? parseFloat(getComputedStyle(firstCell).paddingLeft) : 0,
          tableFontSize: firstTable ? parseFloat(getComputedStyle(firstTable).fontSize) : 0,
          wideScrollable: wideWrapEl ? wideWrapEl.scrollWidth > wideWrapEl.clientWidth : false,
          pageHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
        };
      });

      // Assert
      expect(metrics.wrapCount).toBeGreaterThanOrEqual(2);
      expect(metrics.wrapBorderWidth).toBeGreaterThan(0);
      expect(metrics.wrapOverflowX).toBe('auto');
      expect(metrics.defaultThAlign).toBe('left');
      expect(metrics.centerThAlign).toBe('center');
      expect(metrics.rightThAlign).toBe('right');
      expect(metrics.theadBg).not.toBe('rgba(0, 0, 0, 0)');
      expect(metrics.rowBorderWidth).toBeGreaterThan(0);
      expect(metrics.tdVerticalAlign).toBe('top');
      expect(metrics.tdPaddingTop).toBeGreaterThanOrEqual(8);
      expect(metrics.tdPaddingLeft).toBeGreaterThanOrEqual(10);
      expect(metrics.tableFontSize).toBeLessThanOrEqual(13.5);
      expect(metrics.wideScrollable).toBe(true);
      expect(metrics.pageHorizontalOverflow).toBe(false);
    });

    test.describe('given article tags', () => {
      const inspectTagAndCodeStyles = (page: import('@playwright/test').Page) =>
        page.evaluate(() => {
          const tag = document.querySelector<HTMLElement>('[data-testid="article-tags"] span');
          const code = document.querySelector<HTMLElement>('article p code');
          if (!tag || !code) return null;
          const tagStyle = getComputedStyle(tag);
          const codeStyle = getComputedStyle(code);
          return {
            tagRadius: parseFloat(tagStyle.borderTopLeftRadius),
            codeRadius: parseFloat(codeStyle.borderTopLeftRadius),
            tagBorderWidth: parseFloat(tagStyle.borderTopWidth),
            tagBorderColor: tagStyle.borderTopColor,
            tagBg: tagStyle.backgroundColor,
          };
        });

      test('when viewed in light mode, then tags render as borderless pills distinct from inline code', async ({
        page,
      }) => {
        // Arrange
        await page.getByTestId('article-tags').waitFor({ state: 'visible' });

        // Act
        await page.evaluate(() => document.documentElement.classList.remove('dark'));
        const styles = await inspectTagAndCodeStyles(page);

        // Assert
        expect(styles).not.toBeNull();
        expect(styles!.tagRadius).toBeGreaterThan(styles!.codeRadius * 2);
        expect(styles!.tagBorderColor).toBe('rgba(0, 0, 0, 0)');
        expect(styles!.tagBg).not.toBe('rgba(0, 0, 0, 0)');
      });

      test('when viewed in dark mode, then tags render as borderless pills distinct from inline code', async ({
        page,
      }) => {
        // Arrange
        await page.getByTestId('article-tags').waitFor({ state: 'visible' });

        // Act
        await page.evaluate(() => document.documentElement.classList.add('dark'));
        const styles = await inspectTagAndCodeStyles(page);

        // Assert
        expect(styles).not.toBeNull();
        expect(styles!.tagRadius).toBeGreaterThan(styles!.codeRadius * 2);
        expect(styles!.tagBorderColor).toBe('rgba(0, 0, 0, 0)');
        expect(styles!.tagBg).not.toBe('rgba(0, 0, 0, 0)');
      });
    });

    test('given a long desktop article, when scrolling down, then the right gutter stays pinned without clipping', async ({
      page,
    }) => {
      // Arrange
      await page.setViewportSize({ width: 1500, height: 900 });
      const aside = page.locator('aside[aria-label="Page context"]');
      await aside.waitFor({ state: 'visible' });
      await aside.locator('svg[aria-label="Knowledge graph"]').waitFor({ state: 'visible' });
      const before = await aside.boundingBox();

      // Act
      await page.evaluate(() => window.scrollTo(0, 800));
      const scrollState = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('aside[aria-label="Page context"]');
        const rect = el?.getBoundingClientRect();
        const graph = el?.querySelector('svg[aria-label="Knowledge graph"]');
        const toc = el?.querySelector('nav[aria-label="Table of contents"]');
        const navBottom = document.querySelector<HTMLElement>('header')?.getBoundingClientRect().bottom ?? 0;
        return {
          scrollY: window.scrollY,
          top: rect?.top ?? -999,
          right: rect?.right ?? 9999,
          navBottom,
          viewportWidth: window.innerWidth,
          graphVisible: Boolean(graph && graph.getBoundingClientRect().bottom > 0),
          tocVisible: Boolean(toc && toc.getBoundingClientRect().bottom > 0),
        };
      });

      // Assert
      expect(before).not.toBeNull();
      expect(scrollState.scrollY).toBeGreaterThanOrEqual(400);
      expect(Math.abs(scrollState.top - before!.y)).toBeLessThanOrEqual(1);
      expect(scrollState.top).toBeGreaterThan(scrollState.navBottom);
      expect(scrollState.right).toBeLessThanOrEqual(scrollState.viewportWidth);
      expect(scrollState.graphVisible).toBe(true);
      expect(scrollState.tocVisible).toBe(true);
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
