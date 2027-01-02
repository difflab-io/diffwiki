/**
 * `UserService`: Git-based user identity, contribution ability checks, and
 * repository branch-protection/ownership policy inspection.
 *
 * Replaces ad-hoc governance helpers with an injectable service boundary ready
 * for future hosted authentication providers (`AuthService`) in Difflab.
 *
 * @module
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readLocalGitUserProfile } from '@diffwiki/tsutils/server/gitx';
import { defaultCommandRunner, type CommandRunner } from '@diffwiki/tsutils/server/processx';
import { defineService, type BaseServiceDeps } from '@diffwiki/tsutils/service';
import { ConfigService, type ConfigServiceApi } from '../config';
import { WikiReadOnlyError } from '../errors';
import { parseGitUrl, tryResolveForge, type ForgeAdapter } from '../forge';
import type { ContributionAccessResult, ContributionMode, ContributionsPolicy, Diagnostic, WikiEntry } from '../types';

// types -----------------------------------------------------------------------

export interface EvaluateContributionAccessOptions {
  readonly canPush: boolean;
  readonly actor?: string;
  readonly actorTeams?: string[];
}

export type UserIdentitySource = 'explicit' | 'config' | 'forge' | 'git' | 'os';

export interface UserIdentity {
  readonly username: string;
  readonly email?: string;
  readonly teams?: readonly string[];
  readonly source: UserIdentitySource;
}

export interface ResolveUserIdentityOptions {
  readonly explicitUsername?: string;
  readonly teams?: readonly string[];
  readonly repoRoot?: string;
  readonly forge?: ForgeAdapter | null;
}

export interface EvaluateUserAbilitiesOptions {
  readonly actor?: string;
  readonly actorTeams?: readonly string[];
  readonly forge?: ForgeAdapter | null;
  readonly probeLive?: boolean;
}

export interface UserWikiAbilities extends ContributionAccessResult {
  readonly actor?: string;
  readonly canRead: boolean;
  readonly canWrite: boolean;
  readonly canPublish: boolean;
}

export interface InspectRepositoryPoliciesOptions {
  readonly runner?: CommandRunner;
}

export interface UserServiceDeps extends BaseServiceDeps {
  readonly config: ConfigServiceApi;
  readonly runner: CommandRunner;
  readonly forgeFactory: (remoteUrl: string, runner: CommandRunner) => ForgeAdapter | null;
}

export interface UserServiceApi {
  resolveIdentity(opts?: ResolveUserIdentityOptions): Promise<UserIdentity>;
  evaluateAccess(
    policy: ContributionsPolicy | undefined,
    opts: EvaluateContributionAccessOptions,
  ): ContributionAccessResult;
  evaluateAbilities(
    entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>,
    opts?: EvaluateUserAbilitiesOptions,
  ): Promise<UserWikiAbilities>;
  assertCanWrite(
    entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source' | 'writable'>,
    action: string,
    opts?: EvaluateUserAbilitiesOptions,
  ): Promise<UserWikiAbilities>;
  inspectRepositoryPolicies(
    entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
    opts?: InspectRepositoryPoliciesOptions,
  ): Promise<Diagnostic[]>;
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
 * Evaluate whether an actor may write directly or via fork-PR under the
 * repository's protected `origin/main:diffwiki.yaml` contribution policy.
 */
