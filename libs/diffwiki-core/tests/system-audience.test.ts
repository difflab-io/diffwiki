import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerWiki } from '../src/registry';
import { buildWikis } from '../src/site';
import type { Audience, WikiEntry } from '../src/types';

let home: string;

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
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-'));
  process.env.DIFFWIKI_HOME = home;
});
afterEach(async () => {
  delete process.env.DIFFWIKI_HOME;
  await fs.rm(home, { recursive: true, force: true });
});

describe('buildWikis + system audience', () => {
  it('hides system wikis by default, shows them with showSystem', async () => {
    await seedWiki('kb');
    await seedWiki('transcripts', 'system');
    const hidden = await buildWikis();
    expect(hidden.map((w) => w.slug)).toContain('kb');
    expect(hidden.map((w) => w.slug)).not.toContain('transcripts');
    const shown = await buildWikis({ showSystem: true });
    expect(shown.map((w) => w.slug)).toContain('transcripts');
  });
});
