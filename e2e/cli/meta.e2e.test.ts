import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildNavTree,
  colocatedMetaDir,
  META_KINDS,
  registerWiki,
  templatesDir,
  type Audience,
  type WikiEntry,
} from 'diffwiki-core';
import { buildLinkGraph } from 'diffwiki-graph/server';
import { buildSearchIndex } from 'diffwiki-search';
import { run } from './helpers';

let home: string;

async function seedWiki(slug: string, audience?: Audience): Promise<WikiEntry> {
  const dir = path.join(home, 'wikis', slug, 'repo');
  await fs.mkdir(dir, { recursive: true });
  const entry: WikiEntry = {
    id: `path:${dir}#.`,
    slug,
    source: { kind: 'local' },
    path: dir,
    repoRoot: dir,
    subPath: '.',
    managed: true,
    writable: true,
    ...(audience ? { audience } : {}),
    createdAt: new Date().toISOString(),
  };
  await registerWiki(entry);
  return entry;
}

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-cli-meta-')));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

describe('given a wiki with directory articles', () => {
  let wiki: WikiEntry;

  beforeEach(async () => {
    wiki = await seedWiki('notes');
    const created = await run(['article', 'create', 'notes:Setup', '-b', 'Public article', '--status', 'draft']);
    expect(created.ok, created.err).toBe(true);
  });

  describe('when running meta new with each bundled meta template and --title', () => {
    it('then each record is created at <slug>/.meta/records/YYYYMMDD-<slug>.md and listed in both manifests', async () => {
      // Arrange
      const createdIds: string[] = [];

      // Act
      for (const kind of META_KINDS) {
        const res = await run(['meta', 'new', 'notes:setup', '--template', kind, '--title', `Check ${kind}`, '--json']);
        expect(res.ok, `${kind}: ${res.err}`).toBe(true);
        const parsed = JSON.parse(res.out);
        createdIds.push(parsed.id);
        expect(parsed.path).toContain(path.join('setup', '.meta', 'records'));
        expect(path.basename(parsed.path)).toMatch(new RegExp(`^\\d{8}-check-${kind}\\.md$`));
        const raw = await fs.readFile(parsed.path, 'utf8');
        expect(raw).not.toContain('category: meta');
        expect(raw).toContain('## References');
      }

      const pageMeta = await fs.readFile(path.join(colocatedMetaDir(wiki.path, 'setup'), 'META.md'), 'utf8');
      const wikiMeta = await fs.readFile(path.join(colocatedMetaDir(wiki.path), 'META.md'), 'utf8');

      // Assert
      for (const id of createdIds) {
        expect(pageMeta).toContain(id);
        expect(wikiMeta).toContain(id);
      }
    });

    it('then a second record with the same date and title gets a -2 suffix without overwriting', async () => {
      // Arrange
      const first = JSON.parse(
        (await run(['meta', 'new', 'notes:setup', '--template', 'session-learning', '--title', 'BDD Rule', '--json']))
          .out,
      );

      // Act
      const second = JSON.parse(
        (await run(['meta', 'new', 'notes:setup', '--template', 'session-learning', '--title', 'BDD Rule', '--json']))
          .out,
      );

      // Assert
      expect(second.id).toBe(`${first.id}-2`);
      expect(second.path).not.toBe(first.path);
      await expect(fs.access(first.path)).resolves.toBeUndefined();
      await expect(fs.access(second.path)).resolves.toBeUndefined();
    });
  });

  describe('when deprecating an existing record with --superseded-by and --reason', () => {
    it('then frontmatter adds status: deprecated while keeping the original body unchanged and moving it under ## Deprecated', async () => {
      // Arrange
      const oldRec = JSON.parse(
        (await run(['meta', 'new', 'notes:setup', '--template', 'pr-learning', '--title', 'Old Rule', '--json'])).out,
      );
      const newRec = JSON.parse(
        (await run(['meta', 'new', 'notes:setup', '--template', 'pr-learning', '--title', 'New Rule', '--json'])).out,
      );
      const customBody = '\n## Context\n\n> Exact verbatim reviewer quote.\n';
      await fs.appendFile(oldRec.path, customBody);
      const before = await fs.readFile(oldRec.path, 'utf8');
      const bodyBefore = before.slice(before.indexOf('\n---\n') + 5);
      const relOld = path.relative(wiki.path, oldRec.path).split(path.sep).join('/');

      // Act
      const dep = await run([
        'meta',
        'deprecate',
        `notes:${relOld}`,
        '--superseded-by',
        path.basename(newRec.path),
        '--reason',
        'Overturned by newer guidance',
        '--json',
      ]);
      const after = await fs.readFile(oldRec.path, 'utf8');
      const bodyAfter = after.slice(after.indexOf('\n---\n') + 5);
      const pageMeta = await fs.readFile(path.join(colocatedMetaDir(wiki.path, 'setup'), 'META.md'), 'utf8');
      const wikiMeta = await fs.readFile(path.join(colocatedMetaDir(wiki.path), 'META.md'), 'utf8');

      // Assert
      expect(dep.ok, dep.err).toBe(true);
      expect(after).toContain('status: deprecated');
      expect(after).toContain('deprecated_at:');
      expect(after).toContain('deprecated_reason: Overturned by newer guidance');
      expect(after).toContain(`superseded_by: ${path.basename(newRec.path)}`);
      expect(bodyAfter).toBe(bodyBefore);
      expect(pageMeta).toContain('## Deprecated');
      expect(pageMeta.slice(pageMeta.indexOf('## Deprecated'))).toContain(oldRec.id);
      expect(pageMeta.slice(pageMeta.indexOf('## Deprecated'))).toContain(path.basename(newRec.path));
      expect(wikiMeta).toContain('## Deprecated');
    });
  });

  describe('when listing templates and adding a custom category: meta template', () => {
    it('then templates list exposes all 9 bundled meta templates separately from article templates', async () => {
      // Arrange / Act
      const articleTemplates = JSON.parse((await run(['templates', 'list', '--json'])).out);
      const metaTemplates = JSON.parse((await run(['templates', 'list', '--category', 'meta', '--json'])).out);

      // Assert
      expect(articleTemplates.some((t: { shape: string }) => t.shape === 'history')).toBe(false);
      expect(metaTemplates).toHaveLength(9);
    });

    it('then meta new accepts a custom category: meta template in templates/', async () => {
      // Arrange
      await fs.mkdir(templatesDir(), { recursive: true });
      const customFile = path.join(templatesDir(), 'bench-learning-template.md');
      await fs.writeFile(
        customFile,
        '---\nshape: bench-learning\ncategory: meta\npurpose: Benchmark learning\n---\n\n## Summary\n\nBench result.\n\n## References\n\n- [Bench](https://example.test)\n',
      );

      // Act
      const res = await run([
        'meta',
        'new',
        'notes:setup',
        '--template',
        'bench-learning',
        '--title',
        'Latency Bench',
        '--json',
      ]);

      // Assert
      expect(res.ok, res.err).toBe(true);
      const rec = JSON.parse(res.out);
      expect(await fs.readFile(rec.path, 'utf8')).toContain('Bench result.');
    });
  });

  describe('when checking reader isolation and invalid targets', () => {
    it('then raw sources stay excluded from navigation, search, and graphs', async () => {
      // Arrange
      const history = JSON.parse((await run(['meta', 'new', 'notes:setup', '--template', 'history', '--json'])).out);
      await fs.appendFile(history.path, '\nsource-only-marker-729\n');

      // Act
      const outputs = [await buildNavTree(), await buildSearchIndex(), await buildLinkGraph()];

      // Assert
      for (const output of outputs) {
        expect(JSON.stringify(output)).not.toContain('source-only-marker-729');
      }
    }, 20_000);

    it.each(['missing', 'notes:missing/index.md', 'notes:../escape/index.md', 'notes:ghost'])(
      'then invalid target %s rejects without allocating records',
      async (target) => {
        // Arrange / Act
        const result = await run(['meta', 'new', target, '--template', 'history', '--json']);

        // Assert
        expect(result.ok).toBe(false);
        expect(result.out).toBe('');
      },
    );
  });
});
