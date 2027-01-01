import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addWiki,
  defaultCommandRunner,
  ForgeUnavailableError,
  initWiki,
  linkWiki,
  pullAllWikis,
  pullWiki,
  pushAllWikis,
  pushWiki,
  resolveForge,
  syncAllWikis,
  SyncConflictError,
  syncWiki,
  UnsupportedForgeError,
  WikiReadOnlyError,
  wikiSyncStatus,
  type CommandRunner,
  type ForgeChangeRequest,
} from '../src/index';

// fixtures --------------------------------------------------------------------

interface TestHarness {
  rootDir: string;
  homeDir: string;
  writableBareDir: string;
  readOnlyBareDir: string;
  gitConfigPath: string;
  runner: CommandRunner;
  ghCalls: Array<{ args: string[] }>;
  openPr: ForgeChangeRequest | null;
  ghAvailable: boolean;
  onSquashMerge?: () => Promise<void>;
}

let fallbackHome: string;
let initialDiffwikiHome: string | undefined;
let harness: TestHarness;

async function setupHarness(): Promise<TestHarness> {
  const rootDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-sync-int-')));
  const homeDir = path.join(rootDir, 'home');
  const writableBareDir = path.join(rootDir, 'writable-remote.git');
  const readOnlyBareDir = path.join(rootDir, 'readonly-remote.git');
  const gitConfigPath = path.join(rootDir, 'gitconfig');
  await fs.mkdir(homeDir, { recursive: true });
  await defaultCommandRunner('git', ['init', '--bare', '-b', 'main', writableBareDir]);
  await defaultCommandRunner('git', ['init', '--bare', '-b', 'main', readOnlyBareDir]);

  await fs.writeFile(
    gitConfigPath,
    [
      '[user]',
      '\tname = Test Author',
      '\temail = author@example.com',
      `[url "${writableBareDir}"]`,
      '\tinsteadOf = https://github.com/acme/writable.git',
      `[url "${readOnlyBareDir}"]`,
      '\tinsteadOf = https://github.com/acme/readonly.git',
      '',
    ].join('\n'),
    'utf8',
  );

  const ghCalls: Array<{ args: string[] }> = [];
  const state: TestHarness = {
    rootDir,
    homeDir,
    writableBareDir,
    readOnlyBareDir,
    gitConfigPath,
    ghCalls,
    openPr: null,
    ghAvailable: true,
    runner: async (cmd, args, opts) => {
      if (cmd === 'gh') {
        ghCalls.push({ args });
        if (!state.ghAvailable) {
          return { exitCode: 1, stdout: '', stderr: 'not logged into any GitHub hosts' };
        }
        if (args[0] === '--version') {
          return { exitCode: 0, stdout: 'gh version 2.60.0\n', stderr: '' };
        }
        if (args[0] === 'auth' && args[1] === 'status') {
          return { exitCode: 0, stdout: 'Logged in to github.com\n', stderr: '' };
        }
        if (args[0] === 'api' && args[1] === 'user') {
          return { exitCode: 0, stdout: 'alice\n', stderr: '' };
        }
        if (args[0] === 'api' && args[1] === 'repos/acme/writable') {
          return { exitCode: 0, stdout: 'true\n', stderr: '' };
        }
        if (args[0] === 'api' && args[1] === 'repos/acme/readonly') {
          return { exitCode: 0, stdout: 'false\n', stderr: '' };
        }
        if (args[0] === 'pr' && args[1] === 'list') {
          const items = state.openPr
            ? [
                {
                  number: state.openPr.number,
                  url: state.openPr.url,
                  mergeable: state.openPr.conflictFree ? 'MERGEABLE' : 'CONFLICTING',
                  mergeStateStatus: state.openPr.conflictFree ? 'CLEAN' : 'DIRTY',
                },
              ]
            : [];
          return { exitCode: 0, stdout: `${JSON.stringify(items)}\n`, stderr: '' };
        }
        if (args[0] === 'pr' && args[1] === 'create') {
          state.openPr = {
            number: 11,
            url: 'https://github.com/acme/writable/pull/11',
            conflictFree: true,
          };
          return { exitCode: 0, stdout: `${state.openPr.url}\n`, stderr: '' };
        }
        if (args[0] === 'pr' && args[1] === 'edit') {
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        if (args[0] === 'pr' && args[1] === 'merge') {
          if (state.onSquashMerge) await state.onSquashMerge();
          state.openPr = null;
          return { exitCode: 0, stdout: 'Merged!\n', stderr: '' };
        }
      }
      return defaultCommandRunner(cmd, args, {
        ...opts,
        env: {
          ...opts?.env,
          GIT_CONFIG_GLOBAL: gitConfigPath,
          GIT_CONFIG_NOSYSTEM: '1',
        },
      });
    },
  };
  return state;
}

async function commitToBareMain(
  bareDir: string,
  files: Record<string, string>,
  message = 'upstream update',
): Promise<void> {
  const workDir = await fs.mkdtemp(path.join(harness.rootDir, 'upstream-'));
  try {
    await harness.runner('git', ['clone', bareDir, workDir]);
    const hasMain =
      (await harness.runner('git', ['rev-parse', '--verify', 'refs/remotes/origin/main'], { cwd: workDir }))
        .exitCode === 0;
    if (hasMain) {
      await harness.runner('git', ['checkout', '-B', 'main', 'refs/remotes/origin/main'], { cwd: workDir });
    } else {
      await harness.runner('git', ['checkout', '-B', 'main'], { cwd: workDir });
    }
    for (const [rel, content] of Object.entries(files)) {
      const target = path.join(workDir, rel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, 'utf8');
    }
    await harness.runner('git', ['add', '-A'], { cwd: workDir });
    await harness.runner('git', ['commit', '-m', message], { cwd: workDir });
    await harness.runner('git', ['push', 'origin', 'main'], { cwd: workDir });
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

beforeAll(async () => {
  initialDiffwikiHome = process.env.DIFFWIKI_HOME;
  fallbackHome = await fs.mkdtemp(path.join(os.tmpdir(), 'diffwiki-sync-fallback-'));
  process.env.DIFFWIKI_HOME = fallbackHome;
});

beforeEach(async () => {
  harness = await setupHarness();
  process.env.DIFFWIKI_HOME = harness.homeDir;
}, 30_000);

afterEach(async () => {
  process.env.DIFFWIKI_HOME = fallbackHome;
  await fs.rm(harness.rootDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}, 30_000);

afterAll(async () => {
  if (initialDiffwikiHome === undefined) {
    delete process.env.DIFFWIKI_HOME;
  } else {
    process.env.DIFFWIKI_HOME = initialDiffwikiHome;
  }
  await fs.rm(fallbackHome, { recursive: true, force: true });
});

// unit ------------------------------------------------------------------------

describe('forge resolution', () => {
  it('throws UnsupportedForgeError for non-GitHub remotes', () => {
    // Arrange & Act & Assert
    expect(() => resolveForge('https://gitlab.example/group/wiki.git')).toThrow(UnsupportedForgeError);
  });

  it('throws ForgeUnavailableError when gh is unauthenticated on push --pr', { timeout: 30_000 }, async () => {
    // Arrange
    await commitToBareMain(harness.writableBareDir, {
      'diffwiki.yaml': 'path: .\n',
      'a.md': '---\ntitle: A\n---\n# A\n',
    });
    const entry = await addWiki({ target: 'https://github.com/acme/writable.git', runner: harness.runner });
    await fs.writeFile(path.join(entry.path, 'b.md'), '---\ntitle: B\n---\n# B\n', 'utf8');
    harness.ghAvailable = false;

    // Act & Assert
    await expect(pushWiki(entry.slug, { openPr: true, runner: harness.runner })).rejects.toThrow(ForgeUnavailableError);
  });
});

// integration -----------------------------------------------------------------

describe('per-wiki and batch sync', () => {
  describe('given a writable remote wiki', () => {
    let wikiSlug: string;
    let wikiPath: string;

    beforeEach(async () => {
      await commitToBareMain(harness.writableBareDir, {
        'diffwiki.yaml': 'path: .\n',
        'notes/seed.md': '---\ntitle: Seed\n---\n# Seed\n',
      });
      const entry = await addWiki({ target: 'https://github.com/acme/writable.git', runner: harness.runner });
      wikiSlug = entry.slug;
      wikiPath = entry.path;
    }, 30_000);

    describe('when creating published and draft articles and pushing', () => {
      it(
        'then default push syncs all drafts to user/<name> without opening a PR, while openPr creates one PR excluding drafts',
        { timeout: 30_000 },
        async () => {
          // Arrange
          await fs.writeFile(path.join(wikiPath, 'notes/pub.md'), '---\ntitle: Pub\n---\n# Pub\n', 'utf8');
          await fs.writeFile(
            path.join(wikiPath, 'notes/draft.md'),
            '---\ntitle: Draft\nstatus: draft\n---\n# Draft\n',
            'utf8',
          );

          // Act: bare push syncs user/<name> branch-only with no PR
          const branchSync = await pushWiki(wikiSlug, { runner: harness.runner });
          expect(branchSync.branch).toMatch(/^user\//);
          expect(branchSync.pushed).toBe(true);
          expect(branchSync.prCreated).toBe(false);
          expect(branchSync.prNumber).toBeUndefined();
          expect(branchSync.excludedDrafts).toEqual([]);

          // Act: opt-in openPr creates one PR and excludes drafts unless includeDrafts is set
          await fs.writeFile(path.join(wikiPath, 'notes/pub2.md'), '---\ntitle: Pub 2\n---\n# Pub 2\n', 'utf8');
          const firstPr = await pushWiki(wikiSlug, { openPr: true, runner: harness.runner });
          await fs.writeFile(path.join(wikiPath, 'notes/pub3.md'), '---\ntitle: Pub 3\n---\n# Pub 3\n', 'utf8');
          const secondPr = await pushWiki(wikiSlug, { openPr: true, runner: harness.runner });

          // Assert
          expect(firstPr.prCreated).toBe(true);
          expect(firstPr.excludedDrafts).toContain('notes/draft.md');
          expect(secondPr.prCreated).toBe(false);
          expect(secondPr.prNumber).toBe(firstPr.prNumber);
        },
      );
    });

    describe('when upstream advances and manual rebase conflicts', () => {
      it('then throws SyncConflictError and supports aborting rebase', { timeout: 30_000 }, async () => {
        // Arrange
        await fs.writeFile(path.join(wikiPath, 'notes/seed.md'), '---\ntitle: Seed\n---\nlocal line\n', 'utf8');
        await pushWiki(wikiSlug, { runner: harness.runner });
        await commitToBareMain(harness.writableBareDir, {
          'notes/seed.md': '---\ntitle: Seed\n---\nremote line\n',
        });

        // Act & Assert
        await expect(pullWiki(wikiSlug, { prefer: 'manual', runner: harness.runner })).rejects.toThrow(
          SyncConflictError,
        );
        const aborted = await pullWiki(wikiSlug, { abortRebase: true, runner: harness.runner });
        expect(aborted.conflicts).toEqual([]);
      });
    });

    describe('when syncing with local work and checking status', () => {
      it(
        'then default sync pushes user/<name> without opening a PR, and openPr reports open PR in wikiSyncStatus',
        { timeout: 30_000 },
        async () => {
          // Arrange
          await fs.writeFile(path.join(wikiPath, 'notes/fresh.md'), '---\ntitle: Fresh\n---\n# Fresh\n', 'utf8');

          // Act
          const synced = await syncWiki(wikiSlug, { runner: harness.runner });
          const statusBeforePr = await wikiSyncStatus(wikiSlug, { runner: harness.runner });
          const syncedPr = await syncWiki(wikiSlug, { openPr: true, runner: harness.runner });
          const statusAfterPr = await wikiSyncStatus(wikiSlug, { runner: harness.runner });

          // Assert
          expect(synced.pull.rebased).toBe(true);
          expect(synced.push?.pushed).toBe(true);
          expect(synced.push?.prNumber).toBeUndefined();
          expect(statusBeforePr.openPr).toBeUndefined();
          expect(syncedPr.push?.prNumber).toBe(11);
          expect(statusAfterPr.linked).toBe(true);
          expect(statusAfterPr.writable).toBe(true);
          expect(statusAfterPr.openPr?.number).toBe(11);
        },
      );
    });
  });

  describe('given a read-only remote wiki', () => {
    let roSlug: string;
    let roPath: string;

    beforeEach(async () => {
      await commitToBareMain(harness.readOnlyBareDir, {
        'docs/start.md': '---\ntitle: Start\n---\n# Start\n',
      });
      const entry = await addWiki({ target: 'https://github.com/acme/readonly.git', runner: harness.runner });
      roSlug = entry.slug;
      roPath = entry.path;
    }, 30_000);

    describe('when pulling upstream changes', () => {
      it('then fast-forwards cleanly', { timeout: 30_000 }, async () => {
        // Arrange
        await commitToBareMain(harness.readOnlyBareDir, {
          'docs/new-page.md': '---\ntitle: New Page\n---\n# New Page\n',
        });

        // Act
        const pulled = await pullWiki(roSlug, { runner: harness.runner });

        // Assert
        expect(pulled.readOnly).toBe(true);
        expect(pulled.updated).toBe(true);
        await expect(fs.access(path.join(roPath, 'new-page.md'))).resolves.toBeUndefined();
      });
    });

    describe('when pushing explicitly', () => {
      it('then throws WikiReadOnlyError', { timeout: 30_000 }, async () => {
        // Arrange & Act & Assert
        await expect(pushWiki(roSlug, { runner: harness.runner })).rejects.toThrow(WikiReadOnlyError);
      });
    });
  });

  describe('given mixed writable, read-only, and local-only wikis', () => {
    let writableSlug: string;
    let writablePath: string;
    let readOnlySlug: string;
    let readOnlyPath: string;
    let localSlug: string;

    beforeEach(async () => {
      await commitToBareMain(harness.writableBareDir, {
        'diffwiki.yaml': 'path: .\n',
        'w.md': '---\ntitle: W\n---\n# W\n',
      });
      await commitToBareMain(harness.readOnlyBareDir, {
        'docs/r.md': '---\ntitle: R\n---\n# R\n',
      });

      const w = await addWiki({ target: 'https://github.com/acme/writable.git', runner: harness.runner });
      writableSlug = w.slug;
      writablePath = w.path;

      const r = await addWiki({ target: 'https://github.com/acme/readonly.git', runner: harness.runner });
      readOnlySlug = r.slug;
      readOnlyPath = r.path;

      const localDir = path.join(harness.rootDir, 'local-only');
      await fs.mkdir(localDir, { recursive: true });
      const l = await initWiki({ cwd: localDir, wikiPath: 'wiki', slug: 'local-only', runner: harness.runner });
      localSlug = l.slug;

      // Upstream commits on both remotes + local edit on writable wiki
      await commitToBareMain(harness.writableBareDir, { 'upstream-w.md': '---\ntitle: UW\n---\n# UW\n' });
      await commitToBareMain(harness.readOnlyBareDir, { 'docs/upstream-r.md': '---\ntitle: UR\n---\n# UR\n' });
      await fs.writeFile(path.join(writablePath, 'local-edit.md'), '---\ntitle: Local Edit\n---\n# Edit\n', 'utf8');
    }, 30_000);

    describe('when running batch syncAllWikis', () => {
      it(
        'then pulls all remote wikis, pushes only writable wikis with changes, and skips read-only and local-only cleanly',
        { timeout: 30_000 },
        async () => {
          // Arrange & Act
          const batch = await syncAllWikis({ runner: harness.runner });

          // Assert
          expect(batch.errors).toEqual([]);
          expect(batch.pulled.map((p) => p.wiki).sort()).toEqual([readOnlySlug, writableSlug].sort());
          expect(batch.pushed.map((p) => p.wiki)).toEqual([writableSlug]);
          expect(batch.skipped).toEqual(
            expect.arrayContaining([
              { wiki: localSlug, reason: 'local-only' },
              { wiki: readOnlySlug, reason: 'read-only' },
            ]),
          );
          await expect(fs.access(path.join(readOnlyPath, 'upstream-r.md'))).resolves.toBeUndefined();
        },
      );
    });

    describe('when running batch pullAllWikis and pushAllWikis separately', () => {
      it(
        'then pullAllWikis skips local-only and pushAllWikis skips read-only without error',
        { timeout: 30_000 },
        async () => {
          // Arrange & Act
          const pullRes = await pullAllWikis({ runner: harness.runner });
          const pushRes = await pushAllWikis({ runner: harness.runner });

          // Assert
          expect(pullRes.errors).toEqual([]);
          expect(pullRes.pulled.map((p) => p.wiki).sort()).toEqual([readOnlySlug, writableSlug].sort());
          expect(pullRes.skipped).toEqual([{ wiki: localSlug, reason: 'local-only' }]);
          expect(pushRes.errors).toEqual([]);
          expect(pushRes.pushed.map((p) => p.wiki)).toEqual([writableSlug]);
          expect(pushRes.skipped).toEqual(
            expect.arrayContaining([
              { wiki: localSlug, reason: 'local-only' },
              { wiki: readOnlySlug, reason: 'read-only' },
            ]),
          );
        },
      );
    });
  });

  describe('given a local-only wiki linked via linkWiki', () => {
    it('then attaches origin, switches to user branch, and caches writable state', { timeout: 30_000 }, async () => {
      // Arrange
      const localDir = path.join(harness.rootDir, 'to-link');
      await fs.mkdir(localDir, { recursive: true });
      const entry = await initWiki({ cwd: localDir, wikiPath: '.', slug: 'linked-wiki', runner: harness.runner });

      // Act
      const linked = await linkWiki(entry.slug, {
        repo: 'https://github.com/acme/writable.git',
        user: 'alice',
        runner: harness.runner,
      });

      // Assert
      expect(linked.wiki).toBe('linked-wiki');
      expect(linked.branch).toBe('user/alice');
      expect(linked.writable).toBe(true);
    });
  });

  describe('given directory articles with colocated .meta/', () => {
    describe('when pushing', () => {
      it(
        'then structured .meta/records/ commits while .meta/local/ and .meta/attachments/ remain git-ignored',
        { timeout: 30_000 },
        async () => {
          // Arrange
          await commitToBareMain(harness.writableBareDir, { 'diffwiki.yaml': 'title: Writable\npath: .\n' }, 'seed');
          const entry = await addWiki({
            target: 'https://github.com/acme/writable.git',
            runner: harness.runner,
          });
          const articleDir = path.join(entry.path, 'colocated-note');
          await fs.mkdir(path.join(articleDir, '.meta', 'records'), { recursive: true });
          await fs.mkdir(path.join(articleDir, '.meta', 'local', 'records'), { recursive: true });
          await fs.mkdir(path.join(articleDir, '.meta', 'attachments'), { recursive: true });
          await fs.writeFile(
            path.join(articleDir, 'index.md'),
            '---\ntitle: Colocated Note\ntags: [recipe]\n---\n# Colocated Note\n',
            'utf8',
          );
          await fs.writeFile(
            path.join(articleDir, '.meta', 'META.md'),
            '# Sources for writable:colocated-note\n',
            'utf8',
          );
          await fs.writeFile(
            path.join(articleDir, '.meta', 'records', '20261221-learning.md'),
            '---\nkind: session-learning\nwiki: writable\ncaptured_at: "2026-12-21T00:00:00.000Z"\n---\nTracked learning.\n',
            'utf8',
          );
          await fs.writeFile(
            path.join(articleDir, '.meta', 'local', 'records', '20261221-local-secret.md'),
            '---\nkind: history\nwiki: writable\ncaptured_at: "2026-12-21T00:00:00.000Z"\n---\nLocal evidence.\n',
            'utf8',
          );
          await fs.writeFile(path.join(articleDir, '.meta', 'attachments', 'raw.jsonl'), '{"raw":true}\n', 'utf8');

          // Act
          await pushWiki(entry.slug, { runner: harness.runner });
          const committed = await defaultCommandRunner('git', ['ls-tree', '-r', '--name-only', 'HEAD'], {
            cwd: entry.repoRoot,
          });

          // Assert
          expect(committed.stdout).toContain('colocated-note/index.md');
          expect(committed.stdout).toContain('colocated-note/.meta/META.md');
          expect(committed.stdout).toContain('colocated-note/.meta/records/20261221-learning.md');
          expect(committed.stdout).not.toContain('.meta/local/');
          expect(committed.stdout).not.toContain('.meta/attachments/');
        },
      );
    });
  });
});
