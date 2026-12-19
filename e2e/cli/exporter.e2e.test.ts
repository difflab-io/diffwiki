import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './helpers';

const FAKE_EXPORT_BODY = `
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
const outDir = process.argv[process.argv.indexOf('--out') + 1];
await writeFile(path.join(outDir, '_args.json'), JSON.stringify(process.argv.slice(2)));
console.log('fake export done');
`;

describe('diffwiki site export (CLI orchestration)', () => {
  let home: string;
  let outDir: string;
  let fakeExportScript: string;

  async function seedWikis(slugs: string[], defaultWiki?: string): Promise<void> {
    const wikis = [];
    for (const slug of slugs) {
      const dir = path.join(home, 'wikis', slug, 'repo');
      await fs.mkdir(dir, { recursive: true });
      wikis.push({
        id: `path:${dir}#.`,
        slug,
        source: { kind: 'local' },
        path: dir,
        repoRoot: dir,
        subPath: '.',
        managed: true,
        writable: true,
        createdAt: new Date().toISOString(),
      });
    }
    await fs.writeFile(path.join(home, 'wikis.json'), JSON.stringify({ version: 2, wikis }), 'utf8');
    if (defaultWiki) {
      await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ defaultWiki }), 'utf8');
    }
  }

  beforeEach(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-home-')));
    outDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-out-')));
    process.env.DIFFWIKI_HOME = home;
    fakeExportScript = path.join(home, 'fake-export.mjs');
    await fs.writeFile(fakeExportScript, FAKE_EXPORT_BODY, 'utf8');
    process.env.DIFFWIKI_APP_CMD = `node ${fakeExportScript}`;
  });

  afterEach(async () => {
    delete process.env.DIFFWIKI_HOME;
    delete process.env.DIFFWIKI_APP_CMD;
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(outDir, { recursive: true, force: true });
  });

  describe('given multiple remembered wikis and a configured defaultWiki', () => {
    beforeEach(async () => {
      await seedWikis(['personal', 'team'], 'personal');
    });

    it('then exports only the default wiki by default without -w or --all', async () => {
      // Arrange & Act
      const res = await run(['site', 'export', '-o', outDir, '-b', '/my-repo/']);
      const args: string[] = JSON.parse(await fs.readFile(path.join(outDir, '_args.json'), 'utf8'));

      // Assert
      expect(res.ok, res.err).toBe(true);
      expect(args[args.indexOf('--wiki') + 1]).toBe('personal');
      expect(args[args.indexOf('--base') + 1]).toBe('/my-repo/');
      expect(args).not.toContain('--all');
    });

    it('then passes --all when explicitly requested', async () => {
      // Arrange & Act
      const res = await run(['site', 'export', '-o', outDir, '--all']);
      const args: string[] = JSON.parse(await fs.readFile(path.join(outDir, '_args.json'), 'utf8'));

      // Assert
      expect(res.ok, res.err).toBe(true);
      expect(args).toContain('--all');
      expect(args[args.indexOf('--base') + 1]).toBe('/');
    });

    it('then rejects a bad --filter glob before spawning the export script', async () => {
      // Arrange & Act
      const res = await run(['site', 'export', '-o', outDir, '--filter', 'nope-*']);

      // Assert
      expect(res.ok).toBe(false);
      expect(res.err).toMatch(/selection problem/i);
      expect(res.err).toMatch(/nope-\*/);
      await expect(fs.access(path.join(outDir, '_args.json'))).rejects.toThrow();
    });
  });

  describe('given no defaultWiki and no cwd wiki', () => {
    it('then exits non-zero with clear guidance without spawning export', async () => {
      // Arrange
      await seedWikis(['personal']);

      // Act
      const res = await run(['site', 'export', '-o', outDir]);

      // Assert
      expect(res.ok).toBe(false);
      expect(res.err).toMatch(/default wiki/i);
      await expect(fs.access(path.join(outDir, '_args.json'))).rejects.toThrow();
    });
  });

  describe('given a single-path diffwiki.yaml project', () => {
    it('then passes --project to the export script', async () => {
      // Arrange
      const projDir = path.join(home, 'proj');
      await fs.mkdir(path.join(projDir, 'wiki'), { recursive: true });
      await fs.writeFile(path.join(projDir, 'diffwiki.yaml'), 'title: Proj\npath: wiki\n', 'utf8');

      // Act
      const res = await run(['site', 'export', '-o', outDir, '--project', projDir]);
      const args: string[] = JSON.parse(await fs.readFile(path.join(outDir, '_args.json'), 'utf8'));

      // Assert
      expect(res.ok, res.err).toBe(true);
      expect(args).toContain('--project');
      expect(args[args.indexOf('--project') + 1]).toBe(projDir);
    });
  });

  describe('given a failing export script', () => {
    it('then surfaces a non-zero exit as an error', async () => {
      // Arrange
      await seedWikis(['personal'], 'personal');
      const failScript = path.join(home, 'fail.mjs');
      await fs.writeFile(failScript, 'process.exit(1);\n', 'utf8');
      process.env.DIFFWIKI_APP_CMD = `node ${failScript}`;

      // Act & Assert
      await expect(run(['site', 'export', '-o', outDir])).rejects.toThrow(/export failed/);
    });
  });
});
