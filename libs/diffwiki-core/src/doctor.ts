/**
 * Diagnostics and health checks.
 *
 * `doctor()` inspects the diffwiki home directory, home version / pending
 * migrations, wikis registry, wiki paths & permissions, config, bundled
 * templates, and optional runtime diagnostics supplied by callers (search
 * engine health, UI server state, conflicting shims).
 *
 * @module
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { readConfig } from './config';
import { defaultCommandRunner, parseGitUrl, type CommandRunner } from './forge';
import { detectHomeVersionStatus, resolveTargetVersion } from './migrate';
import { resolveHome, wikisRegistryPath } from './paths';
import { readProtectedProjectConfig } from './project';
import { readRegistry } from './registry';
import { inspectTemplateDrift } from './templates';
import type { Diagnostic, WikiEntry } from './types';

// types -----------------------------------------------------------------------

export interface DoctorOptions {
  bundledTemplatesDir?: string;
  cliVersion?: string;
  extraDiagnostics?: Diagnostic[];
  /** Check remote GitHub Rulesets and CODEOWNERS alignment (default: true). */
  checkGovernance?: boolean;
  runner?: CommandRunner;
}

interface GitHubRulesetSummary {
  id: number;
  name: string;
  enforcement: string;
  target?: string;
  conditions?: {
    ref_name?: {
      include?: string[];
      exclude?: string[];
    };
  };
  rules?: Array<{ type: string; parameters?: Record<string, unknown> }>;
}

// api -------------------------------------------------------------------------

/** Run all core diagnostics and return the results. */
export async function doctor(opts: DoctorOptions = {}): Promise<Diagnostic[]> {
  const out: Diagnostic[] = [];
  const home = resolveHome();

  out.push(
    (await exists(home))
      ? { level: 'ok', message: `home directory present: ${home}` }
      : { level: 'warn', message: `home directory missing (created on first write): ${home}` },
  );

  const versionStatus = await detectHomeVersionStatus({
    home,
    targetVersion: resolveTargetVersion(opts.cliVersion),
  });
  if (versionStatus.state === 'migration-required') {
    out.push({
      level: 'error',
      message: `home version ${versionStatus.detectedVersion} requires migration to ${versionStatus.targetVersion} (${versionStatus.pendingMigrations.join(', ')}) — run: diffwiki migrate`,
    });
  } else if (versionStatus.state === 'too-new') {
    out.push({
      level: 'error',
      message: `home version ${versionStatus.detectedVersion} is newer than this CLI (${versionStatus.targetVersion}) — run: diffwiki update`,
    });
  } else {
    const label = versionStatus.detectedVersion ?? `fresh (${versionStatus.targetVersion})`;
    out.push({ level: 'ok', message: `home version current: ${label}` });
  }

  out.push(
    (await exists(wikisRegistryPath()))
      ? { level: 'ok', message: `wikis registry present: ${wikisRegistryPath()}` }
      : { level: 'warn', message: `wikis registry missing: ${wikisRegistryPath()}` },
  );

  const config = await readConfig();
  if (versionStatus.state === 'current' || versionStatus.state === 'fresh') {
    const registry = await readRegistry();
    for (const w of registry.wikis) {
      const perm = w.writable ? 'writable' : 'read-only';
      const src = w.source.remoteUrl ? `${w.source.kind}:${w.source.remoteUrl}` : w.source.kind;
      const pathOk = await exists(w.path);
      out.push(
        pathOk
          ? { level: 'ok', message: `wiki "${w.slug}" (${perm}, ${src}) -> ${w.path}` }
          : { level: 'error', message: `wiki "${w.slug}" points to missing path: ${w.path}` },
      );
      if (pathOk && opts.checkGovernance !== false && w.source.kind === 'remote') {
        out.push(...(await inspectRepoGovernance(w, { runner: opts.runner })));
      }
    }

    if (config.defaultWiki) {
      const found = registry.wikis.some((w) => w.slug === config.defaultWiki);
      out.push(
        found
          ? { level: 'ok', message: `default wiki: ${config.defaultWiki}` }
          : {
              level: 'error',
              message: `default wiki "${config.defaultWiki}" is not registered`,
            },
      );
    } else {
      out.push({ level: 'warn', message: 'no default wiki set' });
    }
  }

  if (opts.bundledTemplatesDir) {
    await appendTemplateDiagnostics(out, opts.bundledTemplatesDir);
  }
  if (opts.extraDiagnostics) {
    out.push(...opts.extraDiagnostics);
  }

  return out;
}

/**
 * Inspect `origin/main:diffwiki.yaml`, `CODEOWNERS`, and GitHub Ruleset alignment
 * for a remote wiki repository against ADR-0001 branch protection invariants.
 */
