import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultCommandRunner, registerWiki, type WikiEntry } from 'diffwiki-core';
import { run } from './helpers';

// fixtures --------------------------------------------------------------------

let homeDir: string;
let repoDir: string;
let entry: WikiEntry;
const prevHome = process.env.DIFFWIKI_HOME;

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await defaultCommandRunner('git', args, { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

beforeEach(async () => {
  homeDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-cli-pub-')));
  repoDir = path.join(homeDir, 'wikis', 'kb', 'repo');
  process.env.DIFFWIKI_HOME = homeDir;
  await fs.mkdir(path.join(repoDir, 'recipes', 'setup', '.meta', 'records'), { recursive: true });
  await git(repoDir, ['init', '-b', 'main']);
  await git(repoDir, ['config', 'user.name', 'Alice']);
  await git(repoDir, ['config', 'user.email', 'alice@example.test']);
  await fs.writeFile(path.join(repoDir, 'diffwiki.yaml'), 'title: KB\npath: .\n', 'utf8');
  await fs.writeFile(
    path.join(repoDir, 'recipes', 'setup', 'index.md'),
    '---\ntitle: Setup\ntags: [recipe]\n---\n\n# Setup\n\nPublished v1.\n',
    'utf8',
  );
  await fs.writeFile(
    path.join(repoDir, 'recipes', 'setup', '.meta', 'records', '20261224-v1.md'),
    '---\ntitle: V1 Record\nkind: session-learning\nwiki: kb\ncaptured_at: "2026-12-24T00:00:00.000Z"\n---\n\nV1 quote.\n',
    'utf8',
  );
  await git(repoDir, ['add', '-A']);
  await git(repoDir, ['commit', '-m', 'docs(setup): seed v1 (#1)']);

  entry = {
    id: `path:${repoDir}#.`,
    slug: 'kb',
    title: 'KB',
    source: { kind: 'local', defaultBranch: 'main' },
    path: repoDir,
    repoRoot: repoDir,
    subPath: '.',
    managed: true,
    writable: true,
    createdAt: new Date().toISOString(),
  };
  await registerWiki(entry);
});

afterEach(async () => {
  if (prevHome === undefined) delete process.env.DIFFWIKI_HOME;
  else process.env.DIFFWIKI_HOME = prevHome;
  await fs.rm(homeDir, { recursive: true, force: true });
});

// e2e -------------------------------------------------------------------------

describe('given a contributor publishing a personal draft and inspecting page history via CLI', () => {
  it('when publishing one draft page and viewing an earlier revision, then main updates and historical content with provenance prints cleanly', async () => {
    // Arrange
    const sha1 = await git(repoDir, ['rev-parse', 'main']);
    const draftRes = await run([
      'draft',
      'update',
      'kb:recipes/setup',
      '--personal',
      '-b',
      '# Setup\n\nPublished v2 from personal draft.\n',
      '--commit',
      '--json',
    ]);
    expect(draftRes.ok, draftRes.err).toBe(true);

    // Act: publish single page to local main
    const pubRes = await run([
      'draft',
      'publish',
      'kb:recipes/setup',
      '--personal',
      '-m',
      'docs(setup): publish v2 (#2)',
      '--json',
    ]);
    expect(pubRes.ok, pubRes.err).toBe(true);
    const pubPayload = JSON.parse(pubRes.out);

    // Act: inspect history at v1 SHA
    const histList = await run(['article', 'history', 'kb:recipes/setup', '--json']);
    const histV1 = await run(['article', 'history', 'kb:recipes/setup', '--sha', sha1]);

    // Assert
    expect(pubPayload.status).toBe('published');
    const mainV2 = await git(repoDir, ['show', 'main:recipes/setup/index.md']);
    expect(mainV2).toContain('Published v2 from personal draft.');
    expect(histList.ok, histList.err).toBe(true);
    expect(JSON.parse(histList.out)).toHaveLength(2);
    expect(histV1.ok, histV1.err).toBe(true);
    expect(histV1.out).toContain('Published v1.');
    expect(histV1.out).toContain('V1 Record');
  });
});
