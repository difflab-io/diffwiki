import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerWiki, type Audience, type WikiEntry } from 'diffwiki-core';
import { run } from './helpers';

let home: string;
let originalCwd: string;

async function seedWiki(slug: string, audience?: Audience): Promise<WikiEntry> {
  const dir = path.join(home, 'wikis', slug, 'repo');
  await fs.mkdir(dir, { recursive: true });
  const entry: WikiEntry = {
    id: `path:${dir}#.`,
    slug,
    source: { kind: 'local' },
    path: dir,
    repoRoot: dir,
    subPath: '.',
    managed: true,
    writable: true,
    ...(audience ? { audience } : {}),
    createdAt: new Date().toISOString(),
  };
  await registerWiki(entry);
  return entry;
}

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-')));
  process.env.DIFFWIKI_HOME = home;
  originalCwd = process.cwd();
});
afterEach(async () => {
  process.chdir(originalCwd);
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

describe('article lifecycle, audience, paths, and title updates', () => {
  it('updates a title in place and retains custom metadata through combined updates', async () => {
    await seedWiki('kb');
    const created = await run(['article', 'create', 'kb:index.md', '--status', 'draft', '-b', 'original body']);
    const file = created.out.trim();
    const raw = (await fs.readFile(file, 'utf8')).replace(
      'title: index.md',
      'title: index\n# Preserve metadata\ncustom: human',
    );
    await fs.writeFile(file, raw);
    const title = await run(['article', 'update', 'kb:index.md', '--title', 'Knowledge Base']);
    expect(title.ok).toBe(true);
    expect(title.out).toContain(file);
    expect(await fs.readFile(file, 'utf8')).toBe(raw.replace('title: index', 'title: Knowledge Base'));
    const combined = await run([
      'article',
      'update',
      'kb:index.md',
      '--title',
      'Updated: KB',
      '-b',
      'new body',
      '--status',
      'deprecated',
    ]);
    expect(combined.ok).toBe(true);
    const next = await fs.readFile(file, 'utf8');
    expect(next).toContain('custom: human');
    expect(next).toContain('# Preserve metadata');
    expect(next).toContain('status: deprecated');
    expect(next).toContain('new body');
    expect((await run(['article', 'update', 'kb:index.md', '--title', '   '])).ok).toBe(false);
  });

  it('writes status: deprecated', async () => {
    await seedWiki('kb');
    const res = await run(['article', 'create', 'kb:Old Thing', '--status', 'deprecated', '-b', 'body']);
    expect(await fs.readFile(res.out.trim(), 'utf8')).toContain('status: deprecated');
  });

  it('creates nested article subpaths', async () => {
    await seedWiki('transcripts', 'system');
    const res = await run(['article', 'create', 'transcripts:demo/Session One', '-b', 'x', '--audience', 'system']);
    const file = res.out.trim();
    expect(file.replace(/\\/g, '/')).toContain('/transcripts/repo/demo/session-one/index.md');
    expect(await fs.readFile(file, 'utf8')).toContain('audience: system');
  });

  it('updates a nested article by its original (unslugged) target', async () => {
    await seedWiki('transcripts', 'system');
    const created = await run([
      'article',
      'create',
      'transcripts:Demo/Session One',
      '-b',
      'first',
      '--audience',
      'system',
    ]);
    expect(created.ok).toBe(true);
    const upd = await run([
      'article',
      'update',
      'transcripts:Demo/Session One',
      '-b',
      'second',
      '--audience',
      'system',
    ]);
    expect(upd.ok).toBe(true);
    expect(await fs.readFile(created.out.trim(), 'utf8')).toContain('second');
  });

  it('creates and removes nested wiki articles with clean leaf titles', async () => {
    await seedWiki('personal');
    const created = await run([
      'article',
      'create',
      'personal/tanstack:Query Keys',
      '-b',
      '# Query Keys',
      '-t',
      'react',
    ]);
    const file = created.out.trim();
    const raw = await fs.readFile(file, 'utf8');
    const removed = await run(['article', 'remove', 'personal/tanstack:query-keys']);

    expect(created.ok).toBe(true);
    expect(file.replace(/\\/g, '/')).toContain('/tanstack/query-keys/index.md');
    expect(raw).toContain('title: Query Keys');
    expect(removed.ok).toBe(true);
    await expect(fs.access(file)).rejects.toBeTruthy();
  });

  it('hides a hidden wiki from search by default, reveals via -w and showSystem', async () => {
    await seedWiki('kb');
    await seedWiki('transcripts', 'system');
    await run(['article', 'create', 'kb:Note', '-b', 'needle in kb']);
    await run(['article', 'create', 'transcripts:demo/S1', '-b', 'needle in transcript', '--audience', 'system']);

    const def = await run(['search', 'query', 'needle']);
    expect(def.out).toContain('\tkb\t');
    expect(def.out).not.toContain('\ttranscripts\t');

    const explicit = await run(['search', 'query', 'needle', '-w', 'transcripts']);
    expect(explicit.out).toContain('\ttranscripts\t');

    await run(['config', 'set', 'showSystem', 'true']);
    const shown = await run(['search', 'query', 'needle']);
    expect(shown.out).toContain('\ttranscripts\t');
  });
});

describe('search query -w comma set and --prefix filter', () => {
  it('limits to the named wiki set and optional folder prefix', async () => {
    await seedWiki('a');
    await seedWiki('b');
    await seedWiki('c');
    await run(['article', 'create', 'a/svelte:Alpha', '-b', 'needle alpha']);
    await run(['article', 'create', 'a/ts:Alpha TS', '-b', 'needle alpha ts']);
    await run(['article', 'create', 'b:Beta', '-b', 'needle beta']);
    await run(['article', 'create', 'c:Gamma', '-b', 'needle gamma']);

    const set = await run(['search', 'query', 'needle', '-w', 'a,b']);
    expect(set.out).toContain('\ta\t');
    expect(set.out).toContain('\tb\t');
    expect(set.out).not.toContain('\tc\t');

    const prefixed = await run(['search', 'query', 'needle', '-w', 'a', '--prefix', 'svelte']);
    expect(prefixed.out).toContain('Alpha');
    expect(prefixed.out).not.toContain('Alpha TS');
  });
});
