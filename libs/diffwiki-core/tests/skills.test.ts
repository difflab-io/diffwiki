import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refreshSkills, type AssetRefreshResult } from '../src';

describe('given one installed dw-* skill root with an unmodified and a user-edited file', () => {
  let home: string;
  let skillRoot: string;
  let bundledDir: string;
  let refreshResult: AssetRefreshResult;

  beforeAll(async () => {
    // Arrange
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-skills-home-')));
    skillRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-skills-root-')));
    bundledDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-skills-bundled-')));
    process.env.DIFFWIKI_HOME = home;

    await fs.mkdir(path.join(bundledDir, 'dw-init', 'references'), { recursive: true });
    await fs.writeFile(path.join(bundledDir, 'dw-init', 'SKILL.md'), '# dw-init v1\n', 'utf8');
    await fs.writeFile(path.join(bundledDir, 'dw-init', 'references', 'guide.md'), 'guide v1\n', 'utf8');
    await fs.mkdir(path.join(bundledDir, 'dw-recall'), { recursive: true });
    await fs.writeFile(path.join(bundledDir, 'dw-recall', 'SKILL.md'), '# dw-recall v1\n', 'utf8');

    // Install only dw-init (not dw-recall) and seed baseline checksums via initial refresh
    await fs.mkdir(path.join(skillRoot, 'dw-init', 'references'), { recursive: true });
    await fs.writeFile(path.join(skillRoot, 'dw-init', 'SKILL.md'), '# dw-init v1\n', 'utf8');
    await fs.writeFile(path.join(skillRoot, 'dw-init', 'references', 'guide.md'), 'guide v1\n', 'utf8');
    await refreshSkills(bundledDir, { roots: [skillRoot], cliVersion: '0.22.0' });

    // User customizes references/guide.md; bundled CLI ships v2 for both files
    await fs.writeFile(path.join(skillRoot, 'dw-init', 'references', 'guide.md'), 'my custom guide\n', 'utf8');
    await fs.writeFile(path.join(bundledDir, 'dw-init', 'SKILL.md'), '# dw-init v2\n', 'utf8');
    await fs.writeFile(path.join(bundledDir, 'dw-init', 'references', 'guide.md'), 'guide v2\n', 'utf8');

    // Act
    refreshResult = await refreshSkills(bundledDir, { roots: [skillRoot], cliVersion: '0.23.0' });
  });

  afterAll(async () => {
    delete process.env.DIFFWIKI_HOME;
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(skillRoot, { recursive: true, force: true });
    await fs.rm(bundledDir, { recursive: true, force: true });
  });

  it('then unmodified files inside the installed skill update', async () => {
    // Assert
    expect(refreshResult.updated).toEqual(['dw-init/SKILL.md']);
    expect(await fs.readFile(path.join(skillRoot, 'dw-init', 'SKILL.md'), 'utf8')).toBe('# dw-init v2\n');
  });

  it('then user-edited files stay intact and report as keptCustom', async () => {
    // Assert
    expect(refreshResult.keptCustom).toEqual(['dw-init/references/guide.md']);
    expect(await fs.readFile(path.join(skillRoot, 'dw-init', 'references', 'guide.md'), 'utf8')).toBe(
      'my custom guide\n',
    );
  });

  it('then uninstalled dw-* skills are not created', async () => {
    // Assert
    await expect(fs.access(path.join(skillRoot, 'dw-recall'))).rejects.toThrow();
  });
});
