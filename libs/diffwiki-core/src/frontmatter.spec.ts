import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { parseArticle, parseFrontmatter, patchArticle, serializeArticle } from './frontmatter';

describe('parseArticle', () => {
  it('parses well-formed frontmatter normally', () => {
    const raw = '---\ntitle: Hello World\ntags:\n  - alpha\n  - beta\ncreated: "2026-01-01"\n---\n\n# Body\n';
    const result = parseArticle(raw);
    expect(result.title).toBe('Hello World');
    expect(result.tags).toEqual(['alpha', 'beta']);
    expect(result.created).toBe('2026-01-01');
    expect(result.body).toBe('# Body\n');
  });

  it('does not throw on a title with an unquoted colon (malformed YAML)', () => {
    const raw =
      '---\ntitle: TanStack Router: Protecting Routes with Auth Guards\ntags:\n  - react\n---\n\n# body content\n';
    const result = parseArticle(raw);
    expect(result.title).toBe('TanStack Router: Protecting Routes with Auth Guards');
    expect(result.tags).toEqual([]);
    expect(result.body).toBe('# body content\n');
  });

  it('handles a file with no frontmatter fence at all', () => {
    const raw = '# Just a heading\n\nSome paragraph text.\n';
    const result = parseArticle(raw);
    expect(result.title).toBe('');
    expect(result.tags).toEqual([]);
    expect(result.body).toBe('# Just a heading\n\nSome paragraph text.\n');
  });

  it('handles an empty string', () => {
    const result = parseArticle('');
    expect(result.title).toBe('');
    expect(result.tags).toEqual([]);
    expect(result.body).toBe('');
  });

  it('extracts a quoted title from malformed frontmatter', () => {
    const raw = '---\ntitle: "Quoted: Title"\ntags: [broken\n---\n\n# body\n';
    const result = parseArticle(raw);
    expect(result.title).toBe('Quoted: Title');
    expect(result.tags).toEqual([]);
    expect(result.body).toBe('# body\n');
  });

  it('returns empty title when malformed frontmatter has no title line', () => {
    const raw = '---\nauthor: someone\ntags: [broken\n---\n\nBody here.\n';
    const result = parseArticle(raw);
    expect(result.title).toBe('');
    expect(result.tags).toEqual([]);
    expect(result.body).toBe('Body here.\n');
  });

  it('parses audience and status independently', () => {
    const raw = '---\ntitle: Secret Draft\naudience: private\nstatus: draft\n---\n\nBody\n';
    const result = parseArticle(raw);
    expect(result.audience).toBe('private');
    expect(result.status).toBe('draft');
  });

  it('defaults audience to public and status to published when absent', () => {
    const raw = '---\ntitle: Plain\ntags:\n  - x\n---\n\nBody\n';
    const result = parseArticle(raw);
    expect(result.audience).toBe('public');
    expect(result.status).toBe('published');
  });

  it('coerces unknown axis values to their defaults', () => {
    const raw = '---\ntitle: Weird\naudience: everyone\nstatus: archived\n---\n\nBody\n';
    const result = parseArticle(raw);
    expect(result.audience).toBe('public');
    expect(result.status).toBe('published');
  });

  it('recovers audience/status from malformed frontmatter via the fallback', () => {
    // Unquoted colon in the title forces the regex fallback; both axes must survive.
    const raw = '---\ntitle: A: B\naudience: private\nstatus: draft\n---\n\nBody\n';
    const result = parseArticle(raw);
    expect(result.title).toBe('A: B');
    expect(result.audience).toBe('private');
    expect(result.status).toBe('draft');
  });
});

describe('serializeArticle', () => {
  it('writes only title and tags — never created/updated', () => {
    const out = serializeArticle({ title: 'Hello', tags: ['a', 'b'], body: '# Body\n' });
    expect(out).toContain('title: Hello');
    expect(out).not.toMatch(/^created:/m);
    expect(out).not.toMatch(/^updated:/m);
    // Round-trips through the parser.
    const back = parseArticle(out);
    expect(back.title).toBe('Hello');
    expect(back.tags).toEqual(['a', 'b']);
    expect(back.body).toBe('# Body\n');
  });

  it('writes private audience + draft status and round-trips them', () => {
    const out = serializeArticle({ title: 'D', tags: [], audience: 'private', status: 'draft', body: '# B\n' });
    expect(out).toMatch(/^audience: private$/m);
    expect(out).toMatch(/^status: draft$/m);
    const back = parseArticle(out);
    expect(back.audience).toBe('private');
    expect(back.status).toBe('draft');
  });

  it('omits both axes at their defaults (keeps public/published files clean)', () => {
    const out = serializeArticle({ title: 'Pub', tags: [], audience: 'public', status: 'published', body: '# B\n' });
    expect(out).not.toMatch(/^audience:/m);
    expect(out).not.toMatch(/^status:/m);
  });

  it('omits both axes when unset', () => {
    const out = serializeArticle({ title: 'Pub', tags: [], body: '# B\n' });
    expect(out).not.toMatch(/^audience:/m);
    expect(out).not.toMatch(/^status:/m);
  });

  it('round-trips deprecated status and system audience', () => {
    const a = serializeArticle({ title: 'X', tags: ['t'], status: 'deprecated', body: 'hi\n' });
    expect(a).toContain('status: deprecated');
    expect(parseArticle(a).status).toBe('deprecated');
    const b = serializeArticle({ title: 'Y', tags: [], audience: 'system', body: 'hi\n' });
    expect(b).toContain('audience: system');
    expect(parseArticle(b).audience).toBe('system');
  });
});