export function evaluateContributionAccess(
  policy: ContributionsPolicy | undefined,
  opts: EvaluateContributionAccessOptions,
): ContributionAccessResult {
  const mode: ContributionMode = policy?.mode ?? 'contributors-only';
  if (mode === 'read-only') {
    return {
      allowed: false,
      mode,
      requiresFork: false,
      reason: 'wiki policy contributions.mode is read-only',
    };
  }

  const allowlist = policy?.contributors?.filter((entry) => entry.trim().length > 0) ?? [];
  const inAllowlist = allowlist.length === 0 || matchesContributorAllowlist(allowlist, opts.actor, opts.actorTeams);

  if (mode === 'contributors-only') {
    if (!opts.canPush) {
      return {
        allowed: false,
        mode,
        requiresFork: false,
        reason: 'push permission on the remote repository is required',
      };
    }
    if (!inAllowlist) {
      return {
        allowed: false,
        mode,
        requiresFork: false,
        reason: `actor "${opts.actor ?? 'unknown'}" is not listed in origin/main:diffwiki.yaml contributions.contributors`,
      };
    }
    return { allowed: true, mode, requiresFork: false };
  }

  // fork-pr mode
  if (opts.canPush) {
    if (!inAllowlist) {
      return {
        allowed: false,
        mode,
        requiresFork: false,
        reason: `actor "${opts.actor ?? 'unknown'}" is not listed in origin/main:diffwiki.yaml contributions.contributors`,
      };
    }
    return { allowed: true, mode, requiresFork: false };
  }
  return { allowed: true, mode, requiresFork: true };
}

export const UserService = defineService<UserServiceDeps, UserServiceApi>({
  name: 'user',
  defaults: () => ({
    config: ConfigService.default,
    runner: defaultCommandRunner,
    forgeFactory: (remoteUrl, runner) => tryResolveForge(remoteUrl, runner),
  }),
  create: ({ deps, logger }) => ({
    async resolveIdentity(opts = {}) {
      const profile = await readLocalGitUserProfile(opts.repoRoot, deps.runner);
      if (opts.explicitUsername?.trim()) {
        const id: UserIdentity = {
          username: opts.explicitUsername.trim(),
          email: profile.email,
          teams: opts.teams,
          source: 'explicit',
        };
        logger.debug('user.identity.resolved', { username: id.username, source: id.source });
        return id;
      }

      const cfg = await deps.config.readHomeConfig();
      if (cfg.syncUser?.trim()) {
        const id: UserIdentity = {
          username: cfg.syncUser.trim(),
          email: profile.email,
          teams: opts.teams,
          source: 'config',
        };
        logger.debug('user.identity.resolved', { username: id.username, source: id.source });
        return id;
      }

      if (opts.forge) {
        const forgeUser = await opts.forge.resolveDefaultUser().catch(() => undefined);
        if (forgeUser?.trim()) {
          const id: UserIdentity = {
            username: forgeUser.trim(),
            email: profile.email,
            teams: opts.teams,
            source: 'forge',
          };
          logger.debug('user.identity.resolved', { username: id.username, source: id.source });
          return id;
        }
      }

      if (profile.name) {
        const id: UserIdentity = { username: profile.name, email: profile.email, teams: opts.teams, source: 'git' };
        logger.debug('user.identity.resolved', { username: id.username, source: id.source });
        return id;
      }

      const fallback = os.userInfo().username || 'user';
      const id: UserIdentity = { username: fallback, email: profile.email, teams: opts.teams, source: 'os' };
      logger.debug('user.identity.resolved', { username: id.username, source: id.source });
      return id;
    },

    evaluateAccess(policy, opts) {
      return evaluateContributionAccess(policy, opts);
    },

    async evaluateAbilities(entry, opts = {}) {
      if (entry.source.kind === 'local' || !entry.source.remoteUrl) {
        const cfg = await deps.config.readProjectConfig(entry.repoRoot).catch(() => undefined);
        const access = evaluateContributionAccess(cfg?.contributions, {
          canPush: true,
          actor: opts.actor,
          actorTeams: opts.actorTeams ? [...opts.actorTeams] : undefined,
        });
        const abilities: UserWikiAbilities = {
          ...access,
          actor: opts.actor,
          canRead: true,
          canWrite: access.allowed,
          canPublish: access.allowed && !access.requiresFork,
        };
        logger.debug('user.abilities.evaluated', {
          wiki: entry.slug,
          kind: 'local',
          canWrite: abilities.canWrite,
          mode: abilities.mode,
        });
        return abilities;
      }

      const forge = opts.forge !== undefined ? opts.forge : deps.forgeFactory(entry.source.remoteUrl, deps.runner);
      const canPush = opts.probeLive ? Boolean(forge && (await forge.canPush())) : entry.writable;
      const actor = opts.actor ?? (forge ? await forge.resolveDefaultUser().catch(() => undefined) : undefined);
      const protectedCfg = await deps.config
        .readProtectedProjectConfig(entry.repoRoot, { baseBranch: entry.source.defaultBranch })
        .catch(() => undefined);
      const access = evaluateContributionAccess(protectedCfg?.contributions, {
        canPush,
        actor,
        actorTeams: opts.actorTeams ? [...opts.actorTeams] : undefined,
      });
      const abilities: UserWikiAbilities = {
        ...access,
        actor,
        canRead: true,
        canWrite: access.allowed,
        canPublish: access.allowed && !access.requiresFork,
      };
      logger.debug('user.abilities.evaluated', {
        wiki: entry.slug,
        kind: 'remote',
        actor,
        canPush,
        canWrite: abilities.canWrite,
        canPublish: abilities.canPublish,
        mode: abilities.mode,
      });
      return abilities;
    },

    async assertCanWrite(entry, action, opts = {}) {
      const abilities = await this.evaluateAbilities(entry, opts);
      if (!abilities.canWrite) {
        logger.debug('user.write.denied', { wiki: entry.slug, action, reason: abilities.reason });
        throw new WikiReadOnlyError(entry.slug, action);
      }
      return abilities;
    },

    async inspectRepositoryPolicies(entry, opts = {}) {
      const runner = opts.runner ?? deps.runner;
      const out: Diagnostic[] = [];

      await appendPolicyDiagnostic(out, entry, deps.config, runner);
      await appendCodeownersDiagnostic(out, entry);

      const ghRepo = resolveGitHubRepo(entry);
      if (!ghRepo) return out;

      const summaries = await fetchRulesetSummaries(out, entry, ghRepo.owner, ghRepo.repo, runner);
      if (!summaries) return out;

      const activeDetails = await fetchActiveRulesetDetails(
        entry.repoRoot,
        ghRepo.owner,
        ghRepo.repo,
        summaries,
        runner,
      );
      out.push(...evaluateRulesetDiagnostics(entry.slug, activeDetails, entry.source.defaultBranch ?? 'main'));
      logger.debug('user.repository_policies.inspected', {
        wiki: entry.slug,
        diagnostics: out.length,
        errors: out.filter((d) => d.level === 'error').length,
      });
      return out;
    },
  }),
});

