/**
 * Article linter -- checks wiki entries against the template shapes (recipe,
 * recipe-with-steps, guide, reference; plus a generic `architecture` fallback
 * budget). Pure rules in `lintArticle`; `lintWikis` walks remembered wikis
 * (with optional path prefix) and aggregates.
 *
 * @module
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Dirent } from 'node:fs';
import { WikiNotFoundError } from './errors';
import { parseArticle, type ParsedArticle } from './frontmatter';
import { resolveCwdWiki } from './repo';
import type { WikiEntry } from './types';
import { listWikis } from './wikis';

// types -----------------------------------------------------------------------

export type LintLevel = 'error' | 'warn';

export interface LintFinding {
  level: LintLevel;
  rule: string;
  message: string;
}

export interface LintFileResult {
  /** `<wiki>/<relative-path>` label. */
  path: string;
  findings: LintFinding[];
}

export interface LintResult {
  files: LintFileResult[];
  fileCount: number;
  errorCount: number;
  warnCount: number;
}

type Shape = 'recipe' | 'recipe-steps' | 'guide' | 'reference' | 'architecture' | 'wiki-index';

// api -------------------------------------------------------------------------

/** Stateless rules over a parsed article. */
export function lintArticle(article: Pick<ParsedArticle, 'title' | 'tags' | 'status' | 'body'>): LintFinding[] {
  const findings: LintFinding[] = [];
  const { title, tags, status, body } = article;
  const shape = inferShape(tags, body);
  const tokens = estimateTokens(body);
  const budget = BUDGETS[shape];

  if (!title || !title.trim()) {
    findings.push({ level: 'error', rule: 'frontmatter-title', message: 'missing frontmatter title' });
  }
  if (tags.map((x) => x.toLowerCase()).includes('diffwiki-template')) {
    findings.push({
      level: 'error',
      rule: 'template-tag-leak',
      message: 'instance still tagged diffwiki-template',
    });
  }
  if (tags.length === 0) {
    findings.push({ level: 'warn', rule: 'no-tags', message: 'no tags -- add topic tags for recall' });
  }

  const hasRefsSection = /^##\s+References\b/im.test(body);
  const hasInlineLink = /\]\([^)]+\)/.test(body);
  if (shape !== 'wiki-index') {
    if (!hasRefsSection && !hasInlineLink) {
      findings.push({
        level: 'error',
        rule: 'no-references',
        message: 'has no ## References section and no inline links',
      });
    }
    if ((shape === 'guide' || shape === 'architecture') && !hasRefsSection) {
      findings.push({
        level: 'warn',
        rule: 'missing-references-section',
        message: `${shape} should end with a ## References section`,
      });
    }
  }

  if (tokens > budget.max) {
    findings.push({
      level: 'error',
      rule: 'token-budget',
      message: `body ~${tokens} tokens exceeds ${shape} budget (${budget.max})`,
    });
  } else if (tokens < budget.min) {
    findings.push({
      level: 'warn',
      rule: 'token-thin',
      message: `body ~${tokens} tokens is thin for ${shape} (min ${budget.min})`,
    });
  }

  if (status === 'draft') {
    findings.push({ level: 'warn', rule: 'status-draft', message: 'status is still draft' });
  }
  if (/\*\*Load when:\*\*/i.test(body)) {
    findings.push({
      level: 'warn',
      rule: 'load-when-prefix',
      message: 'remove the **Load when:** prefix (implicit trigger)',
    });
  }
  if (/^[A-Za-z0-9][\w .+-]*:\s/.test(title)) {
    findings.push({ level: 'warn', rule: 'title-prefix', message: `title "${title}" repeats a path-like prefix` });
  }
  return findings;
}

/** Lint every article in the resolved scope (`current` | `all` | `a,b,c`) and optional folder prefix. */
export async function lintWikis(scope: string, prefix?: string): Promise<LintResult> {
  const wikis = await resolveScope(scope);
  const normPrefix = prefix
    ? prefix
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
    : '';
  const files: LintFileResult[] = [];
  let errorCount = 0;
  let warnCount = 0;
  for (const wiki of wikis) {
    const startDir = normPrefix ? path.join(wiki.path, normPrefix) : wiki.path;
    for (const full of await walkMarkdown(startDir)) {
      const rel = path.relative(wiki.path, full).split(path.sep).join('/');
      const label = `${wiki.slug}/${rel}`;
      let findings: LintFinding[] = [];
      try {
        const parsed = parseArticle(await fs.readFile(full, 'utf8'));
        findings = lintArticle(parsed);
      } catch (err) {
        findings = [{ level: 'error', rule: 'parse', message: `could not parse: ${(err as Error).message}` }];
      }
      for (const f of findings) {
        if (f.level === 'error') errorCount++;
        else warnCount++;
      }
      files.push({ path: label, findings });
    }
  }
  return { files, fileCount: files.length, errorCount, warnCount };
}

// helpers ---------------------------------------------------------------------

const BUDGETS: Record<Shape, { min: number; max: number }> = {
  recipe: { min: 50, max: 1000 },
  'recipe-steps': { min: 100, max: 1500 },
  guide: { min: 1500, max: 5000 },
  reference: { min: 300, max: 2000 },
  architecture: { min: 1000, max: 6000 },
  'wiki-index': { min: 100, max: 500 },
};

function estimateTokens(body: string): number {
  return Math.ceil(body.trim().length / 4);
}

function inferShape(tags: string[], body: string): Shape {
  const t = new Set(tags.map((x) => x.toLowerCase()));
  if (t.has('wiki-index') || t.has('collection-index')) return 'wiki-index';
  if (t.has('guide')) return 'guide';
  if (t.has('reference')) return 'reference';
  if (t.has('architecture')) return 'architecture';
  if (t.has('recipe-with-steps')) return 'recipe-steps';
  if (/^###\s+Step\b/im.test(body)) return 'recipe-steps';
  return 'recipe';
}

const INDEX_RE = /^(index|readme)\.mdx?$/i;

async function walkMarkdown(dir: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walkMarkdown(full)));
    else if (e.isFile() && INDEX_RE.test(e.name)) out.push(full);
  }
  return out;
}

async function resolveScope(scope: string): Promise<WikiEntry[]> {
  const all = await listWikis();
  if (scope === 'all') return all.filter((w) => w.audience !== 'system');
  if (scope === 'current') {
    const cur = await resolveCwdWiki(process.cwd());
    if (!cur) throw new Error('No wiki for the current directory -- pass -w <slug> or -w all.');
    return [cur];
  }
  const slugs = scope
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const chosen: WikiEntry[] = [];
  for (const s of slugs) {
    const hit = all.find((w) => w.slug === s);
    if (!hit) throw new WikiNotFoundError(s);
    chosen.push(hit);
  }
  return chosen;
}
