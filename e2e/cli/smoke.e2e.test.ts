import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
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
});
