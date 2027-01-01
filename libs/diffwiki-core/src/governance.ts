/**
 * Remote repository governance diagnostics.
 *
 * Inspects protected `origin/<defaultBranch>:diffwiki.yaml` contribution
 * policies, `CODEOWNERS` presence, and GitHub branch Ruleset alignment
 * independently of local `diffwiki doctor` health checks.
 *
 * @module
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { defaultCommandRunner, parseGitUrl, type CommandRunner } from './forge';
import { readProtectedProjectConfig } from './project';
import type { Diagnostic, WikiEntry } from './types';

// types -----------------------------------------------------------------------

export interface InspectRepoGovernanceOptions {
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

/**
 * Inspect `origin/main:diffwiki.yaml`, `CODEOWNERS`, and GitHub Ruleset alignment
 * for a remote wiki repository against ADR-0001 branch protection invariants.
 */
export async function inspectRepoGovernance(
  entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
  opts?: InspectRepoGovernanceOptions,
): Promise<Diagnostic[]> {
  const out: Diagnostic[] = [];
  const runner = opts?.runner ?? defaultCommandRunner;

  await appendPolicyDiagnostic(out, entry, runner);
  await appendCodeownersDiagnostic(out, entry);

  const ghRepo = resolveGitHubRepo(entry);
  if (!ghRepo) return out;

  const summaries = await fetchRulesetSummaries(out, entry, ghRepo.owner, ghRepo.repo, runner);
  if (!summaries) return out;

  const activeDetails = await fetchActiveRulesetDetails(entry.repoRoot, ghRepo.owner, ghRepo.repo, summaries, runner);
  out.push(...evaluateRulesetDiagnostics(entry.slug, activeDetails, entry.source.defaultBranch ?? 'main'));
  return out;
}

// helpers ---------------------------------------------------------------------

async function appendPolicyDiagnostic(
  out: Diagnostic[],
  entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
  runner: CommandRunner,
): Promise<void> {
  const policyConfig = await readProtectedProjectConfig(entry.repoRoot, {
    baseBranch: entry.source.defaultBranch,
    runner,
  }).catch(() => undefined);
  if (!policyConfig?.contributions) return;
  const c = policyConfig.contributions;
  const allowlist = c.contributors?.length ? ` (${c.contributors.length} allowlisted)` : '';
  out.push({
    level: 'ok',
    message: `wiki "${entry.slug}" policy: contributions.mode=${c.mode}${allowlist}`,
  });
}

async function appendCodeownersDiagnostic(
  out: Diagnostic[],
  entry: Pick<WikiEntry, 'slug' | 'repoRoot'>,
): Promise<void> {
  const codeownersFound = await findCodeownersPath(entry.repoRoot);
  if (codeownersFound) {
    out.push({ level: 'ok', message: `wiki "${entry.slug}" CODEOWNERS present: ${codeownersFound}` });
  } else {
    out.push({
      level: 'warn',
      message: `wiki "${entry.slug}" has no CODEOWNERS file (add .github/CODEOWNERS for topic/path review ownership)`,
    });
  }
}

function resolveGitHubRepo(entry: Pick<WikiEntry, 'source'>): { owner: string; repo: string } | undefined {
  if (entry.source.forge !== 'github' || !entry.source.remoteUrl) return undefined;
  try {
    const parsed = parseGitUrl(entry.source.remoteUrl);
    if (!parsed.owner || !parsed.repo) return undefined;
    return { owner: parsed.owner, repo: parsed.repo };
  } catch {
    return undefined;
  }
}

async function fetchRulesetSummaries(
  out: Diagnostic[],
  entry: Pick<WikiEntry, 'slug' | 'repoRoot'>,
  owner: string,
  repo: string,
  runner: CommandRunner,
): Promise<GitHubRulesetSummary[] | undefined> {
  const rulesetsRes = await runner('gh', ['api', `repos/${owner}/${repo}/rulesets?includes_parents=true`], {
    cwd: entry.repoRoot,
  });
  if (rulesetsRes.exitCode !== 0) {
    const detail = (rulesetsRes.stderr || rulesetsRes.stdout).trim();
    out.push({
      level: 'warn',
      message: `wiki "${entry.slug}" GitHub Rulesets unavailable (${detail || 'check gh auth or repo visibility/plan'})`,
    });
    return undefined;
  }
  try {
    const parsed = JSON.parse(rulesetsRes.stdout);
    return Array.isArray(parsed) ? (parsed as GitHubRulesetSummary[]) : [];
  } catch {
    return undefined;
  }
}

async function fetchActiveRulesetDetails(
  repoRoot: string,
  owner: string,
  repo: string,
  summaries: GitHubRulesetSummary[],
  runner: CommandRunner,
): Promise<GitHubRulesetSummary[]> {
  const activeDetails: GitHubRulesetSummary[] = [];
  for (const summary of summaries) {
    if (summary.enforcement !== 'active') continue;
    const detailRes = await runner('gh', ['api', `repos/${owner}/${repo}/rulesets/${summary.id}`], {
      cwd: repoRoot,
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
  return activeDetails;
}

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
