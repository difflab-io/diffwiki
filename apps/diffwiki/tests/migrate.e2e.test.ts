import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const CLI_BIN = path.join(REPO_ROOT, 'apps/diffwiki/dist/bin.js');
const OUTPUT_DIR = path.join(REPO_ROOT, 'e2e/outputs/cli/migrate');

interface CliOutput {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(args: string[], env: NodeJS.ProcessEnv): Promise<CliOutput> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_BIN, ...args], { env });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof e.code === 'number' ? e.code : 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

async function sha256File(filePath: string): Promise<string> {
  return createHash('sha256')
    .update(await fs.readFile(filePath))
    .digest('hex');
}

async function listTree(root: string, rel = ''): Promise<string[]> {
  const dir = rel ? path.join(root, rel) : root;
  const items = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  const out: string[] = [];
  for (const item of items) {
    if (item.name === '.git') {
      out.push(rel ? `${rel}/.git/` : '.git/');
      continue;
    }
    const next = rel ? `${rel}/${item.name}` : item.name;
    if (item.isDirectory()) {
      out.push(`${next}/`);
      out.push(...(await listTree(root, next)));
    } else {
      out.push(next);
    }
  }
  return out;
}

describe('CLI e2e: v1 -> v2 zero-data-loss migration', () => {
  beforeAll(async () => {
    await fs.mkdir(OUTPUT_DIR, { recursive: true });
  });

  describe('given legacy registry.json and collections/* without wikis.json', () => {
    let tmpRoot: string;
    let homeDir: string;
    let env: NodeJS.ProcessEnv;

    beforeAll(async () => {
      tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-mig-guard-')));
      homeDir = path.join(tmpRoot, 'home');
      await fs.mkdir(path.join(homeDir, 'collections', 'svelte'), { recursive: true });
      await fs.writeFile(
        path.join(homeDir, 'collections', 'svelte', 'runes.md'),
        '---\ntitle: Runes\n---\n# Runes\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(homeDir, 'registry.json'),
        JSON.stringify({
          version: 1,
          collections: [{ name: 'svelte', type: 'global', path: path.join(homeDir, 'collections', 'svelte') }],
        }),
        'utf8',
      );
      env = { ...process.env, DIFFWIKI_HOME: homeDir };
    });

    afterAll(async () => {
      await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    });

    describe('when running diffwiki list before migrating', () => {
      it('then CLI exits non-zero with LegacyMigrationRequiredError and does not write wikis.json', async () => {
        // Arrange & Act
        const res = await runCli(['list'], env);

        // Assert
        expect(res.code).not.toBe(0);
        expect(res.stderr).toContain('diffwiki migrate');
        await expect(fs.access(path.join(homeDir, 'wikis.json'))).rejects.toThrow();
      });
    });

    describe('when running diffwiki migrate --dry-run --json', () => {
      it('then prints planned wikis and copied file counts without modifying disk', async () => {
        // Arrange & Act
        const res = await runCli(['migrate', '--dry-run', '--json'], env);
        const parsed = JSON.parse(res.stdout) as {
          dryRun: boolean;
          status: string;
          steps: Array<{
            id: string;
            details?: { migratedWikis?: Array<{ slug: string }> };
          }>;
          copiedFiles: number;
        };
        const step = parsed.steps.find((s) => s.id === 'first-class-wikis');

        // Assert
        expect(res.code, res.stderr).toBe(0);
        expect(parsed.dryRun).toBe(true);
        expect(parsed.status).toBe('planned');
        expect(step?.details?.migratedWikis?.map((w) => w.slug)).toEqual(['personal']);
        expect(parsed.copiedFiles).toBe(1);
        await expect(fs.access(path.join(homeDir, 'wikis.json'))).rejects.toThrow();
        await expect(fs.access(path.join(homeDir, 'wikis'))).rejects.toThrow();
      });
    });
  });

  describe('given a rich legacy home with git history, origin remote, drafts, private pages, transcripts, uncommitted files, attachments, and meta records', () => {
    let tmpRoot: string;
    let homeDir: string;
    let bareOrigin: string;
    let externalRepo: string;
    let env: NodeJS.ProcessEnv;
    let beforeTree: string[];
    let afterTree: string[];
    let sourceHashes: Record<string, string>;
    let migrateRes: CliOutput;
    let manifest: {
      dryRun: boolean;
      status: string;
      fromVersion: string | null;
      toVersion: string;
      steps: Array<{
        id: string;
        fromVersion: string;
        toVersion: string;
        details?: {
          personalRepoPath?: string;
          migratedWikis?: Array<{ slug: string; path: string; managed: boolean }>;
          preservedGitHistory?: boolean;
          preservedRemote?: string;
        };
      }>;
      copiedFiles: number;
      verifiedChecksums: number;
      legacyPathsRetained: string[];
    };
    let stepDetails: {
      personalRepoPath?: string;
      migratedWikis: Array<{ slug: string; path: string; managed: boolean }>;
      preservedGitHistory: boolean;
      preservedRemote?: string;
    };

    beforeAll(async () => {
      tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-mig-rich-')));
      homeDir = path.join(tmpRoot, 'home');
      bareOrigin = path.join(tmpRoot, 'legacy-origin.git');
      externalRepo = path.join(tmpRoot, 'external-project');
      await fs.mkdir(homeDir, { recursive: true });
      await git(tmpRoot, ['init', '--bare', '-b', 'main', bareOrigin]);

      // Seed an external local git repo registered in legacy registry.json.
      await fs.mkdir(path.join(externalRepo, 'wiki'), { recursive: true });
      await git(externalRepo, ['init', '-b', 'main']);
      await git(externalRepo, ['config', 'user.email', 'test@example.com']);
      await git(externalRepo, ['config', 'user.name', 'Test']);
      await fs.writeFile(path.join(externalRepo, 'wiki', 'api.md'), '---\ntitle: API\n---\n# API\n', 'utf8');
      await git(externalRepo, ['add', '.']);
      await git(externalRepo, ['commit', '-m', 'external init']);

      // Seed legacy home as a git repo with multiple commits, a second branch, and origin remote.
      await git(homeDir, ['init', '-b', 'main']);
      await git(homeDir, ['config', 'user.email', 'test@example.com']);
      await git(homeDir, ['config', 'user.name', 'Test']);
      await git(homeDir, ['remote', 'add', 'origin', bareOrigin]);

      const filesToCommit: Record<string, string | Buffer> = {
        'collections/svelte/runes.md': '---\ntitle: Svelte Runes\ntags: [svelte]\n---\n# Runes\n',
        'collections/typescript/narrowing.md': '---\ntitle: Narrowing\ntags: [ts]\n---\n# Narrowing\n',
        'collections/notes/secret.md': '---\ntitle: Secret\naudience: private\n---\n# Private\n',
        'collections/notes/wip.md': '---\ntitle: WIP\nstatus: draft\n---\n# Draft\n',
        'collections/transcripts/session-1.md': '---\ntitle: Session 1\naudience: system\n---\n# Log\n',
        'collections/svelte/diagram.bin': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42]),
      };
      for (const [rel, content] of Object.entries(filesToCommit)) {
        const abs = path.join(homeDir, rel);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, content);
      }

      await fs.writeFile(
        path.join(homeDir, 'registry.json'),
        JSON.stringify(
          {
            version: 1,
            collections: [
              { name: 'svelte', type: 'global', path: path.join(homeDir, 'collections', 'svelte') },
              { name: 'typescript', type: 'global', path: path.join(homeDir, 'collections', 'typescript') },
              { name: 'notes', type: 'global', path: path.join(homeDir, 'collections', 'notes') },
              {
                name: 'transcripts',
                type: 'global',
                path: path.join(homeDir, 'collections', 'transcripts'),
                audience: 'system',
              },
              { name: 'ext-proj', type: 'repo', path: path.join(externalRepo, 'wiki') },
            ],
          },
          null,
          2,
        ),
        'utf8',
      );
      await fs.writeFile(
        path.join(homeDir, 'config.json'),
        JSON.stringify({ defaultCollection: 'svelte', editor: 'hx' }, null, 2),
        'utf8',
      );

      await git(homeDir, ['add', '.']);
      await git(homeDir, ['commit', '-m', 'legacy commit 1']);
      await git(homeDir, ['checkout', '-b', 'user/alice']);
      await fs.writeFile(
        path.join(homeDir, 'collections/svelte/effects.md'),
        '---\ntitle: Effects\n---\n# Effects\n',
        'utf8',
      );
      await git(homeDir, ['add', '.']);
      await git(homeDir, ['commit', '-m', 'legacy commit 2 on user/alice']);
      await git(homeDir, ['checkout', 'main']);

      // Uncommitted / untracked file + legacy meta records.
      await fs.writeFile(
        path.join(homeDir, 'collections/notes/uncommitted.md'),
        '---\ntitle: Uncommitted\n---\n# Uncommitted thoughts\n',
        'utf8',
      );
      await fs.mkdir(path.join(homeDir, 'meta/svelte/.meta/records'), { recursive: true });
      await fs.writeFile(
        path.join(homeDir, 'meta/svelte/.meta/records/rec-1.md'),
        '---\nkind: history\ncollection: svelte\ncaptured_at: 2026-01-01T00:00:00.000Z\n---\nRaw evidence.\n',
        'utf8',
      );
      await fs.mkdir(path.join(homeDir, 'meta/ext-proj/.meta/records'), { recursive: true });
      await fs.writeFile(
        path.join(homeDir, 'meta/ext-proj/.meta/records/rec-ext.md'),
        '---\nkind: history\ncollection: ext-proj\ncaptured_at: 2026-01-01T00:00:00.000Z\n---\nExt evidence.\n',
        'utf8',
      );

      // Snapshot every legacy file hash + before directory tree.
      sourceHashes = {
        'registry.json': await sha256File(path.join(homeDir, 'registry.json')),
        'collections/svelte/runes.md': await sha256File(path.join(homeDir, 'collections/svelte/runes.md')),
        'collections/typescript/narrowing.md': await sha256File(
          path.join(homeDir, 'collections/typescript/narrowing.md'),
        ),
        'collections/notes/secret.md': await sha256File(path.join(homeDir, 'collections/notes/secret.md')),
        'collections/notes/wip.md': await sha256File(path.join(homeDir, 'collections/notes/wip.md')),
        'collections/notes/uncommitted.md': await sha256File(path.join(homeDir, 'collections/notes/uncommitted.md')),
        'collections/transcripts/session-1.md': await sha256File(
          path.join(homeDir, 'collections/transcripts/session-1.md'),
        ),
        'collections/svelte/diagram.bin': await sha256File(path.join(homeDir, 'collections/svelte/diagram.bin')),
        'meta/svelte/.meta/records/rec-1.md': await sha256File(
          path.join(homeDir, 'meta/svelte/.meta/records/rec-1.md'),
        ),
        'meta/ext-proj/.meta/records/rec-ext.md': await sha256File(
          path.join(homeDir, 'meta/ext-proj/.meta/records/rec-ext.md'),
        ),
      };
      beforeTree = await listTree(homeDir);
      env = { ...process.env, DIFFWIKI_HOME: homeDir };

      // Run migration ONCE in beforeAll; every leaf asserts one focused outcome.
      migrateRes = await runCli(['--log', 'debug', 'migrate', '--json'], env);
      expect(migrateRes.code, migrateRes.stderr).toBe(0);
      manifest = JSON.parse(migrateRes.stdout) as typeof manifest;
      const fcwStep = manifest.steps.find((s) => s.id === 'first-class-wikis');
      expect(fcwStep).toBeDefined();
      stepDetails = {
        personalRepoPath: fcwStep?.details?.personalRepoPath,
        migratedWikis: fcwStep?.details?.migratedWikis ?? [],
        preservedGitHistory: Boolean(fcwStep?.details?.preservedGitHistory),
        preservedRemote: fcwStep?.details?.preservedRemote,
      };
      afterTree = await listTree(homeDir);

      // Retain human-verifiable artifacts under e2e/outputs/cli/migrate/.
      const logContent = await fs.readFile(path.join(homeDir, 'logs', 'diffwiki.log'), 'utf8');
      await fs.writeFile(path.join(OUTPUT_DIR, 'diffwiki.log'), logContent, 'utf8');
      await fs.writeFile(
        path.join(OUTPUT_DIR, 'manifest.json'),
        `${JSON.stringify({ manifest, sourceHashes }, null, 2)}\n`,
        'utf8',
      );
      await fs.writeFile(
        path.join(OUTPUT_DIR, 'tree-before-after.txt'),
        ['=== BEFORE ===', ...beforeTree, '', '=== AFTER ===', ...afterTree, ''].join('\n'),
        'utf8',
      );
    });

    afterAll(async () => {
      await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    });

    describe('when running diffwiki migrate --log debug --json', () => {
      it('then consolidates all global topic collections into wikis/personal/repo/<topic>/', () => {
        // Arrange & Act
        const slugs = stepDetails.migratedWikis.map((w) => w.slug);

        // Assert
        expect(manifest.status).toBe('migrated');
        expect(slugs).toEqual(['personal', 'ext-proj']);
        expect(stepDetails.personalRepoPath).toBe(path.join(homeDir, 'wikis', 'personal', 'repo'));
        expect(manifest.copiedFiles).toBe(manifest.verifiedChecksums);
        expect(manifest.verifiedChecksums).toBeGreaterThanOrEqual(9);
      });

      it('then stamps SemVer version and appliedMigrations in config.json without creating schema.json', async () => {
        // Arrange & Act
        const config = JSON.parse(await fs.readFile(path.join(homeDir, 'config.json'), 'utf8')) as {
          version?: string;
          defaultWiki?: string;
          editor?: string;
          appliedMigrations?: Array<{ id: string; toVersion: string }>;
        };

        // Assert
        expect(config.version).toBe('0.23.0');
        expect(config.defaultWiki).toBe('personal');
        expect(config.editor).toBe('hx');
        expect(config.appliedMigrations?.map((m) => m.id)).toContain('first-class-wikis');
        await expect(fs.access(path.join(homeDir, 'schema.json'))).rejects.toThrow();
      });

      it('then every copied file matches its source SHA-256 checksum byte-for-byte', async () => {
        // Arrange
        const personalRepo = path.join(homeDir, 'wikis', 'personal', 'repo');
        const pairs: Array<[string, string]> = [
          ['collections/svelte/runes.md', path.join(personalRepo, 'svelte/runes.md')],
          ['collections/typescript/narrowing.md', path.join(personalRepo, 'typescript/narrowing.md')],
          ['collections/notes/secret.md', path.join(personalRepo, 'notes/secret.md')],
          ['collections/notes/wip.md', path.join(personalRepo, 'notes/wip.md')],
          ['collections/notes/uncommitted.md', path.join(personalRepo, 'notes/uncommitted.md')],
          ['collections/transcripts/session-1.md', path.join(personalRepo, 'transcripts/session-1.md')],
          ['collections/svelte/diagram.bin', path.join(personalRepo, 'svelte/diagram.bin')],
        ];

        // Act & Assert
        for (const [key, dst] of pairs) {
          expect(await sha256File(dst)).toBe(sourceHashes[key]);
        }
      });

      it('then preserves git commit history, branches, and origin remote', async () => {
        // Arrange
        const personalRepo = path.join(homeDir, 'wikis', 'personal', 'repo');

        // Act
        const logOut = await git(personalRepo, ['log', '--oneline']);
        const branches = await git(personalRepo, ['branch', '--format=%(refname:short)']);
        const origin = await git(personalRepo, ['remote', 'get-url', 'origin']);

        // Assert
        expect(stepDetails.preservedGitHistory).toBe(true);
        expect(logOut).toContain('legacy commit 1');
        expect(branches.split(/\r?\n/)).toContain('user/alice');
        expect(origin).toBe(bareOrigin);
      });

      it('then copies legacy meta records under wikis/<slug>/meta/ with exact checksums', async () => {
        // Arrange
        const personalMeta = path.join(homeDir, 'wikis/personal/meta/svelte/.meta/records/rec-1.md');
        const extMeta = path.join(homeDir, 'wikis/ext-proj/meta/.meta/records/rec-ext.md');

        // Act & Assert
        expect(await sha256File(personalMeta)).toBe(sourceHashes['meta/svelte/.meta/records/rec-1.md']);
        expect(await sha256File(extMeta)).toBe(sourceHashes['meta/ext-proj/.meta/records/rec-ext.md']);
      });

      it('then keeps legacy collections/, registry.json, and meta/ byte-for-byte intact', async () => {
        // Arrange & Act & Assert
        for (const [rel, expectedHash] of Object.entries(sourceHashes)) {
          expect(await sha256File(path.join(homeDir, rel))).toBe(expectedHash);
        }
        expect(manifest.legacyPathsRetained.length).toBeGreaterThanOrEqual(2);
      });

      it('then writes debug log, manifest.json, and tree-before-after.txt to e2e/outputs/cli/migrate/', async () => {
        // Arrange & Act
        const logOut = await fs.readFile(path.join(OUTPUT_DIR, 'diffwiki.log'), 'utf8');
        const manifestOut = await fs.readFile(path.join(OUTPUT_DIR, 'manifest.json'), 'utf8');
        const treeOut = await fs.readFile(path.join(OUTPUT_DIR, 'tree-before-after.txt'), 'utf8');

        // Assert
        expect(logOut).toContain('migration complete');
        expect(manifestOut).toContain('"verifiedChecksums"');
        expect(treeOut).toContain('=== BEFORE ===');
        expect(treeOut).toContain('=== AFTER ===');
      });
    });
  });

  describe('given a pre-existing conflicting target directory', () => {
    it('then CLI exits non-zero and leaves legacy registry.json and collections/* untouched', async () => {
      // Arrange
      const tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-mig-conflict-')));
      try {
        const homeDir = path.join(tmpRoot, 'home');
        await fs.mkdir(path.join(homeDir, 'collections', 'notes'), { recursive: true });
        await fs.writeFile(path.join(homeDir, 'collections', 'notes', 'a.md'), '# A\n', 'utf8');
        await fs.writeFile(
          path.join(homeDir, 'registry.json'),
          JSON.stringify({
            version: 1,
            collections: [{ name: 'notes', type: 'global', path: path.join(homeDir, 'collections', 'notes') }],
          }),
          'utf8',
        );
        const beforeHash = await sha256File(path.join(homeDir, 'collections', 'notes', 'a.md'));

        // Plant conflicting non-empty target.
        const conflictTarget = path.join(homeDir, 'wikis', 'personal', 'repo');
        await fs.mkdir(conflictTarget, { recursive: true });
        await fs.writeFile(path.join(conflictTarget, 'existing.txt'), 'do not clobber\n', 'utf8');

        // Act
        const res = await runCli(['--log', 'debug', 'migrate'], { ...process.env, DIFFWIKI_HOME: homeDir });

        // Assert
        expect(res.code).not.toBe(0);
        expect(res.stderr).toContain('MigrationConflictError');
        expect(await sha256File(path.join(homeDir, 'collections', 'notes', 'a.md'))).toBe(beforeHash);
        await expect(fs.access(path.join(homeDir, 'wikis.json'))).rejects.toThrow();
        expect(await fs.readFile(path.join(conflictTarget, 'existing.txt'), 'utf8')).toBe('do not clobber\n');
      } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      }
    });
  });
});
