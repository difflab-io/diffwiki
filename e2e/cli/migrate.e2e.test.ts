import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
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

async function renderVisualTree(root: string, label: string, prefix = ''): Promise<string[]> {
  const lines = prefix === '' ? [`${label}/`] : [];
  const items = (await fs.readdir(root, { withFileTypes: true }))
    .filter((item) => item.name !== '.git' && item.name !== 'logs')
    .sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const isLast = i === items.length - 1;
    const branch = isLast ? '└── ' : '├── ';
    const childPrefix = `${prefix}${isLast ? '    ' : '│   '}`;
    if (item.isDirectory()) {
      lines.push(`${prefix}${branch}${item.name}/`);
      lines.push(...(await renderVisualTree(path.join(root, item.name), item.name, childPrefix)));
    } else {
      lines.push(`${prefix}${branch}${item.name}`);
    }
  }
  return lines;
}

function renderUnifiedDiff(beforeLabel: string, afterLabel: string, beforeText: string, afterText: string): string[] {
  const beforeLines = beforeText.trimEnd().split('\n');
  const afterLines = afterText.trimEnd().split('\n');
  const out = [`--- ${beforeLabel}`, `+++ ${afterLabel}`];
  let i = 0;
  let j = 0;
  while (i < beforeLines.length || j < afterLines.length) {
    if (i < beforeLines.length && j < afterLines.length && beforeLines[i] === afterLines[j]) {
      out.push(`  ${beforeLines[i]}`);
      i++;
      j++;
      continue;
    }
    const nextMatchInAfter = i < beforeLines.length ? afterLines.indexOf(beforeLines[i]!, j) : -1;
    const nextMatchInBefore = j < afterLines.length ? beforeLines.indexOf(afterLines[j]!, i) : -1;
    if (nextMatchInAfter !== -1 && (nextMatchInBefore === -1 || nextMatchInAfter - j <= nextMatchInBefore - i)) {
      while (j < nextMatchInAfter) {
        out.push(`+ ${afterLines[j]}`);
        j++;
      }
    } else if (nextMatchInBefore !== -1) {
      while (i < nextMatchInBefore) {
        out.push(`- ${beforeLines[i]}`);
        i++;
      }
    } else {
      if (i < beforeLines.length) {
        out.push(`- ${beforeLines[i]}`);
        i++;
      }
      if (j < afterLines.length) {
        out.push(`+ ${afterLines[j]}`);
        j++;
      }
    }
  }
  return out;
}

const LOG_BADGE: Record<string, { emoji: string; level: string }> = {
  TRACE: { emoji: '⚪', level: 'TRACE' },
  DEBUG: { emoji: '⚪', level: 'DEBUG' },
  INFO: { emoji: '🔵', level: 'INFO' },
  WARNING: { emoji: '🟡', level: 'WARN' },
  WARN: { emoji: '🟡', level: 'WARN' },
  ERROR: { emoji: '🔴', level: 'ERROR' },
  FATAL: { emoji: '💥', level: 'FATAL' },
};

function summarizeLogProps(props: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(props)) {
    if (k === 'home' || k === 'path') continue;
    if (Array.isArray(v)) {
      parts.push(`${k}=${v.join(',')}`);
    } else if (v !== undefined && v !== null) {
      parts.push(`${k}=${String(v)}`);
    }
  }
  return parts.length > 0 ? ` (${parts.join(' ')})` : '';
}

