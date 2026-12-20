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

const hostRg = findBinaryOnPath('rg');
const hostFzf = findBinaryOnPath('fzf');
const hostWhich = findBinaryOnPath('which');

describe.skipIf(!built)('when searching via CLI', () => {
  let tmp: string;
  let home: string;
  let repo: string;
  let allDepsEnv: NodeJS.ProcessEnv;
  let rgOnlyEnv: NodeJS.ProcessEnv;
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
    const allDepsBinDir = path.join(tmp, 'bin-all');
    const rgOnlyBinDir = path.join(tmp, 'bin-rg-only');
    const emptyBinDir = path.join(tmp, 'bin-empty');

    await fs.mkdir(path.join(repo, 'wiki', 'guides'), { recursive: true });
    await fs.mkdir(allDepsBinDir, { recursive: true });
    await fs.mkdir(rgOnlyBinDir, { recursive: true });
    await fs.mkdir(emptyBinDir, { recursive: true });

    if (hostWhich) {
      await fs.symlink(hostWhich, path.join(allDepsBinDir, 'which'));
      await fs.symlink(hostWhich, path.join(rgOnlyBinDir, 'which'));
      await fs.symlink(hostWhich, path.join(emptyBinDir, 'which'));
    }
    if (hostRg) {
      await fs.symlink(hostRg, path.join(allDepsBinDir, 'rg'));
      await fs.symlink(hostRg, path.join(rgOnlyBinDir, 'rg'));
    }
    if (hostFzf) {
      await fs.symlink(hostFzf, path.join(allDepsBinDir, 'fzf'));
    }

    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });

    const baseEnv: NodeJS.ProcessEnv = { ...process.env, DIFFWIKI_HOME: home };
    allDepsEnv = { ...baseEnv, PATH: allDepsBinDir };
    rgOnlyEnv = { ...baseEnv, PATH: rgOnlyBinDir };
    noToolsEnv = { ...baseEnv, PATH: emptyBinDir };

    execFileSync(process.execPath, [binPath, 'init', '-n', 'notes', '-p', 'wiki'], {
      cwd: repo,
      env: baseEnv,
      stdio: 'ignore',
    });
    await fs.writeFile(
      path.join(repo, 'wiki', 'intro.md'),
      '---\ntitle: Search Overview\ntags:\n  - bm25\n---\n\nBuilt-in BM25 search works without plugins.\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(repo, 'wiki', 'guides', 'providers.md'),
      '---\ntitle: Provider Contract\ntags:\n  - search\n---\n\nUnified providers route fuzzy ripgrep queries cleanly.\n',
      'utf8',
    );
  });

  afterAll(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  describe('given workspace has all search dependencies (rg and fzf)', () => {
    it('then searches with native BM25 by default and logs the resolved provider', () => {
      // Arrange & Act
      const res = runCli(['--log', 'debug', 'search', 'query', 'BM25 search', '--json'], allDepsEnv);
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
      const res = runCli(['search', 'query', 'providers', '-w', 'notes', '--prefix', 'guides', '--json'], allDepsEnv);
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('native');
      expect(outcome.fellBackToNative).toBe(false);
      expect(outcome.hits.map((h) => h.title)).toEqual(['Provider Contract']);
    });

    it.skipIf(!hostRg || !hostFzf)(
      'then searches with ripgrep and fzf fuzzy ranking when --engine ripgrep is specified',
      () => {
        // Arrange & Act
        const res = runCli(
          ['--log', 'debug', 'search', 'query', 'fuzzy ripgrep', '--engine', 'ripgrep', '--json'],
          allDepsEnv,
        );
        const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

        // Assert
        expect(res.status).toBe(0);
        expect(outcome.engine).toBe('ripgrep');
        expect(outcome.fellBackToNative).toBe(false);
        expect(outcome.error).toBeUndefined();
        expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Provider Contract', score: 1 });
        expect(res.stderr).toContain('"engine":"ripgrep"');
      },
    );

    it('then skips indexing cleanly for native BM25', () => {
      // Arrange & Act
      const res = runCli(['search', 'index', '--engine', 'native'], allDepsEnv);

      // Assert
      expect(res.status).toBe(0);
      expect(res.stdout.trim()).toBe('search engine "native" does not require an index');
    });

    it.skipIf(!hostRg || !hostFzf)(
      'then reports native, ripgrep, and fzf ready in doctor --json without plugin diagnostics',
      () => {
        // Arrange & Act
        const res = runCli(['doctor', '--json'], allDepsEnv);
        const doctor = JSON.parse(res.stdout) as DoctorJsonOutcome;

        // Assert
        expect(doctor.diagnostics.some((d) => d.message.includes('search engine "native": built-in BM25 ready'))).toBe(
          true,
        );
        expect(doctor.diagnostics.some((d) => d.message.includes('search engine "ripgrep": rg ready'))).toBe(true);
        expect(doctor.diagnostics.some((d) => d.message.includes('search engine "ripgrep": fzf ready'))).toBe(true);
        expect(doctor.diagnostics.some((d) => /plugin/i.test(d.message))).toBe(false);
      },
    );
  });

  describe('given workspace has ripgrep but no fzf', () => {
    it('then searches with native BM25 by default', () => {
      // Arrange & Act
      const res = runCli(['--log', 'debug', 'search', 'query', 'BM25 search', '--json'], rgOnlyEnv);
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('native');
      expect(outcome.fellBackToNative).toBe(false);
      expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
      expect(res.stderr).toContain('"engine":"native"');
    });

    it('then searches with native BM25 when --engine native is specified', () => {
      // Arrange & Act
      const res = runCli(['search', 'query', 'BM25 search', '--engine', 'native', '--json'], rgOnlyEnv);
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('native');
      expect(outcome.fellBackToNative).toBe(false);
      expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
    });

    it.skipIf(!hostRg)(
      'then searches with ripgrep in plain order when --engine ripgrep is specified and warns fzf is missing in doctor',
      () => {
        // Arrange & Act
        const searchRes = runCli(['search', 'query', 'fuzzy ripgrep', '--engine', 'ripgrep', '--json'], rgOnlyEnv);
        const outcome = JSON.parse(searchRes.stdout) as SearchJsonOutcome;
        const doctorRes = runCli(['doctor', '--json'], rgOnlyEnv);
        const doctor = JSON.parse(doctorRes.stdout) as DoctorJsonOutcome;

        // Assert
        expect(searchRes.status).toBe(0);
        expect(outcome.engine).toBe('ripgrep');
        expect(outcome.fellBackToNative).toBe(false);
        expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Provider Contract' });
        expect(outcome.hits[0].score).toBeUndefined();
        expect(doctor.diagnostics.some((d) => d.message.includes('search engine "ripgrep": rg ready'))).toBe(true);
        expect(doctor.diagnostics.some((d) => d.message.includes('fzf not found'))).toBe(true);
      },
    );
  });

  describe('given workspace has neither ripgrep nor fzf', () => {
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

    it('then reports an error and falls back to native BM25 when --engine ripgrep (or legacy alias) is specified', () => {
      // Arrange & Act
      const res = runCli(
        ['--log', 'debug', 'search', 'query', 'BM25', '--engine', 'diffwiki-ripgrep', '--json'],
        noToolsEnv,
      );
      const outcome = JSON.parse(res.stdout) as SearchJsonOutcome;

      // Assert
      expect(res.status).toBe(0);
      expect(outcome.engine).toBe('ripgrep');
      expect(outcome.fellBackToNative).toBe(true);
      expect(outcome.error).toContain('ripgrep');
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

    it('then reports native ready and ripgrep missing in doctor --json without plugin diagnostics', () => {
      // Arrange & Act
      const res = runCli(['doctor', '--json'], noToolsEnv);
      const doctor = JSON.parse(res.stdout) as DoctorJsonOutcome;

      // Assert
      expect(doctor.diagnostics.some((d) => d.message.includes('search engine "native": built-in BM25 ready'))).toBe(
        true,
      );
      expect(doctor.diagnostics.some((d) => d.message.includes('rg not found on PATH'))).toBe(true);
      expect(doctor.diagnostics.some((d) => /plugin/i.test(d.message))).toBe(false);
    });
  });
});