describe('given patchArticle preserving comments and untouched bytes', () => {
  const raw =
    '---\r\n# Keep this comment\r\ntitle: index # title note\r\ntags: [react]\r\ncustom: { owner: human }\r\nstatus: draft\r\n---\r\n\r\n  Body bytes  \r\n';

  it('when changing only title, then comments, custom fields, CRLF, and body bytes remain intact', () => {
    expect(patchArticle(raw, { title: 'React' })).toBe(raw.replace('title: index', 'title: React'));
  });

  it('when applying combined metadata edits or body replacement, then unknown fields and comments survive', () => {
    const next = patchArticle(raw, { title: 'React: Patterns', tags: ['react', 'guide'], status: 'deprecated' });
    expect(parseArticle(next)).toMatchObject({
      title: 'React: Patterns',
      tags: ['react', 'guide'],
      status: 'deprecated',
    });
    expect(parseFrontmatter(next).data.custom).toEqual({ owner: 'human' });
    expect(next).toContain('# Keep this comment');
    expect(next.endsWith('\r\n\r\n  Body bytes  \r\n')).toBe(true);
    const replaced = patchArticle(raw, { title: 'New' }, 'replacement\n');
    expect(parseFrontmatter(replaced).data.custom).toEqual({ owner: 'human' });
    expect(replaced.endsWith('replacement\n')).toBe(true);
  });

  it('when patching body only or plain files without frontmatter, then frontmatter is not rewritten or fabricated', () => {
    expect(patchArticle(raw, {}, 'new')).toBe(raw.slice(0, raw.indexOf('\r\n\r\n  Body') + 2) + 'new');
    expect(patchArticle('plain text', {}, 'new')).toBe('new');
  });
});

describe('given shipped skills markdown manifests', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const skillsDir = path.join(repoRoot, 'skills');
  const walk = (dir: string, match: (name: string) => boolean): string[] => {
    const out: string[] = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...walk(full, match));
      else if (e.isFile() && match(e.name)) out.push(full);
    }
    return out;
  };
  const extractFrontmatter = (raw: string): string | null => {
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
    return m ? m[1] : null;
  };
  const skillManifests = fs.existsSync(skillsDir) ? walk(skillsDir, (n) => n === 'SKILL.md') : [];
  const allMarkdown = fs.existsSync(skillsDir) ? walk(skillsDir, (n) => n.endsWith('.md')) : [];

  it('when scanning shipped skills, then at least six SKILL.md manifests are present', () => {
    expect(skillManifests.length).toBeGreaterThanOrEqual(6);
  });

  it.each(skillManifests.map((f) => [path.relative(repoRoot, f), f] as const))(
    '%s: frontmatter parses with a string name + description',
    (_label, file) => {
      const fm = extractFrontmatter(fs.readFileSync(file, 'utf8'));
      expect(fm, 'SKILL.md must start with a YAML frontmatter block').not.toBeNull();
      const data = parseYaml(fm as string) as Record<string, unknown> | null;
      expect(data && typeof data === 'object').toBe(true);
      const { name, description } = data as Record<string, unknown>;
      expect(typeof name === 'string' && name.trim().length > 0).toBe(true);
      expect(typeof description === 'string' && description.trim().length > 0).toBe(true);
    },
  );

  it.each(allMarkdown.map((f) => [path.relative(repoRoot, f), f] as const))(
    '%s: any frontmatter block is valid YAML',
    (_label, file) => {
      const fm = extractFrontmatter(fs.readFileSync(file, 'utf8'));
      if (fm === null) return;
      expect(() => parseYaml(fm)).not.toThrow();
    },
  );
});