// helpers ---------------------------------------------------------------------

function normaliseHandle(value: string): string {
  return value.trim().replace(/^@+/, '').toLowerCase();
}

function matchesContributorAllowlist(allowlist: string[], actor?: string, actorTeams?: string[]): boolean {
  const candidates = new Set<string>();
  if (actor && actor.trim()) candidates.add(normaliseHandle(actor));
  for (const team of actorTeams ?? []) {
    if (team.trim()) candidates.add(normaliseHandle(team));
  }
  if (candidates.size === 0) return false;
  return allowlist.some((entry) => candidates.has(normaliseHandle(entry)));
}

async function appendPolicyDiagnostic(
  out: Diagnostic[],
  entry: Pick<WikiEntry, 'slug' | 'repoRoot' | 'source'>,
  config: ConfigServiceApi,
  runner: CommandRunner,
): Promise<void> {
  const scopedConfig = runner === defaultCommandRunner ? config : ConfigService.create({ runner });
  const policyConfig = await scopedConfig
    .readProtectedProjectConfig(entry.repoRoot, { baseBranch: entry.source.defaultBranch })
    .catch(() => undefined);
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
    out.push({ level: 'ok', message: `wiki "${slug}" ruleset (${defaultBranch}): blocks force-pushes and deletions` });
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
    out.push({ level: 'ok', message: `wiki "${slug}" ruleset (user/**): allows --force-with-lease rebases` });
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
