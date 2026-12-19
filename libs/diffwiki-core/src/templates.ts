/**
 * Authoring-template seeding and non-destructive refresh.
 *
 * The wiki authoring templates ship bundled with the CLI and live in
 * `~/.diffwiki/templates` (user-overridable). SHA-256 baselines stored in
 * `config.json` (`assetChecksums`) let upgrades refresh unmodified defaults
 * while preserving user customizations.
 *
 * @module
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readConfig, writeConfig } from './config';
import { parseFrontmatter } from './frontmatter';
import { templatesDir } from './paths';
import type { AssetBaseline, AssetRefreshResult } from './types';

// types -----------------------------------------------------------------------

export interface SeedResult {
  /** Files copied into the templates dir this run. */
  seeded: string[];
  /** Files skipped because a (user-owned) copy already existed. */
  skipped: string[];
  /** Absolute templates directory that was seeded. */
  dir: string;
}

export type TemplateCategory = 'article' | 'meta';

/** A template's self-describing metadata, read from its frontmatter. */
export interface TemplateInfo {
  /** The shape id (frontmatter `shape:`, else the filename stem). */
  shape: string;
  /** One-line description of when to use this template (frontmatter `purpose:`). */
  purpose: string;
  /** Token budget `[min, max]` from frontmatter `budget:`, when present. */
  budget?: [number, number];
  /** The template file name. */
  file: string;
  /** Effective user override or bundled file. */
  path: string;
  category: TemplateCategory;
}

export interface RefreshTemplatesOptions {
  dryRun?: boolean;
  force?: boolean;
  cliVersion?: string;
}

// api -------------------------------------------------------------------------

/**
 * Copy bundled template files (`*.md`) from `srcDir` into `~/.diffwiki/templates`,
 * **never overwriting** an existing file — a user's own template always wins.
 * Records SHA-256 baselines in `config.json` (`assetChecksums`) for newly seeded files.
 */
export async function seedTemplates(srcDir: string, opts?: { cliVersion?: string }): Promise<SeedResult> {
  const dir = templatesDir();
  await fs.mkdir(dir, { recursive: true });
  const files = (await fs.readdir(srcDir)).filter((f) => f.endsWith('.md')).sort();
  const seeded: string[] = [];
  const skipped: string[] = [];
  const config = await readConfig();
  const checksums: Record<string, AssetBaseline> = { ...(config.assetChecksums ?? {}) };
  let checksumsChanged = false;

  for (const file of files) {
    const src = path.join(srcDir, file);
    const dest = path.join(dir, file);
    try {
      await fs.access(dest);
      skipped.push(file);
      continue;
    } catch {
      /* not present — seed it */
    }
    const content = await fs.readFile(src);
    await fs.writeFile(dest, content);
    seeded.push(file);
    checksums[templateKey(file)] = {
      sha256: sha256Buffer(content),
      ...(opts?.cliVersion ? { cliVersion: opts.cliVersion } : {}),
      updatedAt: new Date().toISOString(),
    };
    checksumsChanged = true;
  }

  if (checksumsChanged) {
    await writeConfig({ ...config, assetChecksums: checksums });
  }
  return { seeded, skipped, dir };
}

/**
 * Refresh bundled authoring templates in `~/.diffwiki/templates` using SHA-256
 * baselines in `config.json`. Missing templates are seeded, unmodified bundled
 * templates are updated, and user-customized templates are preserved unless
 * `force: true` is passed.
 */
