/**
 * Frontmatter-stripped mirror indexing for qmd.
 *
 * @module
 */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { parseArticle, stripFrontmatter } from 'diffwiki-core';
import type { StatMtimeFn } from './types';

// types -----------------------------------------------------------------------

export interface ArticleMeta {
  title?: string;
  tags: string[];
}

// api -------------------------------------------------------------------------

export function parseArticleMeta(content: string): ArticleMeta {
  const { title, tags } = parseArticle(content);
  return { title: title || undefined, tags };
}

export function blankFrontmatter(content: string): string {
  const body = stripFrontmatter(content);
  if (body === content) return content;
  const removedNewlines = countNewlines(content) - countNewlines(body);
  return '\n'.repeat(removedNewlines) + body;
}

export function contextText(meta: ArticleMeta): string | undefined {
  const parts: string[] = [];
  if (meta.title) parts.push(`Title: ${meta.title}`);
  if (meta.tags.length > 0) parts.push(`Tags: ${meta.tags.join(', ')}`);
  return parts.length > 0 ? parts.join('. ') : undefined;
}

export function mirrorRoot(home: string): string {
  return join(home, 'stripped');
}

export function mirrorDir(home: string, name: string): string {
  return join(mirrorRoot(home), name);
}

export function registeredMarker(home: string, name: string): string {
  return join(mirrorRoot(home), `.registered-${name}`);
}

export function qmdUri(name: string, relPath: string): string {
  return `qmd://${name}/${relPath.split(sep).join('/')}`;
}

export async function syncStrippedFile(srcFile: string, mirrorFile: string): Promise<ArticleMeta> {
  const content = await readFile(srcFile, 'utf8');
  await mkdir(dirname(mirrorFile), { recursive: true });
  await writeFile(mirrorFile, blankFrontmatter(content), 'utf8');
  return parseArticleMeta(content);
}

export async function syncStrippedContent(srcRoot: string, mirror: string, statMtime: StatMtimeFn): Promise<void> {
  const files = await walkMarkdown(srcRoot);
  const expectedRel = new Set<string>();
  for (const srcFile of files) {
    const rel = relative(srcRoot, srcFile);
    expectedRel.add(rel);
    const mirrorFile = join(mirror, rel);
    const srcMt = await statMtime(srcFile);
    const mirMt = await statMtime(mirrorFile);
    if (mirMt === 0 || mirMt < srcMt) {
      await syncStrippedFile(srcFile, mirrorFile);
    }
  }
  const existingMirrorFiles = await walkAllMarkdown(mirror);
  for (const mirrorFile of existingMirrorFiles) {
    const rel = relative(mirror, mirrorFile);
    if (!expectedRel.has(rel)) {
      await rm(mirrorFile, { force: true });
    }
  }
}

export async function pruneMirrorFile(mirror: string, relPath: string): Promise<void> {
  await rm(join(mirror, relPath), { force: true });
}

export async function rebuildStrippedMirror(
  srcRoot: string,
  mirror: string,
): Promise<Array<{ relPath: string; meta: ArticleMeta }>> {
  await rm(mirror, { recursive: true, force: true });
  const files = await walkMarkdown(srcRoot);
  const entries: Array<{ relPath: string; meta: ArticleMeta }> = [];
  for (const srcFile of files) {
    const rel = relative(srcRoot, srcFile);
    const meta = await syncStrippedFile(srcFile, join(mirror, rel));
    entries.push({ relPath: rel, meta });
  }
  return entries;
}

// helpers ---------------------------------------------------------------------

function countNewlines(s: string): number {
  return (s.match(/\n/g) ?? []).length;
}

const INDEX_RE = /^(index|readme)\.mdx?$/i;

async function walkMarkdown(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && INDEX_RE.test(entry.name)) out.push(full);
    }
  };
  await walk(root);
  return out;
}

async function walkAllMarkdown(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && /\.mdx?$/i.test(entry.name)) out.push(full);
    }
  };
  await walk(root);
  return out;
}
