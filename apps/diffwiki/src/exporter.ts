import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  InvalidExportSelectionError,
  listWikis,
  NoDefaultWikiError,
  readConfig,
  resolveCwdWiki,
  resolveWikiSelection,
  WikiNotFoundError,
} from 'diffwiki-core';
import { resolveAppLaunch } from './app';

// types -----------------------------------------------------------------------

export interface ExportOptions {
  out: string;
  base: string;
  /** Explicit comma-separated wiki slugs to export. */
  wiki?: string;
  /** Export all remembered wikis. */
  all?: boolean;
  /** Comma-separated include globs (only these wikis). */
  filter?: string;
  /** Comma-separated exclude globs. */
  exclude?: string;
  /** Build only the repo project's diffwiki.yaml (string dir, or true for cwd). */
  project?: string | boolean;
}

// api -------------------------------------------------------------------------

/**
 * Drive static site export by invoking `apps/wiki/bin/export.mjs` (or the matching
 * published `diffwiki-app`). Target resolution order:
 *   1. `--project [dir]` -> single-path `diffwiki.yaml` (or `docs/`)
 *   2. `-w / --wiki <slugs>` -> explicit remembered wiki slug(s)
 *   3. `--all` (or `--filter`/`--exclude`) -> all/filtered remembered wikis
 *   4. Default -> cwd wiki, else `config.defaultWiki`; fails cleanly if neither is set.
 */
export async function runExport(opts: ExportOptions): Promise<void> {
  const out = path.resolve(opts.out);
  const filter = splitCsv(opts.filter);
  const exclude = splitCsv(opts.exclude);
  const explicitWikis = splitCsv(opts.wiki);

  let selectedWikis: string[] | undefined;

  if (!opts.project) {
    const allWikis = await listWikis();
    const allSlugs = allWikis.map((w) => w.slug);

    if (explicitWikis.length > 0) {
      for (const slug of explicitWikis) {
        if (!allSlugs.includes(slug)) throw new WikiNotFoundError(slug);
      }
      selectedWikis = explicitWikis;
    } else if (opts.all || filter.length > 0 || exclude.length > 0) {
      if (filter.length > 0 || exclude.length > 0) {
        const { errors } = resolveWikiSelection(allSlugs, { filter, exclude });
        if (errors.length > 0) throw new InvalidExportSelectionError(errors);
      }
    } else {
      const cwdWiki = await resolveCwdWiki(process.cwd());
      const defaultSlug = cwdWiki?.slug ?? (await readConfig()).defaultWiki;
      if (!defaultSlug) {
        throw new NoDefaultWikiError();
      }
      if (!allSlugs.includes(defaultSlug)) {
        throw new WikiNotFoundError(defaultSlug);
      }
      selectedWikis = [defaultSlug];
    }
  }

  const { cmd, args, source, spec } = resolveAppLaunch({ localBin: 'export.mjs' });
  const appArgs = [...args, 'export', '--out', out, '--base', opts.base];
  if (selectedWikis && selectedWikis.length > 0) {
    appArgs.push('--wiki', selectedWikis.join(','));
  } else if (opts.all) {
    appArgs.push('--all');
  }
  if (opts.filter) appArgs.push('--filter', opts.filter);
  if (opts.exclude) appArgs.push('--exclude', opts.exclude);
  if (opts.project) {
    appArgs.push('--project');
    if (typeof opts.project === 'string') appArgs.push(opts.project);
  }

  if (source === 'override') console.log(`Exporting via ${spec}`);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, appArgs, { stdio: 'inherit', env: process.env });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`export failed (exit ${code})`))));
  });
  console.log(`Static site written to ${out}`);
}

// helpers ---------------------------------------------------------------------

function splitCsv(v?: string): string[] {
  return (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
