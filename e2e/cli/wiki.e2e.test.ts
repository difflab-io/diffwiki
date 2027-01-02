import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const CLI_BIN = path.join(REPO_ROOT, 'apps/diffwiki/dist/bin.js');
const OUTPUT_DIR = path.join(REPO_ROOT, 'e2e/outputs/cli/wiki');

interface CliOutput {
  code: number;
  stdout: string;
  stderr: string;
}

const capturedOutputs: Record<string, unknown> = {};
const capturedLogs: string[] = [];

async function runCli(args: string[], opts: { cwd?: string; env: NodeJS.ProcessEnv }): Promise<CliOutput> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
      cwd: opts.cwd,
      env: opts.env,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof e.code === 'number' ? e.code : 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, env });
  return stdout.trim();
}

async function seedBareRemote(root: string, name: string, files: Record<string, string>): Promise<string> {
  const bare = path.join(root, `${name}.git`);
  const seed = path.join(root, `${name}-seed`);
  await fs.mkdir(seed, { recursive: true });
  await git(root, ['init', '--bare', '-b', 'main', bare]);
  await git(seed, ['init', '-b', 'main']);
  await git(seed, ['config', 'user.email', 'test@example.com']);
  await git(seed, ['config', 'user.name', 'Test User']);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(seed, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, 'utf8');
  }
  await git(seed, ['add', '-A']);
  await git(seed, ['commit', '-m', `seed ${name}`]);
  await git(seed, ['remote', 'add', 'origin', bare]);
  await git(seed, ['push', 'origin', 'main']);
  await fs.rm(seed, { recursive: true, force: true });
  return bare;
}

async function pushUpstreamCommit(
  root: string,
  bare: string,
  files: Record<string, string>,
  message: string,
): Promise<void> {
  const work = await fs.mkdtemp(path.join(root, 'up-'));
  try {
    await git(root, ['clone', bare, work]);
    await git(work, ['config', 'user.email', 'upstream@example.com']);
    await git(work, ['config', 'user.name', 'Upstream']);
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(work, rel);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, content, 'utf8');
    }
    await git(work, ['add', '-A']);
    await git(work, ['commit', '-m', message]);
    await git(work, ['push', 'origin', 'main']);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

async function createGhShim(binDir: string, stateFile: string): Promise<void> {
  await fs.mkdir(binDir, { recursive: true });
  const script = `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
if (args[0] === '--version') { console.log('gh version 2.60.0'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') { console.log('Logged in to github.com'); process.exit(0); }
if (args[0] === 'api' && args[1] === 'user') { console.log('alice'); process.exit(0); }
if (args[0] === 'api' && args[1]?.startsWith('repos/')) {
  const push = state.pushPerms[args[1]] === true;
  console.log(push ? 'true' : 'false');
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'list') {
  const repoIdx = args.indexOf('-R');
  const repo = repoIdx !== -1 ? args[repoIdx + 1] : 'default';
  const pr = state.openPrs[repo];
  console.log(JSON.stringify(pr ? [{ number: pr.number, url: pr.url, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }] : []));
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'create') {
  const repoIdx = args.indexOf('-R');
  const repo = repoIdx !== -1 ? args[repoIdx + 1] : 'default';
  const num = (state.nextPr || 10) + 1;
  state.nextPr = num;
  const url = 'https://github.com/' + repo + '/pull/' + num;
  state.openPrs[repo] = { number: num, url };
  fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state, null, 2));
  console.log(url);
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'edit') { process.exit(0); }
process.exit(0);
`;
  const ghPath = path.join(binDir, 'gh');
  await fs.writeFile(ghPath, script, 'utf8');
  await fs.chmod(ghPath, 0o755);
}

