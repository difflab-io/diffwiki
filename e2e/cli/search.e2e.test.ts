import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const binPath = fileURLToPath(new URL('../../apps/diffwiki/dist/bin.js', import.meta.url));
const built = existsSync(binPath);

interface SearchJsonOutcome {
  engine: string;
  fellBackToNative: boolean;
  error?: string;
  hits: Array<{ wiki: string; title: string; path: string; score?: number }>;
}

interface DoctorJsonOutcome {
  diagnostics: Array<{ level: string; message: string }>;
}

interface CliRunResult {
  status: number;
  stdout: string;
  stderr: string;
}

function findBinaryOnPath(name: string): string | undefined {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    if (existsSync(candidate)) {
      try {
        return realpathSync(candidate);
      } catch {
        return candidate;
      }
    }
  }
  return undefined;
}

const hostWhich = findBinaryOnPath('which');

describe.skipIf(!built)('when searching via CLI', () => {
  let tmp: string;
  let home: string;
  let repo: string;
  let baseEnv: NodeJS.ProcessEnv;
  let noToolsEnv: NodeJS.ProcessEnv;

  function runCli(args: string[], env: NodeJS.ProcessEnv): CliRunResult {
    const result = spawnSync(process.execPath, [binPath, ...args], {
      cwd: repo,
      env,
      encoding: 'utf8',
    });
    return {
      status: result.status ?? 1,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
    };
  }

  beforeAll(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-search-e2e-'));
    home = path.join(tmp, 'home');
    repo = path.join(tmp, 'repo');
    const emptyBinDir = path.join(tmp, 'bin-empty');

    await fs.mkdir(path.join(repo, 'wiki', 'intro', '.meta', 'records'), { recursive: true });
    await fs.mkdir(path.join(repo, 'wiki', 'guides', 'providers'), { recursive: true });
    await fs.mkdir(emptyBinDir, { recursive: true });
    if (hostWhich) {
      await fs.symlink(hostWhich, path.join(emptyBinDir, 'which'));
    }

    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });

    baseEnv = { ...process.env, DIFFWIKI_HOME: home };
    noToolsEnv = { ...baseEnv, PATH: emptyBinDir };

    execFileSync(process.execPath, [binPath, 'init', '-n', 'notes', '-p', 'wiki'], {
      cwd: repo,
      env: baseEnv,
      stdio: 'ignore',
    });
    await fs.writeFile(
      path.join(repo, 'wiki', 'intro', 'index.md'),
      '---\ntitle: Search Overview\ntags:\n  - bm25\n---\n\nBuilt-in BM25 search works without plugins.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(repo, 'wiki', 'intro', '.meta', 'records', '20261221-meta.md'),
      '---\ntitle: Colocated Meta\n---\n\nMETASENTINEL888 must stay invisible to search.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(repo, 'wiki', 'guides', 'providers', 'index.md'),
      '---\ntitle: Provider Contract\ntags:\n  - search\n---\n\nUnified providers route fuzzy ripgrep queries cleanly.\n',
      'utf8',
    );
  });

  afterAll(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  describe('given workspace uses default built-in search', () => {
    it('then searches with native BM25 by default and logs the resolved provider', () => {
      // Arrange & Act
      const res = runCli(['--log', 'debug', 'search', 'query', 'BM25 search', '--json'], baseEnv);
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('native');
      expect(outcome.fellBackToNative).toBe(false);
      expect(outcome.error).toBeUndefined();
      expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
      expect(res.stderr).toContain('resolved search engine');
      expect(res.stderr).toContain('"engine":"native"');
    });

    it('then filters results to a folder prefix when --prefix is specified', () => {
      // Arrange & Act
      const res = runCli(['search', 'query', 'providers', '-w', 'notes', '--prefix', 'guides', '--json'], baseEnv);
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('native');
      expect(outcome.fellBackToNative).toBe(false);
      expect(outcome.hits.map((h) => h.title)).toEqual(['Provider Contract']);
    });

    it('then excludes colocated .meta records from both native and ripgrep search', () => {
      // Arrange & Act
      const nativeRes = runCli(['search', 'query', 'METASENTINEL888', '--engine', 'native', '--json'], baseEnv);
      const rgRes = runCli(['search', 'query', 'METASENTINEL888', '--engine', 'ripgrep', '--json'], baseEnv);
      const nativeOutcome = JSON.parse(nativeRes.stdout) as SearchJsonOutcome;
      const rgOutcome = JSON.parse(rgRes.stdout) as SearchJsonOutcome;

      // Assert
      expect(nativeRes.status).toBe(0);
      expect(rgRes.status).toBe(0);
      expect(nativeOutcome.hits).toHaveLength(0);
      expect(rgOutcome.hits).toHaveLength(0);
    });

    it('then skips indexing cleanly for native BM25', () => {
      // Arrange & Act
      const res = runCli(['search', 'index', '--engine', 'native'], baseEnv);

      // Assert
      expect(res.status).toBe(0);
      expect(res.stdout.trim()).toBe('search engine "native" does not require an index');
    });
  });

  describe('given workspace has neither host ripgrep, fzf, nor qmd on PATH', () => {
    it('then searches with native BM25 by default and logs native provider resolution in debug output', () => {
      // Arrange & Act
      const res = runCli(['--log', 'debug', 'search', 'query', 'BM25 search', '--json'], noToolsEnv);
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('native');
      expect(outcome.fellBackToNative).toBe(false);
      expect(outcome.error).toBeUndefined();
      expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
      expect(res.stderr).toContain('resolved search engine');
      expect(res.stderr).toContain('"engine":"native"');
    });

    it('then searches with bundled ripgrep and built-in fzf when --engine ripgrep (or legacy alias) is specified', () => {
      // Arrange & Act
      const res = runCli(
        ['--log', 'debug', 'search', 'query', 'fuzzy ripgrep', '--engine', 'diffwiki-ripgrep', '--json'],
        noToolsEnv,
      );
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('ripgrep');
      expect(outcome.fellBackToNative).toBe(false);
      expect(outcome.error).toBeUndefined();
      expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Provider Contract', score: 1 });
      expect(res.stderr).toContain('resolved bundled ripgrep binary');
    });

    it('then reports an error and falls back to native BM25 when --engine qmd (or legacy alias) is specified', () => {
      // Arrange & Act
      const res = runCli(
        ['--log', 'debug', 'search', 'query', 'BM25', '--engine', 'diffwiki-qmd', '--json'],
        noToolsEnv,
      );
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('qmd');
      expect(outcome.fellBackToNative).toBe(true);
      expect(outcome.error).toContain('qmd');
      expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
      expect(res.stderr).toContain('search engine failed; falling back to native');
    });

    it('then reports an error and falls back to native BM25 when an unknown engine is specified', () => {
      // Arrange & Act
      const res = runCli(
        ['--log', 'debug', 'search', 'query', 'BM25', '--engine', 'nonexistent', '--json'],
        noToolsEnv,
      );
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('native');
      expect(outcome.fellBackToNative).toBe(true);
      expect(outcome.error).toContain('unknown search engine');
      expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
      expect(res.stderr).toContain('unknown search engine requested; falling back to native');
    });

    it('then reports native BM25 and bundled ripgrep + built-in fzf ready in doctor --json without plugin diagnostics', () => {
      // Arrange & Act
      const res = runCli(['doctor', '--json'], noToolsEnv);
      const doctor = JSON.parse(res.stdout) as DoctorJsonOutcome;

      // Assert
      expect(doctor.diagnostics.some((d) => d.message.includes('search engine "native": built-in BM25 ready'))).toBe(
        true,
      );
      expect(
        doctor.diagnostics.some((d) =>
          d.message.includes('search engine "ripgrep": rg ready (bundled @vscode/ripgrep)'),
        ),
      ).toBe(true);
      expect(
        doctor.diagnostics.some((d) =>
          d.message.includes('search engine "ripgrep": built-in fzf fuzzy ranking enabled'),
        ),
      ).toBe(true);
      expect(doctor.diagnostics.some((d) => /plugin/i.test(d.message))).toBe(false);
    });
  });
});
