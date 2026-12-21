import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  registerWiki,
  resolveEditorCommand,
  resolveEditTarget,
  setConfigValue,
  WikiReadOnlyError,
  type WikiEntry,
} from '../src/index';

let home: string;

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-')));
  process.env.DIFFWIKI_HOME = home;
});

afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  delete process.env.EDITOR;
  delete process.env.VISUAL;
  await fs.rm(home, { recursive: true, force: true });
});

async function seedWiki(slug: string, writable = true): Promise<WikiEntry> {
  const wikiPath = path.join(home, 'wikis', slug, 'repo');
  await fs.mkdir(wikiPath, { recursive: true });
  const entry: WikiEntry = {
    id: `path:${wikiPath}#.`,
    slug,
    source: { kind: 'local' },
    path: wikiPath,
    repoRoot: wikiPath,
    subPath: '.',
    managed: true,
    writable,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await registerWiki(entry);
  return entry;
}

describe('resolveEditTarget', () => {
  it('opens a wiki directory for a bare wiki slug', async () => {
    const w = await seedWiki('notes');
    const t = await resolveEditTarget('notes', '/tmp');
    expect(t).toEqual({ path: w.path, kind: 'wiki' });
  });

  it('opens a single article file for "wiki:slug"', async () => {
    const w = await seedWiki('notes');
    await fs.mkdir(path.join(w.path, 'hello'), { recursive: true });
    await fs.writeFile(path.join(w.path, 'hello', 'index.md'), '---\ntitle: Hello\n---\n# Hello\n');
    const t = await resolveEditTarget('notes:hello', '/tmp');
    expect(t.kind).toBe('article');
    expect(t.path).toBe(path.join(w.path, 'hello', 'index.md'));
  });

  it('rejects editing a read-only wiki with WikiReadOnlyError', async () => {
    await seedWiki('ro', false);
    await expect(resolveEditTarget('ro', '/tmp')).rejects.toBeInstanceOf(WikiReadOnlyError);
  });

  it('throws for an unknown wiki', async () => {
    await expect(resolveEditTarget('ghost', '/tmp')).rejects.toThrow();
  });

  it('falls back to the wikis root when cwd is not a wiki and no defaultWiki is set', async () => {
    const t = await resolveEditTarget(undefined, os.tmpdir());
    expect(t.kind).toBe('root');
    expect(t.path).toBe(path.join(home, 'wikis'));
  });
});

describe('resolveEditorCommand', () => {
  it('prefers the explicit flag over everything', async () => {
    process.env.EDITOR = 'vim';
    await setConfigValue('editor', 'nano');
    expect(await resolveEditorCommand('code -w')).toEqual(['code', '-w']);
  });

  it('uses config `editor` when no flag is given', async () => {
    process.env.EDITOR = 'vim';
    await setConfigValue('editor', 'hx');
    expect(await resolveEditorCommand()).toEqual(['hx']);
  });

  it('falls back to $VISUAL then $EDITOR', async () => {
    process.env.EDITOR = 'vim';
    expect(await resolveEditorCommand()).toEqual(['vim']);
    process.env.VISUAL = 'nvim';
    expect(await resolveEditorCommand()).toEqual(['nvim']);
  });

  it('returns undefined when nothing is configured', async () => {
    expect(await resolveEditorCommand()).toBeUndefined();
  });
});