export async function refreshTemplates(
  srcDir: string,
  opts: RefreshTemplatesOptions = {},
): Promise<AssetRefreshResult> {
  const dir = templatesDir();
  const dryRun = Boolean(opts.dryRun);
  const force = Boolean(opts.force);
  const files = await listBundledMarkdown(srcDir);

  if (!dryRun) {
    await fs.mkdir(dir, { recursive: true });
  }

  const config = await readConfig();
  const checksums: Record<string, AssetBaseline> = { ...(config.assetChecksums ?? {}) };
  let checksumsChanged = false;

  const seeded: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
  const keptCustom: string[] = [];

  for (const file of files) {
    const key = templateKey(file);
    const srcBuf = await fs.readFile(path.join(srcDir, file));
    const srcHash = sha256Buffer(srcBuf);
    const dest = path.join(dir, file);
    const destBuf = await readFileOrNull(dest);

    if (destBuf === null) {
      seeded.push(file);
      if (!dryRun) {
        await fs.writeFile(dest, srcBuf);
        checksums[key] = baseline(srcHash, opts.cliVersion);
        checksumsChanged = true;
      }
      continue;
    }

    const destHash = sha256Buffer(destBuf);
    if (destHash === srcHash) {
      unchanged.push(file);
      if (!dryRun && checksums[key]?.sha256 !== srcHash) {
        checksums[key] = baseline(srcHash, opts.cliVersion);
        checksumsChanged = true;
      }
      continue;
    }

    const savedHash = checksums[key]?.sha256;
    if (force || (savedHash && destHash === savedHash)) {
      updated.push(file);
      if (!dryRun) {
        await fs.writeFile(dest, srcBuf);
        checksums[key] = baseline(srcHash, opts.cliVersion);
        checksumsChanged = true;
      }
      continue;
    }

    keptCustom.push(file);
  }

  if (!dryRun && checksumsChanged) {
    await writeConfig({ ...config, assetChecksums: checksums });
  }

  return { seeded, updated, unchanged, keptCustom, dirs: [dir] };
}

/** Read-only check for outdated bundled templates vs user customizations. */
export async function inspectTemplateDrift(srcDir: string): Promise<AssetRefreshResult> {
  return refreshTemplates(srcDir, { dryRun: true });
}

/** The template shape names bundled at `srcDir`, e.g. `['guide', 'recipe', …]`. */
export async function listTemplateShapes(srcDir: string): Promise<string[]> {
  return (await listTemplates(srcDir)).map((info) => info.shape).sort();
}

/**
 * List the templates bundled at `srcDir` with their self-describing metadata
 * (`shape`, `purpose`, `budget`) read from each file's frontmatter.
 */
export async function listTemplates(
  srcDir: string,
  category: TemplateCategory | 'all' = 'article',
): Promise<TemplateInfo[]> {
  const files = new Map<string, string>();
  for (const dir of [srcDir, templatesDir()]) {
    let names: string[];
    try {
      names = await fs.readdir(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw err;
    }
    for (const name of names.filter((name) => name.endsWith('-template.md')).sort())
      files.set(name, path.resolve(dir, name));
  }
  const out: TemplateInfo[] = [];
  for (const [file, filePath] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    let data: Record<string, unknown> = {};
    try {
      ({ data } = parseFrontmatter(await fs.readFile(filePath, 'utf8')));
    } catch {
      /* unreadable — fall back to filename-derived shape */
    }
    const shape = typeof data.shape === 'string' && data.shape ? data.shape : file.replace(/-template\.md$/, '');
    const purpose = typeof data.purpose === 'string' ? data.purpose : '';
    const budget =
      Array.isArray(data.budget) && data.budget.length === 2
        ? ([Number(data.budget[0]), Number(data.budget[1])] as [number, number])
        : undefined;
    const templateCategory = data.category === 'meta' ? 'meta' : 'article';
    if (category === 'all' || category === templateCategory)
      out.push({ shape, purpose, budget, file, path: filePath, category: templateCategory });
  }
  return out;
}

// helpers ---------------------------------------------------------------------

function templateKey(file: string): string {
  return `templates/${file}`;
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function baseline(sha256: string, cliVersion?: string): AssetBaseline {
  return {
    sha256,
    ...(cliVersion ? { cliVersion } : {}),
    updatedAt: new Date().toISOString(),
  };
}

async function listBundledMarkdown(srcDir: string): Promise<string[]> {
  try {
    return (await fs.readdir(srcDir)).filter((f) => f.endsWith('.md')).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

async function readFileOrNull(filePath: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}
