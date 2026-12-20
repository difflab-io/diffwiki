import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import { listWikis } from 'diffwiki-core';

// types -----------------------------------------------------------------------

export interface ArticleChange {
  wiki: string;
  slug: string;
  type: 'add' | 'change' | 'unlink';
}

type Listener = (c: ArticleChange) => void;

// api -------------------------------------------------------------------------

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  void ensureWatching();
  return () => {
    listeners.delete(listener);
  };
}

// helpers ---------------------------------------------------------------------

let watcher: FSWatcher | undefined;
let starting: Promise<void> | undefined;
const listeners = new Set<Listener>();
const debounce = new Map<string, ReturnType<typeof setTimeout>>();
let dirs: { slug: string; dir: string }[] = [];

async function ensureWatching(): Promise<void> {
  if (watcher) return;
  if (starting) return starting;
  starting = (async () => {
    let entries;
    try {
      entries = await listWikis();
    } catch {
      return;
    }
    dirs = entries.map((e) => ({ slug: e.slug, dir: path.resolve(e.path) }));
    watcher = chokidar.watch(
      dirs.map((d) => d.dir),
      { ignoreInitial: true, depth: 99 },
    );
    const emit = (type: ArticleChange['type']) => (file: string) => {
      if (!/\.(mdx?)$/.test(file)) return;
      const abs = path.resolve(file);
      const match = dirs.find((d) => abs === d.dir || abs.startsWith(d.dir + path.sep));
      if (!match) return;
      const rel = path.relative(match.dir, abs).replace(/\\/g, '/');
      const slug = rel.replace(/\.(mdx?)$/, '');
      const key = `${match.slug}:${slug}:${type}`;
      clearTimeout(debounce.get(key));
      debounce.set(
        key,
        setTimeout(() => {
          debounce.delete(key);
          const change: ArticleChange = { wiki: match.slug, slug, type };
          for (const l of listeners) l(change);
        }, 120),
      );
    };
    watcher
      .on('add', emit('add'))
      .on('change', emit('change'))
      .on('unlink', emit('unlink'))
      .on('error', () => {
        /* swallow chokidar errors, don't crash */
      });
  })();
  return starting;
}
