import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defaultCommandRunner } from '@diffwiki/tsutils/server/processx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readContext,
  readContextWikis,
  readProjectConfig,
  readProtectedProjectConfig,
  readSiteConfig,
  setContextWikis,
} from './repo-config';

// fixtures --------------------------------------------------------------------

let dir: string;

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dw-repo-cfg-')));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

// integration -----------------------------------------------------------------

describe('given a repository directory with or without diffwiki.yaml', () => {
  const writeConfigFile = (yaml: string) => fs.writeFile(path.join(dir, 'diffwiki.yaml'), yaml, 'utf8');

  it('when diffwiki.yaml is absent, then readProjectConfig returns undefined and context wikis default to empty', async () => {
    // Act
    const cfg = await readProjectConfig(dir);
    const wikis = await readContextWikis(dir);

    // Assert
    expect(cfg).toBeUndefined();
    expect(wikis).toEqual([]);
  });

  it('when diffwiki.yaml defines title, path, site, and context, then all fields parse cleanly', async () => {
    // Arrange
    await writeConfigFile(
      [
        'title: Acme Wiki',
        'path: wiki',
        'site:',
        '  repo: https://example.com/repo',
        '  copyright:',
        '    text: © 2026 Acme, Inc.',
        '    url: https://acme.example',
        '  home:',
        '    tagline: hello',
        '    cards:',
        '      - icon: rocket',
        '        title: Getting Started',
        '        subtitle: Start here',
        '        link: /acme/getting-started',
        '      - title: No Icon',
        '        link: /acme/x',
        'context:',
        '  wikis:',
        '    - acme',
        '  paths:',
        '    - api-docs',
      ].join('\n'),
    );

    // Act
    const cfg = await readProjectConfig(dir);

    // Assert
    expect(cfg?.title).toBe('Acme Wiki');
    expect(cfg?.path).toBe('wiki');
    expect(cfg?.site?.repo).toBe('https://example.com/repo');
    expect(cfg?.site?.copyright).toEqual({ text: '© 2026 Acme, Inc.', url: 'https://acme.example' });
    expect(cfg?.site?.home?.tagline).toBe('hello');
    expect(cfg?.site?.home?.cards).toEqual([
      { icon: 'rocket', title: 'Getting Started', subtitle: 'Start here', link: '/acme/getting-started' },
      { title: 'No Icon', link: '/acme/x' },
    ]);
    expect(cfg?.context).toEqual({ wikis: ['acme'], paths: ['api-docs'] });
  });

  it('when site.copyright is a bare string or site block is omitted, then site config normalizes both cleanly', async () => {
    // Arrange
    await writeConfigFile(['path: docs', 'site:', '  copyright: © 2026 Acme, Inc.'].join('\n'));

    // Act
    const withCopyright = (await readProjectConfig(dir))?.site?.copyright;
    await writeConfigFile('path: docs\n');
    const emptySite = await readSiteConfig(dir);

    // Assert
    expect(withCopyright).toEqual({ text: '© 2026 Acme, Inc.' });
    expect(emptySite).toEqual({});
  });

  it('when updating context.wikis via setContextWikis, then existing keys and YAML comments are preserved', async () => {
    // Arrange
    await writeConfigFile('# header comment\ntitle: Docs\npath: wiki # inline\n');

    // Act
    await setContextWikis(dir, ['docs', 'knowledge-base'], ['api']);
    const out = await fs.readFile(path.join(dir, 'diffwiki.yaml'), 'utf8');
    const ctx = await readContext(dir);

    // Assert
    expect(out).toContain('# header comment');
    expect(out).toContain('# inline');
    expect(out).toContain('path: wiki');
    expect(ctx).toEqual({ wikis: ['docs', 'knowledge-base'], paths: ['api'] });
  });

  it('when replacing or clearing context.wikis, then diffwiki.yaml creates and updates context cleanly', async () => {
    // Act
    await setContextWikis(dir, ['personal', 'team']);
    const initial = await readContextWikis(dir);
    await setContextWikis(dir, ['x']);
    const replaced = await readContextWikis(dir);
    await setContextWikis(dir, []);
    const cleared = await readContextWikis(dir);

    // Assert
    expect(initial).toEqual(['personal', 'team']);
    expect(replaced).toEqual(['x']);
    expect(cleared).toEqual([]);
  });

  it('when an unmerged branch edits diffwiki.yaml, then readProtectedProjectConfig still reads from origin/main', async () => {
    // Arrange
    const bareDir = path.join(dir, 'remote.git');
    const seedDir = path.join(dir, 'seed');
    const cloneDir = path.join(dir, 'clone');
    await fs.mkdir(bareDir, { recursive: true });
    await fs.mkdir(seedDir, { recursive: true });
    await git(bareDir, ['init', '--bare', '-b', 'main']);
    await git(seedDir, ['init', '-b', 'main']);
    await git(seedDir, ['config', 'user.name', 'Test']);
    await git(seedDir, ['config', 'user.email', 'test@example.test']);
    await fs.writeFile(
      path.join(seedDir, 'diffwiki.yaml'),
      [
        'title: team-wiki',
        'path: .',
        'contributions:',
        '  mode: contributors-only',
        '  contributors:',
        '    - "@alice"',
        '    - "@difflab-io/core"',
        'learning:',
        '  branchPrefix: learning/',
        '  topics:',
        '    recipes:',
        '      - "recipes/**"',
      ].join('\n') + '\n',
      'utf8',
    );
    await git(seedDir, ['add', '-A']);
    await git(seedDir, ['commit', '-m', 'seed main policy']);
    await git(seedDir, ['remote', 'add', 'origin', bareDir]);
    await git(seedDir, ['push', '-u', 'origin', 'main']);
    await git(dir, ['clone', bareDir, cloneDir]);
    await git(cloneDir, ['config', 'user.name', 'Test']);
    await git(cloneDir, ['config', 'user.email', 'test@example.test']);
    await git(cloneDir, ['checkout', '-b', 'user/mallory']);
    await fs.writeFile(
      path.join(cloneDir, 'diffwiki.yaml'),
      'title: team-wiki\npath: .\ncontributions:\n  mode: fork-pr\n  contributors:\n    - "@mallory"\n',
      'utf8',
    );
    await git(cloneDir, ['add', 'diffwiki.yaml']);
    await git(cloneDir, ['commit', '-m', 'attempt to loosen policy on unmerged branch']);

    // Act
    const cfg = await readProtectedProjectConfig(cloneDir);

    // Assert
    expect(cfg?.contributions?.mode).toBe('contributors-only');
    expect(cfg?.contributions?.contributors).toEqual(['@alice', '@difflab-io/core']);
    expect(cfg?.learning?.branchPrefix).toBe('learning/');
    expect(cfg?.learning?.topics).toEqual({ recipes: ['recipes/**'] });
  });
});

// helpers ---------------------------------------------------------------------

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await defaultCommandRunner('git', args, { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}
