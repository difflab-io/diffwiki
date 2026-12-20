import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const binPath = fileURLToPath(new URL('../../apps/diffwiki/dist/bin.js', import.meta.url));
const built = existsSync(binPath);

describe.skipIf(!built)('packaged binary smoke test', () => {
  it('prints its version', () => {
    // Arrange & Act
    const out = execFileSync('node', [binPath, '--version'], { encoding: 'utf8' });

    // Assert
    expect(out.trim().length).toBeGreaterThan(0);
  });

  it('prints help listing subcommands without the removed plugin group', () => {
    // Arrange & Act
    const out = execFileSync('node', [binPath, '--help'], { encoding: 'utf8' });

    // Assert
    expect(out).toContain('list');
    expect(out).toContain('add');
    expect(out).toContain('migrate');
    expect(out).toContain('article');
    expect(out).toContain('search');
    expect(out).toContain('config');
    expect(out).not.toMatch(/\n\s+plugin\s+/);
  });

  it('given built-in search engines, when querying search and running doctor --json, then native BM25 and engine diagnostics succeed without plugins', async () => {
    // Arrange
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-smoke-'));
    const home = path.join(tmp, 'home');
    const repo = path.join(tmp, 'repo');
    await fs.mkdir(repo, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    const env = { ...process.env, DIFFWIKI_HOME: home };

    try {
      execFileSync('node', [binPath, 'init', '-n', 'notes', '-p', 'wiki'], { cwd: repo, env, stdio: 'ignore' });
      await fs.writeFile(
        path.join(repo, 'wiki', 'intro.md'),
        '---\ntitle: Search Smoke\ntags:\n  - smoke\n---\n\nBuilt-in BM25 search works without plugins.\n',
        'utf8',
      );

      // Act
      const searchOut = execFileSync('node', [binPath, 'search', 'query', 'BM25 search', '--json'], {
        cwd: repo,
        env,
        encoding: 'utf8',
      });
      const doctorOut = execFileSync('node', [binPath, 'doctor', '--json'], {
        cwd: repo,
        env,
        encoding: 'utf8',
      });

      // Assert
      const searchJson = JSON.parse(searchOut) as {
        engine: string;
        fellBackToNative: boolean;
        hits: Array<{ wiki: string; title: string }>;
      };
      expect(searchJson.engine).toBe('native');
      expect(searchJson.fellBackToNative).toBe(false);
      expect(searchJson.hits[0]).toMatchObject({ wiki: 'notes', title: 'Search Smoke' });

      const doctorJson = JSON.parse(doctorOut) as { diagnostics: Array<{ level: string; message: string }> };
      expect(
        doctorJson.diagnostics.some((d) => d.message.includes('search engine "native": built-in BM25 ready')),
      ).toBe(true);
      expect(doctorJson.diagnostics.some((d) => /plugin/i.test(d.message))).toBe(false);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
