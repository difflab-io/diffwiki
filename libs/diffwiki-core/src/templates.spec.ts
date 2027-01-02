import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedTemplates, refreshTemplates, listTemplateShapes, listTemplates, templatesDir } from './index';
import type { AssetRefreshResult } from './index';

// fixtures --------------------------------------------------------------------

let home: string;
let src: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-'));
  process.env.DIFFWIKI_HOME = home;
  // A fake "bundled" template dir.
  src = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-bundled-'));
  await fs.writeFile(path.join(src, 'guide-template.md'), 'GUIDE', 'utf8');
  await fs.writeFile(path.join(src, 'recipe-template.md'), 'RECIPE', 'utf8');
  await fs.writeFile(path.join(src, 'ignore.txt'), 'nope', 'utf8'); // non-md ignored
});
afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
  await fs.rm(src, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('seedTemplates', () => {
  it('copies bundled *.md into ~/.diffwiki/templates and reports them', async () => {
    const res = await seedTemplates(src);
    expect(res.dir).toBe(templatesDir());
    expect(res.seeded.sort()).toEqual(['guide-template.md', 'recipe-template.md']);
    expect(res.skipped).toEqual([]);
    expect(await fs.readFile(path.join(templatesDir(), 'guide-template.md'), 'utf8')).toBe('GUIDE');
    // non-markdown is not copied
    await expect(fs.access(path.join(templatesDir(), 'ignore.txt'))).rejects.toThrow();
  });

  it('never overwrites an existing (user-owned) template', async () => {
    await fs.mkdir(templatesDir(), { recursive: true });
    await fs.writeFile(path.join(templatesDir(), 'guide-template.md'), 'MINE', 'utf8');
    const res = await seedTemplates(src);
    expect(res.skipped).toContain('guide-template.md');
    expect(res.seeded).not.toContain('guide-template.md');
    // the user's version is preserved
    expect(await fs.readFile(path.join(templatesDir(), 'guide-template.md'), 'utf8')).toBe('MINE');
  });

  it('is idempotent — a second run seeds nothing new', async () => {
    await seedTemplates(src);
    const res2 = await seedTemplates(src);
    expect(res2.seeded).toEqual([]);
    expect(res2.skipped.length).toBe(2);
  });
});

describe('listTemplateShapes', () => {
  it('lists shape names from *-template.md files', async () => {
    expect(await listTemplateShapes(src)).toEqual(['guide', 'recipe']);
  });
});

describe('listTemplates', () => {
  it('filters metadata shapes and resolves user templates over bundled defaults', async () => {
    await fs.writeFile(
      path.join(src, 'session-summary-template.md'),
      '---\nshape: session-summary\ncategory: meta\n---\nRaw',
    );
    expect(await listTemplateShapes(src)).toEqual(['guide', 'recipe']);
    await fs.mkdir(templatesDir(), { recursive: true });
    const file = path.join(templatesDir(), 'session-summary-template.md');
    await fs.writeFile(file, '---\nshape: session-summary\ncategory: meta\npurpose: My summary\n---\nCustom');
    expect(await listTemplates(src, 'meta')).toEqual([
      {
        shape: 'session-summary',
        category: 'meta',
        purpose: 'My summary',
        budget: undefined,
        file: 'session-summary-template.md',
        path: file,
      },
    ]);
    expect(await listTemplates(src, 'all')).toHaveLength(3);
  });
  it('reads shape/purpose/budget from each template frontmatter', async () => {
    await fs.writeFile(
      path.join(src, 'guide-template.md'),
      '---\nshape: guide\npurpose: Ties patterns together.\nbudget: [1500, 5000]\n---\n\n## Body\n',
      'utf8',
    );
    const infos = await listTemplates(src);
    const guide = infos.find((t) => t.file === 'guide-template.md');
    expect(guide).toMatchObject({ shape: 'guide', purpose: 'Ties patterns together.', budget: [1500, 5000] });
  });

  it('falls back to the filename stem when frontmatter has no shape', async () => {
    // recipe-template.md was written as plain 'RECIPE' (no frontmatter) in beforeEach.
    const infos = await listTemplates(src);
    const recipe = infos.find((t) => t.file === 'recipe-template.md');
    expect(recipe?.shape).toBe('recipe');
    expect(recipe?.purpose).toBe('');
    expect(recipe?.budget).toBeUndefined();
  });
});

describe('given seeded templates updated by a newer CLI version', () => {
  let refreshHome: string;
  let refreshSrc: string;
  let result: AssetRefreshResult;

  beforeAll(async () => {
    // Arrange
    refreshHome = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-tpl-refresh-home-'));
    refreshSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-tpl-refresh-src-'));
    process.env.DIFFWIKI_HOME = refreshHome;
    await fs.writeFile(path.join(refreshSrc, 'guide-template.md'), 'GUIDE v1', 'utf8');
    await fs.writeFile(path.join(refreshSrc, 'recipe-template.md'), 'RECIPE v1', 'utf8');
    await seedTemplates(refreshSrc, { cliVersion: '0.22.0' });

    // User customizes recipe-template.md while guide-template.md stays unmodified
    await fs.writeFile(path.join(templatesDir(), 'recipe-template.md'), 'USER RECIPE', 'utf8');
    await fs.writeFile(path.join(refreshSrc, 'guide-template.md'), 'GUIDE v2', 'utf8');
    await fs.writeFile(path.join(refreshSrc, 'recipe-template.md'), 'RECIPE v2', 'utf8');

    // Act
    result = await refreshTemplates(refreshSrc, { cliVersion: '0.23.0' });
  });

  afterAll(async () => {
    delete process.env.DIFFWIKI_HOME;
    await fs.rm(refreshHome, { recursive: true, force: true });
    await fs.rm(refreshSrc, { recursive: true, force: true });
  });

  it('then unmodified templates update to the new bundled content', async () => {
    // Assert
    expect(result.updated).toEqual(['guide-template.md']);
    expect(await fs.readFile(path.join(refreshHome, 'templates', 'guide-template.md'), 'utf8')).toBe('GUIDE v2');
  });

  it('then user-edited templates stay untouched and report as keptCustom', async () => {
    // Assert
    expect(result.keptCustom).toEqual(['recipe-template.md']);
    expect(await fs.readFile(path.join(refreshHome, 'templates', 'recipe-template.md'), 'utf8')).toBe('USER RECIPE');
  });
});
