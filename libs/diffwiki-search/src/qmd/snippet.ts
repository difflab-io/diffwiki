/**
 * Snippet sanitization, qmd row mapping, and body-preview enrichment.
 *
 * @module
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArticle, stripFrontmatter } from 'diffwiki-core';
import type { QmdHit, QmdRow, WikiTarget } from './types';

// api -------------------------------------------------------------------------

export const DEFAULT_SNIPPET_MAX = 200;

export function sanitizeSnippet(raw: string | undefined, maxLength = DEFAULT_SNIPPET_MAX): string | undefined {
  if (!raw) return undefined;
  let text = stripQmdHunk(raw);
  text = stripLeadingFrontmatter(text);
  text = stripMarkdownSyntax(text);
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length === 0) return undefined;
  return truncateAtWord(text, maxLength);
}

export function splitQmdPath(row: QmdRow): { wiki: string; relPath: string } {
  let raw = '';
  if (typeof row.file === 'string' && row.file.length > 0) {
    raw = row.file.replace(/^qmd:\/\//, '');
  } else if (typeof row.displayPath === 'string') {
    raw = row.displayPath;
  }
  raw = raw.replace(/[?#].*$/, '').replace(/^\/+/, '');
  const slash = raw.indexOf('/');
  if (slash === -1) return { wiki: raw, relPath: '' };
  return { wiki: raw.slice(0, slash), relPath: raw.slice(slash + 1) };
}

export function rowsToHits(rows: QmdRow[]): QmdHit[] {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const { wiki, relPath } = splitQmdPath(row);
    return {
      wiki,
      relPath,
      title: typeof row.title === 'string' ? row.title : relPath,
      snippet: sanitizeSnippet(row.bestChunk),
      rawChunk: typeof row.bestChunk === 'string' && row.bestChunk.length > 0 ? row.bestChunk : undefined,
      cleanedChunk: sanitizeSnippet(row.bestChunk, Number.MAX_SAFE_INTEGER),
      line: typeof row.line === 'number' ? row.line : undefined,
      score: typeof row.score === 'number' ? row.score : undefined,
      docid: typeof row.docid === 'string' ? row.docid : undefined,
    };
  });
}

export function previewFromMarkdown(raw: string): string | undefined {
  const body = stripFrontmatter(raw).replace(/^\s*#\s+[^\n]*(?:\r?\n)+/, '');
  return sanitizeSnippet(body);
}

export async function bodyPreview(absPath: string): Promise<string | undefined> {
  try {
    return previewFromMarkdown(await readFile(absPath, 'utf8'));
  } catch {
    return undefined;
  }
}

export async function enrichHits(hits: QmdHit[], wikis: WikiTarget[]): Promise<void> {
  const bySlug = new Map(wikis.map((w) => [w.slug, w.path]));
  await Promise.all(
    hits.map(async (hit) => {
      const base = bySlug.get(hit.wiki);
      if (!base || !hit.relPath) return;
      let raw: string;
      try {
        raw = await readFile(join(base, hit.relPath), 'utf8');
      } catch {
        return;
      }
      const { title } = parseArticle(raw);
      if (title) hit.title = title;
      if (!hit.snippet) {
        const preview = previewFromMarkdown(raw);
        if (preview) {
          hit.snippet = preview;
          hit.snippetFromBody = true;
        }
      }
    }),
  );
}

// helpers ---------------------------------------------------------------------

function stripQmdHunk(raw: string): string {
  if (!/^\s*(?:\d+:[ \t]?)?@@ -\d+,\d+ @@/.test(raw)) return raw;
  return raw.replace(/^[ \t]*\d+:[ \t]?/gm, '').replace(/^[ \t]*@@ -\d+,\d+ @@[^\n]*(?:\r?\n|$)/, '');
}

function stripLeadingFrontmatter(input: string): string {
  let text = input
    .replace(/^\uFEFF?\s*---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    .replace(/^\uFEFF?\s*---\r?\n(?:[^\n]*:[^\n]*\r?\n?)*/, '');

  const fmKey =
    /^(?:title|tags?|date|created|updated|author|authors|description|summary|draft|status|audience|slug|categor(?:y|ies)|layout|permalink|keywords|image|cover):/i;
  const field = /^[A-Za-z_][\w-]*:(?:\s|$)/;
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && fmKey.test(lines[0].trim())) {
    let i = 0;
    while (i < lines.length && field.test(lines[i].trim())) i++;
    if (i >= 2) {
      while (i < lines.length && (lines[i].trim() === '' || lines[i].trim() === '---')) i++;
      text = lines.slice(i).join('\n');
    }
  }
  return text;
}

function stripMarkdownSyntax(input: string): string {
  let text = input
    .replace(/^[ \t]*(?:```|~~~)[^\n]*$/gm, '')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '');

  text = text
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^\s*>+\s?/, '')
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
        .replace(/^\s*\|?[\s:|-]*\|?\s*$/, (m) => (/[-:]/.test(m) ? '' : m))
        .replace(/\s*\|\s*/g, ' '),
    )
    .join('\n');

  return text
    .replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '$1')
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1')
    .replace(/\*(?=\S)([\s\S]*?\S)\*/g, '$1')
    .replace(/(^|[^\w])___(?=\S)([\s\S]*?\S)___(?![\w])/g, '$1$2')
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?![\w])/g, '$1$2')
    .replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?![\w])/g, '$1$2')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/^\s*(?:={3,}|-{3,}|\*{3,}|_{3,})\s*$/gm, '');
}

function truncateAtWord(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}…`;
}
