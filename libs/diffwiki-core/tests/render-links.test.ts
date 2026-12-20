import { afterEach, describe, expect, it } from 'vitest';
import { renderArticle } from '../src/render';

/** Extract the collected internal link node ids for a body under a render context. */
async function links(body: string, ctx: { wiki: string; slug: string; base?: string }): Promise<string[]> {
  const { links } = await renderArticle(body, ctx);
  return links;
}

describe('resolveHref (via renderArticle link collection)', () => {
  afterEach(() => {
    delete process.env.DIFFWIKI_BASE;
  });

  it('resolves same- and cross-wiki absolute route links (bare base)', async () => {
    const out = await links('[a](/notes/guide/setup) and [b](/refs/spec)', { wiki: 'notes', slug: 'intro' });
    expect(out.sort()).toEqual(['notes/guide/setup', 'refs/spec']);
  });

  it('does not mis-slice an absolute id whose slug segment matches the current wiki', async () => {
    const out = await links('[x](/refs/notes/page)', { wiki: 'notes', slug: 'intro' });
    expect(out).toEqual(['refs/notes/page']);
    expect(out).not.toContain('notes/page');
  });

  it('bails on relative `..` underflow past the wiki root instead of clamping to a sibling', async () => {
    const out = await links('[bad](../../x) and [ok](./sibling)', { wiki: 'notes', slug: 'intro' });
    expect(out).toEqual(['notes/sibling']);
    expect(out).not.toContain('notes/x');
  });

  it('strips a non-trivial base prefix so cross-wiki links resolve correctly', async () => {
    const out = await links('[x](/my-repo/other/page)', { wiki: 'notes', slug: 'intro', base: '/my-repo/' });
    expect(out).toEqual(['other/page']);
  });

  it('reads DIFFWIKI_BASE from the env when ctx.base is omitted', async () => {
    process.env.DIFFWIKI_BASE = '/my-repo/';
    const out = await links('[x](/my-repo/other/page)', { wiki: 'notes', slug: 'intro' });
    expect(out).toEqual(['other/page']);
  });
});
