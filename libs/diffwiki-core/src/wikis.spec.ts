import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isLinkedWorktree, repoId } from '@diffwiki/tsutils/server/gitx';
import {
  addWiki,
  createArticle,
  defaultCommandRunner,
  DirtyWikiCloneError,
  findWiki,
  findWikiById,
  getConfigValue,
  listArticleTree,
  listWikis,
  openWikiByUrl,
  registerWiki,
  removeWiki,
  resolveCwdWiki,
  setConfigValue,
  WikiAlreadyAddedError,
  wikiGitStatus,
  WikiNotFoundError,
  WorktreeNotAllowedError,
  type CommandRunner,
} from './index';

const exec = promisify(execFile);
const g = (cwd: string, args: string[]) => exec('git', args, { cwd });

describe('wikis integration', () => {
  let home: string;
  let root: string;

  beforeEach(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-wikis-home-')));
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-wikis-root-')));
    process.env.DIFFWIKI_HOME = home;
  });

  afterEach(async () => {
    delete process.env.DIFFWIKI_HOME;
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(root, { recursive: true, force: true });
  });

  describe('given a monorepo with two wiki subdirs', () => {
    let monoRepo: string;

    beforeEach(async () => {
      monoRepo = path.join(root, 'monorepo');
      await fs.mkdir(path.join(monoRepo, 'apps/a/docs/intro'), { recursive: true });
      await fs.mkdir(path.join(monoRepo, 'apps/b/docs/intro'), { recursive: true });
      await g(monoRepo, ['init', '-b', 'main']);
      await g(monoRepo, ['config', 'user.email', 'test@example.com']);
      await g(monoRepo, ['config', 'user.name', 'Test']);
      await fs.writeFile(path.join(monoRepo, 'apps/a/diffwiki.yaml'), 'title: App A\npath: docs\n', 'utf8');
      await fs.writeFile(
        path.join(monoRepo, 'apps/a/docs/intro/index.md'),
        '---\ntitle: Intro A\n---\n# Intro A\n',
        'utf8',
      );
      await fs.writeFile(path.join(monoRepo, 'apps/b/diffwiki.yaml'), 'title: App B\npath: docs\n', 'utf8');
      await fs.writeFile(
        path.join(monoRepo, 'apps/b/docs/intro/index.md'),
        '---\ntitle: Intro B\n---\n# Intro B\n',
        'utf8',
      );
      await g(monoRepo, ['add', '.']);
      await g(monoRepo, ['commit', '-m', 'init monorepo']);
    });

    describe('when registering the same repo and subpath twice', () => {
      it('then throws WikiAlreadyAddedError', async () => {
        // Arrange
        await addWiki({ target: path.join(monoRepo, 'apps/a') });

        // Act & Assert
        await expect(addWiki({ target: path.join(monoRepo, 'apps/a') })).rejects.toBeInstanceOf(WikiAlreadyAddedError);
      });
    });

    describe('when registering both distinct subpaths', () => {
      it('then both persist with unique ids and slugs and index independently', async () => {
        // Arrange
        const pathA = path.join(monoRepo, 'apps/a');
        const pathB = path.join(monoRepo, 'apps/b');

        // Act
        const wikiA = await addWiki({ target: pathA });
        const wikiB = await addWiki({ target: pathB });
        const treeA = await listArticleTree(wikiA.slug);
        const treeB = await listArticleTree(wikiB.slug);

        // Assert
        expect(wikiA.id).not.toBe(wikiB.id);
        expect(wikiA.slug).not.toBe(wikiB.slug);
        expect(await findWikiById(wikiA.id)).toMatchObject({ slug: wikiA.slug, subPath: 'apps/a/docs' });
        expect(await findWikiById(wikiB.id)).toMatchObject({ slug: wikiB.slug, subPath: 'apps/b/docs' });
        expect(treeA.some((n) => n.title === 'Intro A')).toBe(true);
        expect(treeB.some((n) => n.title === 'Intro B')).toBe(true);
      });
    });
  });

  describe('given a remote wiki with stubbed ForgeAdapter.canPush()', () => {
    let bareDir: string;
    let gitConfigPath: string;
    let ghPushMode: 'true' | 'false' | 'unauth';
    let runner: CommandRunner;

    beforeEach(async () => {
      bareDir = path.join(root, 'remote.git');
      gitConfigPath = path.join(root, 'gitconfig');
      ghPushMode = 'false';

      await g(root, ['init', '--bare', '-b', 'main', bareDir]);
      const seedDir = path.join(root, 'seed');
      await fs.mkdir(path.join(seedDir, 'docs'), { recursive: true });
      await g(seedDir, ['init', '-b', 'main']);
      await g(seedDir, ['config', 'user.email', 'test@example.com']);
      await g(seedDir, ['config', 'user.name', 'Test']);
      await fs.writeFile(path.join(seedDir, 'docs/index.md'), '---\ntitle: Remote Docs\n---\n# Remote Docs\n', 'utf8');
      await fs.mkdir(path.join(seedDir, 'packages/sub'), { recursive: true });
      await fs.writeFile(
        path.join(seedDir, 'packages/sub/index.md'),
        '---\ntitle: Sub Package\n---\n# Sub Package\n',
        'utf8',
      );
      await g(seedDir, ['add', '.']);
      await g(seedDir, ['commit', '-m', 'seed docs']);
      await g(seedDir, ['remote', 'add', 'origin', bareDir]);
      await g(seedDir, ['push', 'origin', 'main']);

      await fs.writeFile(
        gitConfigPath,
        [`[url "${bareDir}"]`, '\tinsteadOf = https://github.com/acme/docs.git', ''].join('\n'),
        'utf8',
      );

      runner = async (cmd, args, opts) => {
        if (cmd === 'gh') {
          if (ghPushMode === 'unauth') {
            return { exitCode: 1, stdout: '', stderr: 'not logged into any GitHub hosts' };
          }
          if (args[0] === 'api' && args[1] === 'repos/acme/docs') {
            return { exitCode: 0, stdout: `${ghPushMode}\n`, stderr: '' };
          }
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        return defaultCommandRunner(cmd, args, {
          ...opts,
          env: { ...opts?.env, GIT_CONFIG_GLOBAL: gitConfigPath, GIT_CONFIG_NOSYSTEM: '1' },
        });
      };
    });

    describe('when canPush() returns true', () => {
      it('then writable caches as true', async () => {
        // Arrange
        ghPushMode = 'true';

        // Act
        const entry = await addWiki({ target: 'https://github.com/acme/docs.git', runner });

        // Assert
        expect(entry.writable).toBe(true);
        expect(entry.writableCheckedAt).toBeTruthy();
        expect(entry.managed).toBe(true);
      });
    });

    describe('when canPush() returns false', () => {
      it('then writable caches as false', async () => {
        // Arrange
        ghPushMode = 'false';

        // Act
        const entry = await addWiki({ target: 'https://github.com/acme/docs.git', runner });

        // Assert
        expect(entry.writable).toBe(false);
        expect(entry.writableCheckedAt).toBeTruthy();
      });
    });

    describe('when forge is unauthenticated', () => {
      it('then writable caches as false', async () => {
        // Arrange
        ghPushMode = 'unauth';

        // Act
        const entry = await addWiki({ target: 'https://github.com/acme/docs.git', runner });

        // Assert
        expect(entry.writable).toBe(false);
      });
    });

    describe('when a nested monorepo subpath is registered before opening the root URL', () => {
      it('then opening the root URL registers the root wiki without colliding with the subpath entry', async () => {
        // Arrange
        const sub = await addWiki({
          target: 'https://github.com/acme/docs.git',
          subPath: 'packages/sub',
          runner,
        });

        // Act
        const openedRoot = await openWikiByUrl({ url: 'https://github.com/acme/docs.git', runner });

        // Assert
        expect(openedRoot.created).toBe(true);
        expect(openedRoot.wiki.slug).not.toBe(sub.slug);
        expect(openedRoot.wiki.subPath).toBe('docs');
      });
    });

    describe('when a managed clone loses its .git directory before remove --delete-clone', () => {
      it('then fails safe with DirtyWikiCloneError unless --force is passed', async () => {
        // Arrange
        const entry = await addWiki({ target: 'https://github.com/acme/docs.git', runner });
        await fs.rm(path.join(entry.repoRoot, '.git'), { recursive: true, force: true });

        // Act & Assert
        await expect(removeWiki(entry.slug, { deleteClone: true, runner })).rejects.toBeInstanceOf(DirtyWikiCloneError);
      });
    });
  });

  describe('given a local git repo with docs/', () => {
    let repo: string;

    beforeEach(async () => {
      repo = path.join(root, 'local-docs');
      await fs.mkdir(path.join(repo, 'docs'), { recursive: true });
      await g(repo, ['init', '-b', 'main']);
      await g(repo, ['config', 'user.email', 'test@example.com']);
      await g(repo, ['config', 'user.name', 'Test']);
      await fs.writeFile(path.join(repo, 'docs/intro.md'), '---\ntitle: Intro\n---\n# Intro\n', 'utf8');
      await g(repo, ['add', '.']);
      await g(repo, ['commit', '-m', 'init']);
    });

    describe('when adding from a linked worktree', () => {
      it('then throws WorktreeNotAllowedError', async () => {
        // Arrange
        const wt = path.join(root, 'wt');
        await g(repo, ['worktree', 'add', wt]);

        // Act & Assert
        try {
          expect(await isLinkedWorktree(wt)).toBe(true);
          await expect(addWiki({ target: wt })).rejects.toBeInstanceOf(WorktreeNotAllowedError);
        } finally {
          await g(repo, ['worktree', 'remove', '--force', wt]).catch(() => undefined);
        }
      });
    });

    describe('when resolving cwd wiki and git status', () => {
      it('then finds the registered wiki and returns active branch', async () => {
        // Arrange
        const entry = await addWiki({ target: repo });

        // Act
        const resolved = await resolveCwdWiki(path.join(repo, 'docs'));
        const status = await wikiGitStatus(entry);
        const idFirst = await repoId(repo);
        const idSecond = await repoId(repo);

        // Assert
        expect(resolved?.slug).toBe(entry.slug);
        expect(status?.branch).toBeTruthy();
        expect(idFirst).toBe(idSecond);
      });
    });

    describe('when removing a registered wiki without --delete-clone', () => {
      it('then keeps files on disk, clears defaultWiki, and rejects unknown slugs', async () => {
        // Arrange
        const dir = path.join(home, 'wikis', 'notes', 'repo');
        await fs.mkdir(dir, { recursive: true });
        await registerWiki({
          id: `path:${dir}#.`,
          slug: 'notes',
          source: { kind: 'local' },
          path: dir,
          repoRoot: dir,
          subPath: '.',
          managed: true,
          writable: true,
          createdAt: '2026-01-01T00:00:00.000Z',
        });
        await createArticle({ target: 'notes:Hello', tags: [], body: '# Hi' });
        await setConfigValue('defaultWiki', 'notes');

        // Act
        const removed = await removeWiki('notes');

        // Assert
        expect(removed.slug).toBe('notes');
        await expect(fs.access(dir)).resolves.toBeUndefined();
        expect(await findWiki('notes')).toBeUndefined();
        expect(await listWikis()).toHaveLength(0);
        expect(await getConfigValue('defaultWiki')).toBeUndefined();
        await expect(removeWiki('missing')).rejects.toBeInstanceOf(WikiNotFoundError);
      });
    });
  });
});