export async function inspectRepoGovernance(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
  opts?: { runner?: CommandRunner },
): Promise<Diagnostic[]> {
  const out: Diagnostic[] = [];
  const runner = opts?.runner ?? defaultCommandRunner;

  const policyConfig = await readProtectedProjectConfig(entry.repoRoot, {
    baseBranch: entry.source.defaultBranch,
    runner,
  }).catch(() => undefined);
  if (policyConfig?.contributions) {
    const c = policyConfig.contributions;
    const allowlist = c.contributors?.length ? ` (${c.contributors.length} allowlisted)` : '';
    out.push({
      level: 'ok',
      message: `wiki "${entry.slug}" policy: contributions.mode=${c.mode}${allowlist}`,
    });
  }

  const codeownersFound = await findCodeownersPath(entry.repoRoot);
  if (codeownersFound) {
    out.push({ level: 'ok', message: `wiki "${entry.slug}" CODEOWNERS present: ${codeownersFound}` });
  } else {
    out.push({
      level: 'warn',
      message: `wiki "${entry.slug}" has no CODEOWNERS file (add .github/CODEOWNERS for topic/path review ownership)`,
    });
  }

  if (entry.source.forge !== 'github' || !entry.source.remoteUrl) {
    return out;
  }

  let owner: string;
  let repo: string;
  try {
    const parsed = parseGitUrl(entry.source.remoteUrl);
    if (!parsed.owner || !parsed.repo) return out;
    owner = parsed.owner;
    repo = parsed.repo;
  } catch {
    return out;
  }

  const rulesetsRes = await runner('gh', ['api', `repos/${owner}/${repo}/rulesets?includes_parents=true`], {
    cwd: entry.repoRoot,
  });
  if (rulesetsRes.exitCode !== 0) {
    const detail = (rulesetsRes.stderr || rulesetsRes.stdout).trim();
    out.push({
      level: 'warn',
      message: `wiki "${entry.slug}" GitHub Rulesets unavailable (${detail || 'check gh auth or repo visibility/plan'})`,
    });
    return out;
  }

  let summaries: GitHubRulesetSummary[];
  try {
    const parsed = JSON.parse(rulesetsRes.stdout);
    summaries = Array.isArray(parsed) ? (parsed as GitHubRulesetSummary[]) : [];
  } catch {
    return out;
  }

  const activeDetails: GitHubRulesetSummary[] = [];
  for (const summary of summaries) {
    if (summary.enforcement !== 'active') continue;
    const detailRes = await runner('gh', ['api', `repos/${owner}/${repo}/rulesets/${summary.id}`], {
      cwd: entry.repoRoot,
    });
    if (detailRes.exitCode === 0) {
      try {
        activeDetails.push(JSON.parse(detailRes.stdout) as GitHubRulesetSummary);
        continue;
      } catch {
        /* fall back to summary */
      }
    }
    activeDetails.push(summary);
  }

  out.push(...evaluateRulesetDiagnostics(entry.slug, activeDetails, entry.source.defaultBranch ?? 'main'));
  return out;
}

// helpers ---------------------------------------------------------------------

async function findCodeownersPath(repoRoot: string): Promise<string | undefined> {
  for (const rel of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']) {
    if (await exists(path.join(repoRoot, rel))) return rel;
  }
  return undefined;
}

function evaluateRulesetDiagnostics(
  slug: string,
  rulesets: GitHubRulesetSummary[],
  defaultBranch: string,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const mainRules = collectRulesForPattern(rulesets, ['~DEFAULT_BRANCH', `refs/heads/${defaultBranch}`, defaultBranch]);
  const learningRules = collectRulesForPattern(rulesets, [
    'refs/heads/learning/*',
    'refs/heads/learning/**',
    'learning/*',
  ]);
  const userRules = collectRulesForPattern(rulesets, ['refs/heads/user/*', 'refs/heads/user/**', 'user/*']);

  if (mainRules.has('non_fast_forward') && mainRules.has('deletion')) {
    out.push({
      level: 'ok',
      message: `wiki "${slug}" ruleset (${defaultBranch}): blocks force-pushes and deletions`,
    });
  } else {
    out.push({
      level: 'warn',
      message: `wiki "${slug}" ruleset (${defaultBranch}): enable Block force pushes and Restrict deletions to protect version history`,
    });
  }

  if (learningRules.has('required_linear_history')) {
    out.push({
      level: 'error',
      message: `wiki "${slug}" ruleset (learning/**): disable Require linear history (blocks fast-forward origin/main reconciliation merges)`,
    });
  } else if (learningRules.has('non_fast_forward')) {
    out.push({
      level: 'ok',
      message: `wiki "${slug}" ruleset (learning/**): blocks force-pushes and permits reconciliation merges`,
    });
  } else {
    out.push({
      level: 'warn',
      message: `wiki "${slug}" ruleset (learning/**): enable Block force pushes (and Restrict creations) to protect human edits`,
    });
  }

  if (userRules.has('non_fast_forward')) {
    out.push({
      level: 'error',
      message: `wiki "${slug}" ruleset (user/**): disable Block force pushes so user/<username> rebases via --force-with-lease succeed`,
    });
  } else {
    out.push({
      level: 'ok',
      message: `wiki "${slug}" ruleset (user/**): allows --force-with-lease rebases`,
    });
  }

  return out;
}

function collectRulesForPattern(rulesets: GitHubRulesetSummary[], patterns: string[]): Set<string> {
  const wanted = new Set(patterns);
  const found = new Set<string>();
  for (const rs of rulesets) {
    const includes = rs.conditions?.ref_name?.include ?? [];
    if (!includes.some((inc) => wanted.has(inc))) continue;
    for (const rule of rs.rules ?? []) {
      found.add(rule.type);
    }
  }
  return found;
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function appendTemplateDiagnostics(out: Diagnostic[], bundledTemplatesDir: string): Promise<void> {
  const drift = await inspectTemplateDrift(bundledTemplatesDir);
  if (drift.updated.length > 0 || drift.seeded.length > 0) {
    const count = drift.updated.length + drift.seeded.length;
    out.push({
      level: 'warn',
      message: `${count} bundled template(s) can be refreshed (${[...drift.seeded, ...drift.updated].join(', ')}) — run: diffwiki templates refresh`,
    });
  } else {
    const customNote = drift.keptCustom.length > 0 ? ` (${drift.keptCustom.length} custom override(s) kept)` : '';
    out.push({ level: 'ok', message: `templates up to date${customNote}` });
  }
}
