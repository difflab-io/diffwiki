import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildNavTree,
  colocatedMetaDir,
  defaultCommandRunner,
  isLocalMetaKind,
  META_KINDS,
  registerWiki,
  SYNC_GITIGNORE_ENTRIES,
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
    it('then tracked learning kinds write to .meta/records/ and local raw kinds write to .meta/local/records/', async () => {
      // Arrange
      const trackedIds: string[] = [];
      const localIds: string[] = [];

      // Act
      for (const kind of META_KINDS) {
        const res = await run(['meta', 'new', 'notes:setup', '--template', kind, '--title', `Check ${kind}`, '--json']);
        expect(res.ok, `${kind}: ${res.err}`).toBe(true);
        const parsed = JSON.parse(res.out);
        if (isLocalMetaKind(kind)) {
          localIds.push(parsed.id);
          expect(parsed.path).toContain(path.join('setup', '.meta', 'local', 'records'));
        } else {
          trackedIds.push(parsed.id);
          expect(parsed.path).toContain(path.join('setup', '.meta', 'records'));
          expect(parsed.path).not.toContain(path.join('.meta', 'local'));
        }
        expect(path.basename(parsed.path)).toMatch(new RegExp(`^\\d{8}-check-${kind}\\.md$`));
        const raw = await fs.readFile(parsed.path, 'utf8');
        expect(raw).not.toContain('category: meta');
        expect(raw).toContain('## References');
      }

      const pageMeta = await fs.readFile(path.join(colocatedMetaDir(wiki.path, 'setup'), 'META.md'), 'utf8');
      const wikiMeta = await fs.readFile(path.join(colocatedMetaDir(wiki.path), 'META.md'), 'utf8');
      const localPageMeta = await fs.readFile(
        path.join(colocatedMetaDir(wiki.path, 'setup'), 'local', 'META.md'),
        'utf8',
      );

      // Assert
      for (const id of trackedIds) {
        expect(pageMeta).toContain(id);
        expect(wikiMeta).toContain(id);
      }
      for (const id of localIds) {
        expect(pageMeta).not.toContain(id);
        expect(localPageMeta).toContain(id);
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
    it('then templates list exposes all 8 bundled meta templates separately from article templates', async () => {
      // Arrange / Act
      const articleTemplates = JSON.parse((await run(['templates', 'list', '--json'])).out);
      const metaTemplates = JSON.parse((await run(['templates', 'list', '--category', 'meta', '--json'])).out);

      // Assert
      expect(articleTemplates.some((t: { shape: string }) => t.shape === 'session-summary')).toBe(false);
      expect(metaTemplates.some((t: { shape: string }) => t.shape === 'history')).toBe(false);
      expect(metaTemplates).toHaveLength(8);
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
      const summary = JSON.parse(
        (await run(['meta', 'new', 'notes:setup', '--template', 'session-summary', '--json'])).out,
      );
      await fs.appendFile(summary.path, '\nsource-only-marker-729\n');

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
        const result = await run(['meta', 'new', target, '--template', 'session-summary', '--json']);

        // Assert
        expect(result.ok).toBe(false);
        expect(result.out).toBe('');
      },
    );
  });

  describe('given structured learning records and raw attachments in a Git-tracked wiki', () => {
    it('when staging with sync .gitignore rules, then learning records commit and raw logs/attachments stay ignored', async () => {
      // Arrange
      await defaultCommandRunner('git', ['init', '-b', 'main'], { cwd: wiki.repoRoot });
      await defaultCommandRunner('git', ['config', 'user.name', 'Test'], { cwd: wiki.repoRoot });
      await defaultCommandRunner('git', ['config', 'user.email', 'test@example.test'], { cwd: wiki.repoRoot });
      await fs.writeFile(path.join(wiki.repoRoot, '.gitignore'), `${SYNC_GITIGNORE_ENTRIES.join('\n')}\n`, 'utf8');

      const learning = JSON.parse(
        (
          await run([
            'meta',
            'new',
            'notes:setup',
            '--template',
            'pr-learning',
            '--title',
            'PR Review Evidence',
            '--json',
          ])
        ).out,
      );
      const localLog = JSON.parse(
        (
          await run([
            'meta',
            'new',
            'notes:setup',
            '--template',
            'session-summary',
            '--title',
            'Raw Transcript',
            '--json',
          ])
        ).out,
      );
      const attachDir = path.join(colocatedMetaDir(wiki.path, 'setup'), 'attachments');
      await fs.mkdir(attachDir, { recursive: true });
      await fs.writeFile(path.join(attachDir, 'session.jsonl'), '{"raw":"secret"}\n', 'utf8');

      // Act
      await defaultCommandRunner('git', ['add', '-A'], { cwd: wiki.repoRoot });
      await defaultCommandRunner('git', ['commit', '-m', 'chore: test DIFF-403 gitignore split'], {
        cwd: wiki.repoRoot,
      });
      const tracked = await defaultCommandRunner('git', ['ls-tree', '-r', '--name-only', 'HEAD'], {
        cwd: wiki.repoRoot,
      });

      // Assert
      expect(tracked.stdout).toContain('setup/index.md');
      expect(tracked.stdout).toContain('setup/.meta/META.md');
      expect(tracked.stdout).toContain(path.relative(wiki.repoRoot, learning.path).split(path.sep).join('/'));
      expect(tracked.stdout).not.toContain(path.relative(wiki.repoRoot, localLog.path).split(path.sep).join('/'));
      expect(tracked.stdout).not.toContain('.meta/local/');
      expect(tracked.stdout).not.toContain('.meta/attachments/');
    });
  });
});
