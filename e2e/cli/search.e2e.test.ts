import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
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

describe.skipIf(!built)('given a workspace using built-in search providers', () => {
  let tmp: string;
  let home: string;
  let repo: string;
  let emptyBinDir: string;
  let baseEnv: NodeJS.ProcessEnv;

  beforeAll(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-search-e2e-'));
    home = path.join(tmp, 'home');
    repo = path.join(tmp, 'repo');
    emptyBinDir = path.join(tmp, 'empty-bin');
    await fs.mkdir(path.join(repo, 'wiki', 'guides'), { recursive: true });
    await fs.mkdir(emptyBinDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    baseEnv = { ...process.env, DIFFWIKI_HOME: home };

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
      '---\ntitle: Provider Contract\ntags:\n  - search\n---\n\nUnified providers route queries cleanly.\n',
      'utf8',
    );
  });

  afterAll(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('when querying with default native search (--json), then returns ranked BM25 hits without fallback', () => {
    // Arrange & Act
    const raw = execFileSync(process.execPath, [binPath, 'search', 'query', 'BM25 search', '--json'], {
      cwd: repo,
      env: baseEnv,
      encoding: 'utf8',
    });
    const outcome = JSON.parse(raw) as SearchJsonOutcome;

    // Assert
    expect(outcome.engine).toBe('native');
    expect(outcome.fellBackToNative).toBe(false);
    expect(outcome.error).toBeUndefined();
    expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
  });

  it('when querying with a folder prefix (--prefix guides --json), then returns only matching nested articles', () => {
    // Arrange & Act
    const raw = execFileSync(
      process.execPath,
      [binPath, 'search', 'query', 'providers', '-w', 'notes', '--prefix', 'guides', '--json'],
      { cwd: repo, env: baseEnv, encoding: 'utf8' },
    );
    const outcome = JSON.parse(raw) as SearchJsonOutcome;

    // Assert
    expect(outcome.engine).toBe('native');
    expect(outcome.fellBackToNative).toBe(false);
    expect(outcome.hits.map((h) => h.title)).toEqual(['Provider Contract']);
  });

  it('when querying with an unknown engine (--json), then falls back to native BM25 and reports the error', () => {
    // Arrange & Act
    const raw = execFileSync(
      process.execPath,
      [binPath, 'search', 'query', 'BM25', '--engine', 'nonexistent', '--json'],
      { cwd: repo, env: baseEnv, encoding: 'utf8' },
    );
    const outcome = JSON.parse(raw) as SearchJsonOutcome;

    // Assert
    expect(outcome.engine).toBe('native');
    expect(outcome.fellBackToNative).toBe(true);
    expect(outcome.error).toContain('unknown search engine');
    expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
  });

  it('when querying with a legacy alias whose external binary is missing on PATH (--json), then normalizes the engine and falls back to native BM25', () => {
    // Arrange
    const noToolsEnv = { ...baseEnv, PATH: emptyBinDir };

    // Act
    const raw = execFileSync(
      process.execPath,
      [binPath, 'search', 'query', 'BM25', '--engine', 'diffwiki-ripgrep', '--json'],
      { cwd: repo, env: noToolsEnv, encoding: 'utf8' },
    );
    const outcome = JSON.parse(raw) as SearchJsonOutcome;

    // Assert
    expect(outcome.engine).toBe('ripgrep');
    expect(outcome.fellBackToNative).toBe(true);
    expect(outcome.error).toContain('ripgrep');
    expect(outcome.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Overview' });
  });

  it('when running search index with native engine, then skips cleanly without error', () => {
    // Arrange & Act
    const out = execFileSync(process.execPath, [binPath, 'search', 'index', '--engine', 'native'], {
      cwd: repo,
      env: baseEnv,
      encoding: 'utf8',
    });

    // Assert
    expect(out.trim()).toBe('search engine "native" does not require an index');
  });

  it('when running doctor --json, then reports native BM25 ready without plugin diagnostics', () => {
    // Arrange & Act
    const raw = execFileSync(process.execPath, [binPath, 'doctor', '--json'], {
      cwd: repo,
      env: baseEnv,
      encoding: 'utf8',
    });
    const doctor = JSON.parse(raw) as DoctorJsonOutcome;

    // Assert
    expect(doctor.diagnostics.some((d) => d.message.includes('search engine "native": built-in BM25 ready'))).toBe(
      true,
    );
    expect(doctor.diagnostics.some((d) => /plugin/i.test(d.message))).toBe(false);
  });
});