describe('CLI e2e: wikis, read-only guards, batch sync, and safe removal', () => {
  beforeAll(async () => {
    await fs.mkdir(OUTPUT_DIR, { recursive: true });
  });

  afterAll(async () => {
    await fs.writeFile(path.join(OUTPUT_DIR, 'outputs.json'), `${JSON.stringify(capturedOutputs, null, 2)}\n`, 'utf8');
    await fs.writeFile(path.join(OUTPUT_DIR, 'diffwiki.log'), `${capturedLogs.join('\n')}\n`, 'utf8');
  });

  let tmpRoot: string;
  let homeDir: string;
  let binDir: string;
  let gitConfigPath: string;
  let ghStateFile: string;
  let writableBare: string;
  let readOnlyBare: string;
  let env: NodeJS.ProcessEnv;

  beforeEach(async () => {
    tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-cli-wiki-e2e-')));
    homeDir = path.join(tmpRoot, 'home');
    binDir = path.join(tmpRoot, 'bin');
    gitConfigPath = path.join(tmpRoot, 'gitconfig');
    ghStateFile = path.join(tmpRoot, 'gh-state.json');

    writableBare = await seedBareRemote(tmpRoot, 'team-wiki', {
      'diffwiki.yaml': 'title: Team Wiki\npath: .\n',
      'guides/intro.md': '---\ntitle: Team Intro\n---\n# Team Intro\n',
    });
    readOnlyBare = await seedBareRemote(tmpRoot, 'public-docs', {
      'docs/index.md': '---\ntitle: Public Docs\n---\n# Public Docs\n',
    });

    await fs.writeFile(
      gitConfigPath,
      [
        '[user]',
        '\tname = Alice',
        '\temail = alice@example.com',
        `[url "${writableBare}"]`,
        '\tinsteadOf = https://github.com/acme/team-wiki.git',
        `[url "${readOnlyBare}"]`,
        '\tinsteadOf = https://github.com/oss/public-docs.git',
        '',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      ghStateFile,
      JSON.stringify({
        pushPerms: { 'repos/acme/team-wiki': true, 'repos/oss/public-docs': false },
        openPrs: {},
        nextPr: 20,
      }),
      'utf8',
    );
    await createGhShim(binDir, ghStateFile);

    env = {
      ...process.env,
      DIFFWIKI_HOME: homeDir,
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      GIT_CONFIG_GLOBAL: gitConfigPath,
      GIT_CONFIG_NOSYSTEM: '1',
    };
  });

  afterEach(async () => {
    const logPath = path.join(homeDir, 'logs', 'diffwiki.log');
    try {
      capturedLogs.push(await fs.readFile(logPath, 'utf8'));
    } catch {
      /* no log file written in this test */
    }
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  describe('given a local git repo and a bare remote', () => {
    let localRepo: string;
    let addLocalRes: CliOutput;
    let addRemoteRes: CliOutput;
    let listRes: CliOutput;

    beforeEach(async () => {
      localRepo = path.join(tmpRoot, 'local-notes');
      await fs.mkdir(path.join(localRepo, 'docs'), { recursive: true });
      await git(localRepo, ['init', '-b', 'main'], env);
      await fs.writeFile(path.join(localRepo, 'docs/welcome.md'), '---\ntitle: Welcome\n---\n# Welcome\n', 'utf8');
      await git(localRepo, ['add', '.'], env);
      await git(localRepo, ['commit', '-m', 'init local'], env);

      addLocalRes = await runCli(['--log', 'debug', 'add', localRepo, '--json'], { env });
      addRemoteRes = await runCli(['--log', 'debug', 'add', 'https://github.com/oss/public-docs.git', '--json'], {
        env,
      });
      listRes = await runCli(['--log', 'debug', 'list', '--json'], { env });
    });

    describe('when adding and listing wikis with --log debug --json', () => {
      it('then JSON output lists source kind, clone path, and cached writable state', () => {
        // Arrange
        expect(addLocalRes.code, addLocalRes.stderr).toBe(0);
        expect(addRemoteRes.code, addRemoteRes.stderr).toBe(0);
        expect(listRes.code, listRes.stderr).toBe(0);

        // Act
        const wikis = JSON.parse(listRes.stdout) as Array<{
          slug: string;
          managed: boolean;
          writable: boolean;
          source: { kind: string };
          path: string;
        }>;
        capturedOutputs.list = wikis;

        // Assert
        const local = wikis.find((w) => w.slug === 'local-notes');
        const remote = wikis.find((w) => w.slug === 'public-docs');
        expect(local).toMatchObject({ managed: false, writable: true, source: { kind: 'local' } });
        expect(remote).toMatchObject({ managed: true, writable: false, source: { kind: 'remote' } });
        expect(remote?.path).toContain(path.join('wikis', 'public-docs', 'repo', 'docs'));
      });

      it('then debug logs record discovery and forge permission check', async () => {
        // Arrange
        const logPath = path.join(homeDir, 'logs', 'diffwiki.log');

        // Act
        const logText = await fs.readFile(logPath, 'utf8');

        // Assert
        expect(logText).toContain('forge permission check');
        expect(logText).toContain('added remote wiki "public-docs"');
        expect(logText).toContain('added local wiki "local-notes"');
      });
    });
  });

  describe('given a remembered read-only wiki', () => {
    beforeEach(async () => {
      const added = await runCli(['--log', 'debug', 'add', 'https://github.com/oss/public-docs.git'], { env });
      expect(added.code, added.stderr).toBe(0);
    });

    describe('when running article create', () => {
      it('then CLI exits non-zero with WikiReadOnlyError and leaves files untouched', async () => {
        // Arrange
        const repoDocs = path.join(homeDir, 'wikis', 'public-docs', 'repo', 'docs');

        // Act
        const res = await runCli(['--log', 'debug', 'article', 'create', 'public-docs:Blocked Note'], { env });
        const logText = await fs.readFile(path.join(homeDir, 'logs', 'diffwiki.log'), 'utf8');
        capturedOutputs.readOnlyCreateErr = res.stderr;

        // Assert
        expect(res.code).not.toBe(0);
        expect(res.stderr).toContain('WikiReadOnlyError');
        expect(logText).toContain('blocking read-only action');
        await expect(fs.access(path.join(repoDocs, 'blocked-note', 'index.md'))).rejects.toThrow();
      });
    });

    describe('when running diffwiki push -w <slug>', () => {
      it('then CLI exits non-zero with WikiReadOnlyError', async () => {
        // Arrange & Act
        const res = await runCli(['--log', 'debug', 'push', '-w', 'public-docs'], { env });

        // Assert
        expect(res.code).not.toBe(0);
        expect(res.stderr).toContain('WikiReadOnlyError');
      });
    });
  });

  describe('given mixed writable and read-only remote wikis', () => {
    beforeEach(async () => {
      expect((await runCli(['add', 'https://github.com/acme/team-wiki.git'], { env })).code).toBe(0);
      expect((await runCli(['add', 'https://github.com/oss/public-docs.git'], { env })).code).toBe(0);
      await pushUpstreamCommit(
        tmpRoot,
        readOnlyBare,
        { 'docs/upstream-update.md': '---\ntitle: Upstream Update\n---\n# Update\n' },
        'upstream docs update',
      );
      expect(
        (await runCli(['article', 'create', 'team-wiki/guides:Local Change', '-b', '# Change\n'], { env })).code,
      ).toBe(0);
    });

    describe('when running diffwiki sync --log debug --json without -w', () => {
      it('then pulls all remote wikis, pushes only writable wikis with changes, and skips read-only cleanly', async () => {
        // Arrange & Act
        const res = await runCli(['--log', 'debug', 'sync', '--json'], { env });
        const batch = JSON.parse(res.stdout) as {
          pulled: Array<{ wiki: string; updated: boolean }>;
          pushed: Array<{ wiki: string; branch: string; pushed: boolean; prUrl?: string }>;
          skipped: Array<{ wiki: string; reason: string }>;
          errors: unknown[];
        };
        const logText = await fs.readFile(path.join(homeDir, 'logs', 'diffwiki.log'), 'utf8');
        capturedOutputs.batchSync = batch;

        // Assert
        expect(res.code, res.stderr).toBe(0);
        expect(batch.errors).toEqual([]);
        expect(batch.pulled.map((p) => p.wiki).sort()).toEqual(['public-docs', 'team-wiki']);
        expect(batch.pushed.map((p) => p.wiki)).toEqual(['team-wiki']);
        expect(batch.pushed[0]?.pushed).toBe(true);
        expect(batch.pushed[0]?.branch).toMatch(/^user\//);
        expect(batch.pushed[0]?.prUrl).toBeUndefined();
        expect(batch.skipped).toContainEqual({ wiki: 'public-docs', reason: 'read-only' });
        expect(logText).toContain('batch sync skipping push for read-only wiki "public-docs"');
        await expect(
          fs.access(path.join(homeDir, 'wikis', 'public-docs', 'repo', 'docs', 'upstream-update.md')),
        ).resolves.toBeUndefined();
      });
    });
  });

  describe('given a dirty managed clone and a user-owned local checkout', () => {
    let localRepo: string;

    beforeEach(async () => {
      expect((await runCli(['add', 'https://github.com/acme/team-wiki.git'], { env })).code).toBe(0);
      await fs.writeFile(
        path.join(homeDir, 'wikis', 'team-wiki', 'repo', 'dirty.md'),
        '---\ntitle: Dirty\n---\n# Dirty\n',
        'utf8',
      );
      localRepo = path.join(tmpRoot, 'user-checkout');
      await fs.mkdir(path.join(localRepo, 'docs'), { recursive: true });
      await git(localRepo, ['init', '-b', 'main'], env);
      await fs.writeFile(path.join(localRepo, 'docs/keep.md'), '---\ntitle: Keep\n---\n# Keep\n', 'utf8');
      await git(localRepo, ['add', '.'], env);
      await git(localRepo, ['commit', '-m', 'init checkout'], env);
      expect((await runCli(['add', localRepo], { env })).code).toBe(0);
    });

    describe('when running diffwiki remove without flags', () => {
      it('then drops the registry entry and leaves clone files on disk', async () => {
        // Arrange
        const cloneDir = path.join(homeDir, 'wikis', 'team-wiki', 'repo');

        // Act
        const res = await runCli(['remove', 'team-wiki'], { env });

        // Assert
        expect(res.code, res.stderr).toBe(0);
        await expect(fs.access(path.join(cloneDir, 'dirty.md'))).resolves.toBeUndefined();
      });
    });

    describe('when running diffwiki remove --delete-clone without --force on a dirty managed clone', () => {
      it('then exits non-zero with DirtyWikiCloneError and keeps files intact', async () => {
        // Arrange
        const cloneDir = path.join(homeDir, 'wikis', 'team-wiki', 'repo');

        // Act
        const res = await runCli(['remove', 'team-wiki', '--delete-clone'], { env });

        // Assert
        expect(res.code).not.toBe(0);
        expect(res.stderr).toContain('DirtyWikiCloneError');
        await expect(fs.access(path.join(cloneDir, 'dirty.md'))).resolves.toBeUndefined();
      });
    });

    describe('when running diffwiki remove --delete-clone --force on a dirty managed clone', () => {
      it('then deletes the managed clone directory', async () => {
        // Arrange
        const cloneDir = path.join(homeDir, 'wikis', 'team-wiki', 'repo');

        // Act
        const res = await runCli(['remove', 'team-wiki', '--delete-clone', '--force'], { env });

        // Assert
        expect(res.code, res.stderr).toBe(0);
        await expect(fs.access(cloneDir)).rejects.toThrow();
      });
    });

    describe('when running diffwiki remove --delete-clone --force on a user-owned local checkout', () => {
      it('then unregisters without deleting the user-owned checkout', async () => {
        // Arrange & Act
        const res = await runCli(['remove', 'user-checkout', '--delete-clone', '--force'], { env });

        // Assert
        expect(res.code, res.stderr).toBe(0);
        await expect(fs.access(path.join(localRepo, 'docs', 'keep.md'))).resolves.toBeUndefined();
      });
    });
  });

  describe('given remembered writable and read-only wikis for display-name renaming', () => {
    let localRepo: string;

    beforeEach(async () => {
      localRepo = path.join(tmpRoot, 'rename-local');
      await fs.mkdir(path.join(localRepo, 'wiki'), { recursive: true });
      await git(localRepo, ['init', '-b', 'main'], env);
      await fs.writeFile(
        path.join(localRepo, 'diffwiki.yaml'),
        '# keep comment\ntitle: Original Local\npath: wiki\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(localRepo, 'wiki', 'index.md'),
        '---\ntitle: Index Frontmatter Title\n---\n# Home\n',
        'utf8',
      );
      await git(localRepo, ['add', '.'], env);
      await git(localRepo, ['commit', '-m', 'init rename local'], env);

      expect((await runCli(['add', localRepo, '-n', 'local-kb'], { env })).code).toBe(0);
      expect((await runCli(['add', 'https://github.com/oss/public-docs.git'], { env })).code).toBe(0);
    });

    it('when renaming a wiki via --title, then wikis.json updates title while preserving id, slug, and path', async () => {
      // Arrange
      const beforeList = JSON.parse((await runCli(['list', '--json'], { env })).stdout) as Array<{
        id: string;
        slug: string;
        title?: string;
        path: string;
      }>;
      const before = beforeList.find((w) => w.slug === 'local-kb')!;

      // Act
      const res = await runCli(['rename', 'local-kb', '--title', 'Engineering Handbook', '--json'], { env });
      const listHuman = await runCli(['list'], { env });

      // Assert
      expect(res.code, res.stderr).toBe(0);
      const after = JSON.parse(res.stdout) as { id: string; slug: string; title?: string; path: string };
      expect(after.title).toBe('Engineering Handbook');
      expect(after.id).toBe(before.id);
      expect(after.slug).toBe(before.slug);
      expect(after.path).toBe(before.path);
      expect(listHuman.stdout).toContain('local-kb (Engineering Handbook)');
      // Without --sync-config, diffwiki.yaml remains untouched
      expect(await fs.readFile(path.join(localRepo, 'diffwiki.yaml'), 'utf8')).toContain('title: Original Local');
    });

    it('when renaming with --sync-config on a writable local wiki, then diffwiki.yaml updates while preserving comments', async () => {
      // Arrange & Act
      const res = await runCli(['rename', 'local-kb', '--title', 'Synced Handbook', '--sync-config'], { env });
      const yaml = await fs.readFile(path.join(localRepo, 'diffwiki.yaml'), 'utf8');

      // Assert
      expect(res.code, res.stderr).toBe(0);
      expect(res.stdout).toContain('synced diffwiki.yaml');
      expect(yaml).toContain('# keep comment');
      expect(yaml).toContain('title: Synced Handbook');
    });

    it('when renaming a read-only remote wiki without --sync-config, then wikis.json updates cleanly without dirtying the clone', async () => {
      // Arrange & Act
      const res = await runCli(['rename', 'public-docs', 'OSS Docs Mirror', '--json'], { env });

      // Assert
      expect(res.code, res.stderr).toBe(0);
      const updated = JSON.parse(res.stdout) as { slug: string; title?: string; writable: boolean };
      expect(updated.slug).toBe('public-docs');
      expect(updated.title).toBe('OSS Docs Mirror');
      expect(updated.writable).toBe(false);
    });

    it('when renaming with an empty title or unknown slug, then it exits non-zero without mutating wikis.json', async () => {
      // Arrange
      const beforeRaw = await fs.readFile(path.join(homeDir, 'wikis.json'), 'utf8');

      // Act
      const emptyRes = await runCli(['rename', 'local-kb', '--title', '   '], { env });
      const missingRes = await runCli(['rename', 'does-not-exist', '--title', 'Nope'], { env });
      const afterRaw = await fs.readFile(path.join(homeDir, 'wikis.json'), 'utf8');

      // Assert
      expect(emptyRes.code).not.toBe(0);
      expect(missingRes.code).not.toBe(0);
      expect(afterRaw).toBe(beforeRaw);
    });
  });
});