function formatPrettyLog(rawFileLog: string, stderrLog: string): string {
  const tsRe = /^\d{4}-\d{2}-\d{2}\s+(\d{2}:\d{2}:\d{2}\.\d{3})\s+\+00:00\s+\[[A-Z]+\]\s+([^:]+):\s*(.*)$/;
  const stderrRe = /^([A-Z]+)\s+\[([^\]]+)\]\s+([^{]+?)(?:\s+(\{.*\}))?$/;

  const timestamps = rawFileLog
    .split('\n')
    .map((l) => tsRe.exec(l.trim())?.[1] ?? null)
    .filter((t): t is string => t !== null);

  const stderrLines = stderrLog
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  return stderrLines
    .map((line, idx) => {
      const m = stderrRe.exec(line);
      if (!m) return line;
      const [, lvl, mod, msg, rawJson] = m;
      const badge = LOG_BADGE[lvl!] ?? { emoji: '⚪', level: lvl! };
      const ts = timestamps[idx] ?? timestamps[timestamps.length - 1] ?? '00:00:00.000';
      let suffix = '';
      if (rawJson) {
        try {
          suffix = summarizeLogProps(JSON.parse(rawJson) as Record<string, unknown>);
        } catch {
          suffix = '';
        }
      }
      return `${badge.emoji} ${badge.level}|${ts}: [${mod}] ${msg!.trim()}${suffix}`;
    })
    .join('\n');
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
      it('then prints planned migration steps without modifying disk', async () => {
        // Arrange & Act
        const res = await runCli(['migrate', '--dry-run', '--json'], env);
        const parsed = JSON.parse(res.stdout) as {
          dryRun: boolean;
          status: string;
          toVersion: string;
          steps: Array<{ id: string; fromVersion: string; toVersion: string }>;
        };

        // Assert
        expect(res.code, res.stderr).toBe(0);
        expect(parsed.dryRun).toBe(true);
        expect(parsed.status).toBe('planned');
        expect(parsed.toVersion).toBe('0.27.0');
        expect(parsed.steps.map((s) => s.id)).toEqual(['first-class-wikis', 'article-dirs-and-colocated-meta']);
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
        appliedAt: string;
      }>;
    };
    let migratedRegistry: {
      version: number;
      wikis: Array<{ slug: string; path: string; managed: boolean }>;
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
        'templates/guide-template.md': '---\ntitle: Guide Template\n---\n# Guide\n',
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
      expect(manifest.steps.map((s) => s.id)).toContain('first-class-wikis');
      migratedRegistry = JSON.parse(
        await fs.readFile(path.join(homeDir, 'wikis.json'), 'utf8'),
      ) as typeof migratedRegistry;
      afterTree = await listTree(homeDir);

      // Retain human-verifiable artifacts under e2e/outputs/cli/migrate/.
      const logContent = await fs.readFile(path.join(homeDir, 'logs', 'diffwiki.log'), 'utf8');
      await fs.writeFile(path.join(OUTPUT_DIR, 'diffwiki.log'), logContent, 'utf8');
      await fs.writeFile(
        path.join(OUTPUT_DIR, 'manifest.json'),
        `${JSON.stringify({ manifest, migratedRegistry, sourceHashes }, null, 2)}\n`,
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
        const slugs = migratedRegistry.wikis.map((w) => w.slug);
        const personal = migratedRegistry.wikis.find((w) => w.slug === 'personal');

        // Assert
        expect(manifest.status).toBe('migrated');
        expect(manifest.toVersion).toBe('0.27.0');
        expect(manifest.steps.map((s) => s.id)).toEqual(['first-class-wikis', 'article-dirs-and-colocated-meta']);
        expect(migratedRegistry.version).toBe(2);
        expect(slugs).toEqual(['personal', 'ext-proj']);
        expect(personal?.path).toBe(path.join(homeDir, 'wikis', 'personal', 'repo'));
        expect(personal?.managed).toBe(true);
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
        expect(config.version).toBe('0.27.0');
        expect(config.defaultWiki).toBe('personal');
        expect(config.editor).toBe('hx');
        expect(config.appliedMigrations?.map((m) => m.id)).toEqual([
          'first-class-wikis',
          'article-dirs-and-colocated-meta',
        ]);
        await expect(fs.access(path.join(homeDir, 'schema.json'))).rejects.toThrow();
      });

      it('then every copied file matches its source SHA-256 checksum byte-for-byte', async () => {
        // Arrange
        // Note: personal has a local bare remote without a forge adapter, so first-class-wikis
        // marks it read-only and article-dirs-and-colocated-meta skips it while converting writable ext-proj.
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
        await expect(fs.access(path.join(externalRepo, 'wiki', 'api', 'index.md'))).resolves.toBeUndefined();
      });

      it('then preserves git commit history, branches, and origin remote', async () => {
        // Arrange
        const personalRepo = path.join(homeDir, 'wikis', 'personal', 'repo');

        // Act
        const logOut = await git(personalRepo, ['log', '--oneline']);
        const branches = await git(personalRepo, ['branch', '--format=%(refname:short)']);
        const origin = await git(personalRepo, ['remote', 'get-url', 'origin']);

        // Assert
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

      it('then excludes legacy home templates/ and meta/ from wikis/personal/repo while keeping them at home root', async () => {
        // Arrange
        const personalRepo = path.join(homeDir, 'wikis', 'personal', 'repo');

        // Act & Assert
        await expect(fs.access(path.join(personalRepo, 'templates'))).rejects.toThrow();
        await expect(fs.access(path.join(personalRepo, 'meta'))).rejects.toThrow();
        await expect(fs.access(path.join(homeDir, 'templates', 'guide-template.md'))).resolves.toBeUndefined();
      });

      it('then keeps legacy collections/, registry.json, and meta/ byte-for-byte intact', async () => {
        // Arrange & Act & Assert
        for (const [rel, expectedHash] of Object.entries(sourceHashes)) {
          expect(await sha256File(path.join(homeDir, rel))).toBe(expectedHash);
        }
      });

      it('then writes debug log, manifest.json, and tree-before-after.txt to e2e/outputs/cli/migrate/', async () => {
        // Arrange & Act
        const logOut = await fs.readFile(path.join(OUTPUT_DIR, 'diffwiki.log'), 'utf8');
        const manifestOut = await fs.readFile(path.join(OUTPUT_DIR, 'manifest.json'), 'utf8');
        const treeOut = await fs.readFile(path.join(OUTPUT_DIR, 'tree-before-after.txt'), 'utf8');

        // Assert
        expect(logOut).toContain('migration complete');
        expect(logOut).toContain('SHA-256');
        expect(manifestOut).toContain('"first-class-wikis"');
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
        expect(res.stderr).toContain('TargetConflictError');
        expect(await sha256File(path.join(homeDir, 'collections', 'notes', 'a.md'))).toBe(beforeHash);
        await expect(fs.access(path.join(homeDir, 'wikis.json'))).rejects.toThrow();
        expect(await fs.readFile(path.join(conflictTarget, 'existing.txt'), 'utf8')).toBe('do not clobber\n');
      } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      }
    });
  });

  describe('given a 0.24.0 home with managed, local writable, and read-only wikis plus legacy wikis/<slug>/meta records', () => {
    let tmpRoot: string;
    let homeDir: string;
    let managedRepo: string;
    let localRepo: string;
    let readonlyRepo: string;
    let env: NodeJS.ProcessEnv;
    let guardRes: CliOutput;
    let dryRunRes: CliOutput;
    let migrateRes: CliOutput;
    let secondRunRes: CliOutput;
    let legacyMetaHash: string;
    let legacyAttachmentHash: string;

    beforeAll(async () => {
      tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-mig-027-')));
      homeDir = path.join(tmpRoot, 'home');
      managedRepo = path.join(homeDir, 'wikis', 'personal', 'repo');
      localRepo = path.join(tmpRoot, 'local-project');
      readonlyRepo = path.join(homeDir, 'wikis', 'upstream', 'repo');

      await fs.mkdir(path.join(managedRepo, 'guide'), { recursive: true });
      await fs.mkdir(path.join(localRepo, 'docs'), { recursive: true });
      await fs.mkdir(readonlyRepo, { recursive: true });

      // Managed repo with committed articles + one dirty untracked draft.
      await git(managedRepo, ['init', '-b', 'main']);
      await git(managedRepo, ['config', 'user.email', 'test@example.com']);
      await git(managedRepo, ['config', 'user.name', 'Test']);
      await fs.writeFile(
        path.join(managedRepo, 'intro.md'),
        '---\ntitle: Intro\n---\n\nSee [setup](./guide/setup.md) and [external](https://example.com).\n\n```md\n[code](./guide/setup.md)\n```\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(managedRepo, 'guide', 'setup.md'),
        '---\ntitle: Setup\n---\n\nBack to [intro](../intro.md).\n',
        'utf8',
      );
      await git(managedRepo, ['add', '.']);
      await git(managedRepo, ['commit', '-m', 'seed flat articles']);
      await fs.writeFile(path.join(managedRepo, 'wip.md'), '---\ntitle: WIP\nstatus: draft\n---\n# WIP\n', 'utf8');

      // Local writable unmanaged repo.
      await git(localRepo, ['init', '-b', 'main']);
      await git(localRepo, ['config', 'user.email', 'test@example.com']);
      await git(localRepo, ['config', 'user.name', 'Test']);
      await fs.writeFile(path.join(localRepo, 'docs', 'api.md'), '---\ntitle: API\n---\n# API\n', 'utf8');
      await git(localRepo, ['add', '.']);
      await git(localRepo, ['commit', '-m', 'seed local docs']);

      // Read-only repo (must stay untouched).
      await fs.writeFile(path.join(readonlyRepo, 'readme-note.md'), '---\ntitle: Upstream\n---\n# Upstream\n', 'utf8');

      // Legacy wikis/personal/meta records, companion .sources/, and attachments.
      const legacyRecDir = path.join(homeDir, 'wikis', 'personal', 'meta', '.meta', 'records');
      const legacySourcesDir = path.join(legacyRecDir, '20261201-note.sources');
      const legacyAttDir = path.join(homeDir, 'wikis', 'personal', 'meta', '.meta', 'attachments', '20261201-note');
      await fs.mkdir(legacySourcesDir, { recursive: true });
      await fs.mkdir(legacyAttDir, { recursive: true });
      const legacyRecFile = path.join(legacyRecDir, '20261201-note.md');
      const legacyArticleKeyRecFile = path.join(legacyRecDir, '20261202-legacy-key.md');
      const legacySourceFile = path.join(legacySourcesDir, 'snippet.txt');
      const legacyAttFile = path.join(legacyAttDir, 'evidence.txt');
      await fs.writeFile(
        legacyRecFile,
        '---\nkind: history\ncollection: personal\narticle_path: guide/setup.md\ncaptured_at: "2026-12-01T00:00:00.000Z"\n---\n\nVerbatim evidence.\n',
        'utf8',
      );
      await fs.writeFile(
        legacyArticleKeyRecFile,
        '---\nkind: history\ncollection: personal\narticle: intro.md\ncaptured_at: "2026-12-02T00:00:00.000Z"\n---\n\nLegacy article key evidence.\n',
        'utf8',
      );
      await fs.writeFile(legacySourceFile, 'companion-source-bytes\n', 'utf8');
      await fs.writeFile(legacyAttFile, 'raw-evidence-bytes\n', 'utf8');
      legacyMetaHash = await sha256File(legacyRecFile);
      legacyAttachmentHash = await sha256File(legacyAttFile);

      const now = new Date().toISOString();
      await fs.writeFile(
        path.join(homeDir, 'wikis.json'),
        JSON.stringify(
          {
            version: 2,
            wikis: [
              {
                id: `local:${managedRepo}:.`,
                slug: 'personal',
                title: 'Personal',
                source: { kind: 'local' },
                path: managedRepo,
                repoRoot: managedRepo,
                subPath: '.',
                managed: true,
                writable: true,
                createdAt: now,
              },
              {
                id: `local:${localRepo}:docs`,
                slug: 'local-proj',
                title: 'Local Project',
                source: { kind: 'local' },
                path: path.join(localRepo, 'docs'),
                repoRoot: localRepo,
                subPath: 'docs',
                managed: false,
                writable: true,
                createdAt: now,
              },
              {
                id: 'github.com/org/upstream:.',
                slug: 'upstream',
                title: 'Upstream',
                source: { kind: 'remote', remoteUrl: 'https://github.com/org/upstream.git' },
                path: readonlyRepo,
                repoRoot: readonlyRepo,
                subPath: '.',
                managed: true,
                writable: false,
                createdAt: now,
              },
            ],
          },
          null,
          2,
        ),
        'utf8',
      );
      await fs.writeFile(
        path.join(homeDir, 'config.json'),
        JSON.stringify({ version: '0.24.0', defaultWiki: 'personal' }, null, 2),
        'utf8',
      );

      env = { ...process.env, DIFFWIKI_HOME: homeDir };
      const beforeTree = await renderVisualTree(path.join(homeDir, 'wikis', 'personal'), 'wikis/personal');
      const beforeRecordText = await fs.readFile(legacyRecFile, 'utf8');
      const beforeLegacyKeyText = await fs.readFile(legacyArticleKeyRecFile, 'utf8');
      const beforeIntroText = await fs.readFile(path.join(managedRepo, 'intro.md'), 'utf8');
      guardRes = await runCli(['list'], env);
      dryRunRes = await runCli(['migrate', '--dry-run', '--json'], env);
      migrateRes = await runCli(['--log', 'debug', 'migrate', '--json'], env);
      secondRunRes = await runCli(['migrate', '--json'], env);

      const afterTree = await renderVisualTree(path.join(homeDir, 'wikis', 'personal'), 'wikis/personal');
      const colocatedRecFile = path.join(managedRepo, 'guide', 'setup', '.meta', 'records', '20261201-note.md');
      const colocatedLegacyKeyFile = path.join(managedRepo, 'intro', '.meta', 'records', '20261202-legacy-key.md');
      const colocatedIntroFile = path.join(managedRepo, 'intro', 'index.md');
      const afterRecordText = await fs.readFile(colocatedRecFile, 'utf8');
      const afterLegacyKeyText = await fs.readFile(colocatedLegacyKeyFile, 'utf8');
      const afterIntroText = await fs.readFile(colocatedIntroFile, 'utf8');
      const articleManifest = await fs.readFile(path.join(managedRepo, 'guide', 'setup', '.meta', 'META.md'), 'utf8');
      const rawDebugLog = await fs.readFile(path.join(homeDir, 'logs', 'diffwiki.log'), 'utf8');

      await fs.writeFile(
        path.join(OUTPUT_DIR, 'colocated-meta-before-after.log'),
        [
          '--- [tree] Before (0.24.0 flat layout + central wikis/personal/meta) ---',
          ...beforeTree,
          '',
          '--- [tree] After (0.27.0 article dirs + colocated .meta/) ---',
          ...afterTree,
          '',
          '--- [diff] Metadata record rewrite (article_path + collection -> wiki) ---',
          ...renderUnifiedDiff(
            'wikis/personal/meta/.meta/records/20261201-note.md',
            'wikis/personal/repo/guide/setup/.meta/records/20261201-note.md',
            beforeRecordText,
            afterRecordText,
          ),
          '',
          '--- [diff] Legacy article: key normalized to article_path: ---',
          ...renderUnifiedDiff(
            'wikis/personal/meta/.meta/records/20261202-legacy-key.md',
            'wikis/personal/repo/intro/.meta/records/20261202-legacy-key.md',
            beforeLegacyKeyText,
            afterLegacyKeyText,
          ),
          '',
          '--- [diff] Article relative link rewrite (fenced code untouched) ---',
          ...renderUnifiedDiff('repo/intro.md', 'repo/intro/index.md', beforeIntroText, afterIntroText),
          '',
          '--- [generated] repo/guide/setup/.meta/META.md ---',
          articleManifest.trimEnd(),
          '',
        ].join('\n'),
        'utf8',
      );
      await fs.writeFile(
        path.join(OUTPUT_DIR, 'colocated-meta-migrate.pretty.log'),
        `${formatPrettyLog(rawDebugLog, migrateRes.stderr)}\n`,
        'utf8',
      );
    });

    afterAll(async () => {
      await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    });

    describe('when running a normal CLI command before migrating', () => {
      it('then startup guard exits with LegacyMigrationRequiredError', () => {
        // Assert
        expect(guardRes.code).not.toBe(0);
        expect(guardRes.stderr).toContain('LegacyMigrationRequiredError');
        expect(guardRes.stderr).toContain('diffwiki migrate');
      });
    });

    describe('when running diffwiki migrate --dry-run --json', () => {
      it('then it plans article-dirs-and-colocated-meta without mutating config before live run', () => {
        // Arrange & Act
        const parsed = JSON.parse(dryRunRes.stdout) as {
          dryRun: boolean;
          status: string;
          toVersion: string;
          steps: Array<{ id: string }>;
        };

        // Assert
        expect(dryRunRes.code, dryRunRes.stderr).toBe(0);
        expect(parsed.dryRun).toBe(true);
        expect(parsed.status).toBe('planned');
        expect(parsed.toVersion).toBe('0.27.0');
        expect(parsed.steps.map((s) => s.id)).toEqual(['article-dirs-and-colocated-meta']);
      });
    });

    describe('when running diffwiki migrate --json', () => {
      it('then flat articles in managed wikis move to <slug>/index.md and keep dirty drafts uncommitted', async () => {
        // Assert
        expect(migrateRes.code, migrateRes.stderr).toBe(0);
        await expect(fs.access(path.join(managedRepo, 'intro', 'index.md'))).resolves.toBeUndefined();
        await expect(fs.access(path.join(managedRepo, 'guide', 'setup', 'index.md'))).resolves.toBeUndefined();
        await expect(fs.access(path.join(managedRepo, 'wip', 'index.md'))).resolves.toBeUndefined();
        await expect(fs.access(path.join(managedRepo, 'intro.md'))).rejects.toThrow();
        const status = await git(managedRepo, ['status', '--porcelain', '-uall']);
        expect(status).toContain('wip/index.md');
        expect(status).toContain('guide/setup/.meta/records/20261201-note.md');
        expect(status).not.toContain('.meta/attachments/');
        expect(status).not.toContain('.meta/local/');
        const gitLog = await git(managedRepo, ['log', '-1', '--pretty=%s']);
        expect(gitLog).toContain('chore(migrate)');
      });

      it('then flat articles in local writable wikis move to <slug>/index.md without auto-committing', async () => {
        // Assert
        await expect(fs.access(path.join(localRepo, 'docs', 'api', 'index.md'))).resolves.toBeUndefined();
        await expect(fs.access(path.join(localRepo, 'docs', 'api.md'))).rejects.toThrow();
        const commitCount = await git(localRepo, ['rev-list', '--count', 'HEAD']);
        expect(commitCount).toBe('1');
      });

      it('then relative sibling links rewrite for relocated leaves while preserving fenced code blocks', async () => {
        // Assert
        const intro = await fs.readFile(path.join(managedRepo, 'intro', 'index.md'), 'utf8');
        const setup = await fs.readFile(path.join(managedRepo, 'guide', 'setup', 'index.md'), 'utf8');
        expect(intro).toContain('[setup](../guide/setup/index.md)');
        expect(intro).toContain('[external](https://example.com)');
        expect(intro).toContain('[code](./guide/setup.md)');
        expect(setup).toContain('[intro](../../intro/index.md)');
      });

      it('then legacy meta records, companion .sources/, and attachments copy into colocated <slug>/.meta/ with updated article_path', async () => {
        // Assert
        const colocatedRec = path.join(managedRepo, 'guide', 'setup', '.meta', 'records', '20261201-note.md');
        const colocatedSource = path.join(
          managedRepo,
          'guide',
          'setup',
          '.meta',
          'records',
          '20261201-note.sources',
          'snippet.txt',
        );
        const colocatedLegacyKeyRec = path.join(managedRepo, 'intro', '.meta', 'records', '20261202-legacy-key.md');
        const colocatedAtt = path.join(
          managedRepo,
          'guide',
          'setup',
          '.meta',
          'attachments',
          '20261201-note',
          'evidence.txt',
        );
        const recContent = await fs.readFile(colocatedRec, 'utf8');
        const legacyKeyContent = await fs.readFile(colocatedLegacyKeyRec, 'utf8');
        expect(recContent).toContain('article_path: guide/setup/index.md');
        expect(recContent).toContain('wiki: personal');
        expect(recContent).toContain('Verbatim evidence.');
        expect(legacyKeyContent).toContain('article_path: intro/index.md');
        expect(legacyKeyContent).toContain('wiki: personal');
        expect(await fs.readFile(colocatedSource, 'utf8')).toBe('companion-source-bytes\n');
        expect(await sha256File(colocatedAtt)).toBe(legacyAttachmentHash);
        const manifestText = await fs.readFile(path.join(managedRepo, 'guide', 'setup', '.meta', 'META.md'), 'utf8');
        expect(manifestText).toContain('20261201-note');
      });

      it('then legacy wikis/<slug>/meta remains byte-for-byte intact on disk', async () => {
        // Assert
        const legacyRecFile = path.join(homeDir, 'wikis', 'personal', 'meta', '.meta', 'records', '20261201-note.md');
        const legacyAttFile = path.join(
          homeDir,
          'wikis',
          'personal',
          'meta',
          '.meta',
          'attachments',
          '20261201-note',
          'evidence.txt',
        );
        expect(await sha256File(legacyRecFile)).toBe(legacyMetaHash);
        expect(await sha256File(legacyAttFile)).toBe(legacyAttachmentHash);
      });

      it('then read-only wikis are skipped untouched', async () => {
        // Assert
        await expect(fs.access(path.join(readonlyRepo, 'readme-note.md'))).resolves.toBeUndefined();
        await expect(fs.access(path.join(readonlyRepo, 'readme-note', 'index.md'))).rejects.toThrow();
      });

      it('then config.json records version 0.27.0 and appliedMigrations', async () => {
        // Assert
        const cfg = JSON.parse(await fs.readFile(path.join(homeDir, 'config.json'), 'utf8')) as {
          version?: string;
          appliedMigrations?: Array<{ id: string }>;
        };
        expect(cfg.version).toBe('0.27.0');
        expect(cfg.appliedMigrations?.map((m) => m.id)).toEqual(['article-dirs-and-colocated-meta']);
      });

      it('then writes visual tree, unified diffs, and pretty debug log to e2e/outputs/cli/migrate/', async () => {
        // Arrange & Act
        const logOut = await fs.readFile(path.join(OUTPUT_DIR, 'colocated-meta-before-after.log'), 'utf8');
        const prettyLog = await fs.readFile(path.join(OUTPUT_DIR, 'colocated-meta-migrate.pretty.log'), 'utf8');

        // Assert
        expect(logOut).toContain('├── ');
        expect(logOut).toContain('- article_path: guide/setup.md');
        expect(logOut).toContain('+ article_path: guide/setup/index.md');
        expect(logOut).toContain('- article: intro.md');
        expect(logOut).toContain('+ article_path: intro/index.md');
        expect(prettyLog).toContain('⚪ DEBUG|');
        expect(prettyLog).toContain('wiki=personal');
        expect(prettyLog).toContain('convertedArticles=');
      });

      it('when running diffwiki migrate a second time, then it reports up-to-date', () => {
        // Arrange & Act
        const parsed = JSON.parse(secondRunRes.stdout) as { status: string; steps: unknown[] };

        // Assert
        expect(secondRunRes.code, secondRunRes.stderr).toBe(0);
        expect(parsed.status).toBe('up-to-date');
        expect(parsed.steps).toEqual([]);
      });
    });
  });

  describe('given a legacy 0.0.0 home with local collections/', () => {
    let tmpRoot: string;
    let homeDir: string;
    let res: CliOutput;
    let parsed: { status: string; toVersion: string; steps: Array<{ id: string }> };

    beforeAll(async () => {
      tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-mig-chain-')));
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
      res = await runCli(['migrate', '--json'], { ...process.env, DIFFWIKI_HOME: homeDir });
      parsed = JSON.parse(res.stdout) as typeof parsed;
    });

    afterAll(async () => {
      await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    });

    describe('when running diffwiki migrate --json', () => {
      it('then first-class-wikis runs first and article-dirs-and-colocated-meta runs next to reach 0.27.0', () => {
        // Assert
        expect(res.code, res.stderr).toBe(0);
        expect(parsed.status).toBe('migrated');
        expect(parsed.toVersion).toBe('0.27.0');
        expect(parsed.steps.map((s) => s.id)).toEqual(['first-class-wikis', 'article-dirs-and-colocated-meta']);
      });

      it('then converted articles live at <slug>/index.md with colocated .meta/', async () => {
        // Assert
        const personalRepo = path.join(homeDir, 'wikis', 'personal', 'repo');
        await expect(fs.access(path.join(personalRepo, 'svelte', 'runes', 'index.md'))).resolves.toBeUndefined();
        await expect(fs.access(path.join(personalRepo, '.meta', 'META.md'))).resolves.toBeUndefined();
      });
    });
  });
});
