import { execFile } from 'node:child_process';
import { DiffwikiError, ForgeUnavailableError, InvalidTargetError, UnsupportedForgeError } from './errors';
import { getLogger } from './logger';

// types -----------------------------------------------------------------------

export type ForgeKind = 'github' | 'gitlab';

export interface CommandOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  cmd: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv },
) => Promise<CommandOutput>;

export interface ForgeChangeRequest {
  number: number;
  url: string;
  conflictFree: boolean;
}

export interface ForgeChangeRequestSummary extends ForgeChangeRequest {
  headBranch: string;
  baseBranch: string;
  title: string;
  updatedAt?: string;
}

export interface ForgeAdapter {
  readonly kind: ForgeKind;
  readonly repoSlug: string;
  readonly remoteUrl: string;
  ensureAvailable(): Promise<void>;
  canPush(): Promise<boolean>;
  resolveDefaultUser(): Promise<string | undefined>;
  findOpenChangeRequest(opts: { headBranch: string; baseBranch: string }): Promise<ForgeChangeRequest | null>;
  listOpenChangeRequests(opts: { headPrefix?: string; baseBranch: string }): Promise<ForgeChangeRequestSummary[]>;
  createChangeRequest(opts: {
    headBranch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<ForgeChangeRequest>;
  updateChangeRequest(opts: { number: number; title?: string; body?: string }): Promise<void>;
  squashMergeChangeRequest(opts: { number: number }): Promise<void>;
  closeChangeRequest(opts: { number: number; deleteBranch?: boolean }): Promise<void>;
  ensureFork?(): Promise<{ remoteUrl: string; owner: string }>;
}

export interface ParsedGitHubRemote {
  host: string;
  owner: string;
  repo: string;
  repoSlug: string;
  remoteUrl: string;
}

export interface ParsedGitUrl {
  host: string;
  owner: string;
  repo: string;
  remoteUrl: string;
  normalizedUrl: string;
  subPath?: string;
  forge?: ForgeKind;
  isFileUrl?: boolean;
}

export interface ParseGitUrlOptions {
  allowFileProtocol?: boolean;
}

// api -------------------------------------------------------------------------

const log = getLogger('forge');

export const defaultCommandRunner: CommandRunner = (cmd, args, opts) =>
  new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd: opts?.cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...opts?.env },
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ exitCode: 0, stdout: String(stdout), stderr: String(stderr) });
          return;
        }
        const errno = err as NodeJS.ErrnoException & { code?: number | string };
        const exitCode = typeof errno.code === 'number' ? errno.code : errno.code === 'ENOENT' ? 127 : 1;
        resolve({
          exitCode,
          stdout: String(stdout ?? ''),
          stderr: String(stderr || err.message),
        });
      },
    );
  });

export class GitHubForge implements ForgeAdapter {
  readonly kind = 'github' as const;
  readonly repoSlug: string;
  readonly remoteUrl: string;
  private readonly host: string;
  private readonly owner: string;
  private readonly repo: string;
  private readonly runner: CommandRunner;

  constructor(parsed: ParsedGitHubRemote, runner: CommandRunner = defaultCommandRunner) {
    this.host = parsed.host;
    this.owner = parsed.owner;
    this.repo = parsed.repo;
    this.repoSlug = parsed.repoSlug;
    this.remoteUrl = parsed.remoteUrl;
    this.runner = runner;
  }

  async ensureAvailable(): Promise<void> {
    const ver = await this.runner('gh', ['--version']);
    if (ver.exitCode !== 0) {
      throw new ForgeUnavailableError('GitHub (gh)', (ver.stderr || ver.stdout).trim() || 'gh binary not found');
    }
    const authArgs = ['auth', 'status', ...(this.host !== 'github.com' ? ['--hostname', this.host] : [])];
    const auth = await this.runner('gh', authArgs);
    if (auth.exitCode !== 0) {
      throw new ForgeUnavailableError(
        'GitHub (gh)',
        (auth.stderr || auth.stdout).trim() || 'run `gh auth login` first',
      );
    }
  }

  async canPush(): Promise<boolean> {
    const args = [
      'api',
      `repos/${this.owner}/${this.repo}`,
      '--jq',
      '.permissions.push',
      ...(this.host !== 'github.com' ? ['--hostname', this.host] : []),
    ];
    const res = await this.runner('gh', args);
    const trimmed = res.stdout.trim().toLowerCase();
    const writable = res.exitCode === 0 && trimmed === 'true';
    log.debug(
      `github canPush ${this.repoSlug}: exit=${res.exitCode} stdout=${trimmed || '(empty)'} writable=${writable}`,
    );
    return writable;
  }

  async resolveDefaultUser(): Promise<string | undefined> {
    const args = ['api', 'user', '--jq', '.login', ...(this.host !== 'github.com' ? ['--hostname', this.host] : [])];
    const res = await this.runner('gh', args);
    if (res.exitCode !== 0) return undefined;
    const login = res.stdout.trim();
    return login.length > 0 ? login : undefined;
  }

  async findOpenChangeRequest(opts: { headBranch: string; baseBranch: string }): Promise<ForgeChangeRequest | null> {
    const res = await this.runner('gh', [
      'pr',
      'list',
      '-R',
      this.repoSlug,
      '--head',
      opts.headBranch,
      '--base',
      opts.baseBranch,
      '--state',
      'open',
      '--json',
      'number,url,mergeable,mergeStateStatus',
      '--limit',
      '1',
    ]);
    if (res.exitCode !== 0) {
      throw new DiffwikiError(`gh pr list failed: ${(res.stderr || res.stdout).trim()}`);
    }
    const items = JSON.parse(res.stdout.trim() || '[]') as Array<{
      number: number;
      url: string;
      mergeable?: string;
      mergeStateStatus?: string;
    }>;
    if (items.length === 0) return null;
    const pr = items[0];
    const conflictFree = pr.mergeable !== 'CONFLICTING' && pr.mergeStateStatus !== 'DIRTY';
    return { number: pr.number, url: pr.url, conflictFree };
  }

  async listOpenChangeRequests(opts: {
    headPrefix?: string;
    baseBranch: string;
  }): Promise<ForgeChangeRequestSummary[]> {
    const res = await this.runner('gh', [
      'pr',
      'list',
      '-R',
      this.repoSlug,
      '--base',
      opts.baseBranch,
      '--state',
      'open',
      '--json',
      'number,url,headRefName,baseRefName,title,mergeable,mergeStateStatus,updatedAt',
      '--limit',
      '100',
    ]);
    if (res.exitCode !== 0) {
      throw new DiffwikiError(`gh pr list failed: ${(res.stderr || res.stdout).trim()}`);
    }
    const items = JSON.parse(res.stdout.trim() || '[]') as Array<{
      number: number;
      url: string;
      headRefName: string;
      baseRefName: string;
      title: string;
      mergeable?: string;
      mergeStateStatus?: string;
      updatedAt?: string;
    }>;
    return items
      .filter((pr) => !opts.headPrefix || pr.headRefName.startsWith(opts.headPrefix))
      .map((pr) => ({
        number: pr.number,
        url: pr.url,
        headBranch: pr.headRefName,
        baseBranch: pr.baseRefName,
        title: pr.title,
        conflictFree: pr.mergeable !== 'CONFLICTING' && pr.mergeStateStatus !== 'DIRTY',
        ...(pr.updatedAt ? { updatedAt: pr.updatedAt } : {}),
      }));
  }

  async createChangeRequest(opts: {
    headBranch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<ForgeChangeRequest> {
    const res = await this.runner('gh', [
      'pr',
      'create',
      '-R',
      this.repoSlug,
      '--head',
      opts.headBranch,
      '--base',
      opts.baseBranch,
      '--title',
      opts.title,
      '--body',
      opts.body,
    ]);
    if (res.exitCode !== 0) {
      throw new DiffwikiError(`gh pr create failed: ${(res.stderr || res.stdout).trim()}`);
    }
    const urlLine = res.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /\/pull\/\d+\b/.test(l));
    if (urlLine) {
      const match = /\/pull\/(\d+)\b/.exec(urlLine);
      if (match) {
        return { number: Number.parseInt(match[1], 10), url: urlLine, conflictFree: true };
      }
    }
    const lookedUp = await this.findOpenChangeRequest({
      headBranch: opts.headBranch,
      baseBranch: opts.baseBranch,
    });
    if (!lookedUp) {
      throw new DiffwikiError(`gh pr create succeeded, failed to locate created pull request: ${res.stdout.trim()}`);
    }
    return lookedUp;
  }

  async updateChangeRequest(opts: { number: number; title?: string; body?: string }): Promise<void> {
    if (opts.title === undefined && opts.body === undefined) return;
    const args = ['pr', 'edit', String(opts.number), '-R', this.repoSlug];
    if (opts.title !== undefined) args.push('--title', opts.title);
    if (opts.body !== undefined) args.push('--body', opts.body);
    const res = await this.runner('gh', args);
    if (res.exitCode !== 0) {
      throw new DiffwikiError(`gh pr edit failed: ${(res.stderr || res.stdout).trim()}`);
    }
  }

  async squashMergeChangeRequest(opts: { number: number }): Promise<void> {
    const res = await this.runner('gh', ['pr', 'merge', String(opts.number), '-R', this.repoSlug, '--squash']);
    if (res.exitCode !== 0) {
      throw new DiffwikiError(`gh pr merge failed: ${(res.stderr || res.stdout).trim()}`);
    }
  }

  async closeChangeRequest(opts: { number: number; deleteBranch?: boolean }): Promise<void> {
    const args = ['pr', 'close', String(opts.number), '-R', this.repoSlug];
    if (opts.deleteBranch) args.push('--delete-branch');
    const res = await this.runner('gh', args);
    if (res.exitCode !== 0) {
      throw new DiffwikiError(`gh pr close failed: ${(res.stderr || res.stdout).trim()}`);
    }
  }

  async ensureFork(): Promise<{ remoteUrl: string; owner: string }> {
    const user = await this.resolveDefaultUser();
    if (!user) {
      throw new ForgeUnavailableError('GitHub (gh)', 'unable to determine authenticated GitHub user for fork');
    }
    const check = await this.runner('gh', ['api', `repos/${user}/${this.repo}`, '--jq', '.clone_url']);
    if (check.exitCode === 0 && check.stdout.trim()) {
      return { remoteUrl: check.stdout.trim(), owner: user };
    }
    const forked = await this.runner('gh', ['repo', 'fork', this.repoSlug, '--clone=false']);
    if (forked.exitCode !== 0) {
      throw new DiffwikiError(`gh repo fork failed: ${(forked.stderr || forked.stdout).trim()}`);
    }
    return { remoteUrl: `https://${this.host}/${user}/${this.repo}.git`, owner: user };
  }
}

export function parseGitHubRemote(input: string, ghHost = process.env.GH_HOST): ParsedGitHubRemote | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const allowedHosts = new Set(['github.com']);
  if (ghHost && ghHost.trim().length > 0) {
    allowedHosts.add(ghHost.trim().toLowerCase());
  }

  const shorthand = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(trimmed);
  if (shorthand && !trimmed.includes('..')) {
    const owner = shorthand[1];
    const repo = stripDotGit(shorthand[2]);
    if (isSafeSegment(owner) && isSafeSegment(repo)) {
      return {
        host: 'github.com',
        owner,
        repo,
        repoSlug: `${owner}/${repo}`,
        remoteUrl: `https://github.com/${owner}/${repo}.git`,
      };
    }
  }

  const httpsMatch = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+?)\/?$/i.exec(trimmed);
  if (httpsMatch) {
    const host = httpsMatch[1].toLowerCase();
    const owner = httpsMatch[2];
    const repo = stripDotGit(httpsMatch[3]);
    if (allowedHosts.has(host) && isSafeSegment(owner) && isSafeSegment(repo)) {
      return {
        host,
        owner,
        repo,
        repoSlug: formatRepoSlug(host, owner, repo),
        remoteUrl: `https://${host}/${owner}/${repo}.git`,
      };
    }
    return null;
  }

  const scpMatch = /^git@([^:]+):([^/]+)\/([^/]+?)\/?$/i.exec(trimmed);
  if (scpMatch) {
    const host = scpMatch[1].toLowerCase();
    const owner = scpMatch[2];
    const repo = stripDotGit(scpMatch[3]);
    if (allowedHosts.has(host) && isSafeSegment(owner) && isSafeSegment(repo)) {
      return {
        host,
        owner,
        repo,
        repoSlug: formatRepoSlug(host, owner, repo),
        remoteUrl: `git@${host}:${owner}/${repo}.git`,
      };
    }
    return null;
  }

  const sshMatch = /^ssh:\/\/git@([^/]+)\/([^/]+)\/([^/]+?)\/?$/i.exec(trimmed);
  if (sshMatch) {
    const host = sshMatch[1].toLowerCase();
    const owner = sshMatch[2];
    const repo = stripDotGit(sshMatch[3]);
    if (allowedHosts.has(host) && isSafeSegment(owner) && isSafeSegment(repo)) {
      return {
        host,
        owner,
        repo,
        repoSlug: formatRepoSlug(host, owner, repo),
        remoteUrl: `ssh://git@${host}/${owner}/${repo}.git`,
      };
    }
    return null;
  }

  return null;
}

export function resolveForge(remoteUrl: string, runner: CommandRunner = defaultCommandRunner): ForgeAdapter {
  const github = parseGitHubRemote(remoteUrl);
  if (github) {
    return new GitHubForge(github, runner);
  }
  throw new UnsupportedForgeError(remoteUrl);
}

export function tryResolveForge(remoteUrl: string, runner: CommandRunner = defaultCommandRunner): ForgeAdapter | null {
  const github = parseGitHubRemote(remoteUrl);
  return github ? new GitHubForge(github, runner) : null;
}

/**
 * Parse and validate a remote Git URL (HTTPS, SSH, `<host>/<owner>/<repo>`,
 * `<owner>/<repo>` shorthand, or test-only `file://` URL). Rejects shell
 * metacharacters, leading `-`, and traversal segments.
 */
export function parseGitUrl(input: string, opts?: ParseGitUrlOptions): ParsedGitUrl {
  const trimmed = input.trim();
  if (!trimmed || trimmed.startsWith('-') || /[\s\0`$|;&<>()]/.test(trimmed)) {
    throw new InvalidTargetError(input, 'expected a valid Git repository URL');
  }

  const allowFile = opts?.allowFileProtocol === true || process.env.DIFFWIKI_ALLOW_FILE_URLS === '1';

  // Test-only file:// URLs (e.g. file:///tmp/bare-repo.git)
  if (/^file:\/\//i.test(trimmed)) {
    if (!allowFile) {
      throw new InvalidTargetError(input, 'file:// Git URLs are disabled outside tests');
    }
    const cleaned = trimmed.replace(/\/+$/, '');
    const base = stripDotGit(cleaned.split('/').pop() ?? 'repo');
    if (!base || base === '.' || base === '..') {
      throw new InvalidTargetError(input, 'invalid file:// repository URL');
    }
    return {
      host: 'local',
      owner: 'local',
      repo: base,
      remoteUrl: cleaned,
      normalizedUrl: cleaned.replace(/\.git$/i, ''),
      isFileUrl: true,
    };
  }

  // SCP-like SSH: git@<host>:<owner>/<repo>(.git)
  const scp = /^git@([A-Za-z0-9.-]+):([^/]+)\/([^/]+?)\/?$/i.exec(trimmed);
  if (scp) {
    const host = scp[1].toLowerCase();
    const owner = scp[2];
    const repo = stripDotGit(scp[3]);
    assertSafeRepoParts(input, host, owner, repo);
    return buildParsedUrl(host, owner, repo, `git@${host}:${owner}/${repo}.git`);
  }

  // ssh://git@<host>/<owner>/<repo>(.git)
  const ssh = /^ssh:\/\/git@([A-Za-z0-9.-]+)\/([^/]+)\/([^/]+?)\/?$/i.exec(trimmed);
  if (ssh) {
    const host = ssh[1].toLowerCase();
    const owner = ssh[2];
    const repo = stripDotGit(ssh[3]);
    assertSafeRepoParts(input, host, owner, repo);
    return buildParsedUrl(host, owner, repo, `ssh://git@${host}/${owner}/${repo}.git`);
  }

  // https://<host>/<owner>/<repo>(.git)(/tree/<ref>/<subpath> | /<subpath>)?
  const https = /^https:\/\/([A-Za-z0-9.-]+)\/([^/]+)\/([^/]+?)(?:\/(.*))?$/i.exec(trimmed);
  if (https) {
    const host = https[1].toLowerCase();
    const owner = https[2];
    const repo = stripDotGit(https[3]);
    assertSafeRepoParts(input, host, owner, repo);
    const subPath = extractOptionalSubPath(input, https[4]);
    return buildParsedUrl(host, owner, repo, `https://${host}/${owner}/${repo}.git`, subPath);
  }

  // Host-prefixed path: <host>/<owner>/<repo>[/<subpath>] (host must contain '.')
  const hostPath = /^([A-Za-z0-9-]+\.[A-Za-z0-9.-]+)\/([^/]+)\/([^/]+?)(?:\/(.*))?$/.exec(trimmed);
  if (hostPath) {
    const host = hostPath[1].toLowerCase();
    const owner = hostPath[2];
    const repo = stripDotGit(hostPath[3]);
    assertSafeRepoParts(input, host, owner, repo);
    const subPath = extractOptionalSubPath(input, hostPath[4]);
    return buildParsedUrl(host, owner, repo, `https://${host}/${owner}/${repo}.git`, subPath);
  }

  // Bare GitHub shorthand: <owner>/<repo>
  const shorthand = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(trimmed);
  if (shorthand && !trimmed.includes('..') && !shorthand[1].includes('.')) {
    const owner = shorthand[1];
    const repo = stripDotGit(shorthand[2]);
    assertSafeRepoParts(input, 'github.com', owner, repo);
    return buildParsedUrl('github.com', owner, repo, `https://github.com/${owner}/${repo}.git`);
  }

  throw new InvalidTargetError(
    input,
    'expected https://<host>/<owner>/<repo>, git@<host>:<owner>/<repo>, or <owner>/<repo>',
  );
}

/** Normalize a remote URL into a canonical host/owner/repo form for lookup/dedupe. */
export function normalizeGitRemoteUrl(url: string): string {
  const trimmed = url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  const gh = parseGitHubRemote(trimmed);
  if (gh) return `https://${gh.host}/${gh.owner}/${gh.repo}`.toLowerCase();
  const scp = /^git@([^:]+):(.+)$/i.exec(trimmed);
  if (scp) return `https://${scp[1]}/${scp[2]}`.toLowerCase();
  const ssh = /^ssh:\/\/git@([^/]+)\/(.+)$/i.exec(trimmed);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`.toLowerCase();
  return trimmed.toLowerCase();
}

// helpers ---------------------------------------------------------------------

function stripDotGit(segment: string): string {
  return segment.replace(/\.git$/i, '');
}

function isSafeSegment(segment: string): boolean {
  return segment.length > 0 && segment !== '.' && segment !== '..' && /^[A-Za-z0-9_.-]+$/.test(segment);
}

function formatRepoSlug(host: string, owner: string, repo: string): string {
  return host === 'github.com' ? `${owner}/${repo}` : `${host}/${owner}/${repo}`;
}

function assertSafeRepoParts(raw: string, host: string, owner: string, repo: string): void {
  if (!host.includes('.') || host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    throw new InvalidTargetError(raw, 'invalid Git host');
  }
  if (!isSafeSegment(owner) || !isSafeSegment(repo)) {
    throw new InvalidTargetError(raw, 'invalid repository owner or name');
  }
}

function extractOptionalSubPath(raw: string, tail?: string): string | undefined {
  if (!tail) return undefined;
  const cleaned = tail.replace(/^\/+|\/+$/g, '');
  if (!cleaned) return undefined;
  let rel = cleaned;
  // Support GitHub/GitLab web URLs like /tree/<branch>/<subpath> or /-/tree/<branch>/<subpath>
  const treeMatch = /^(?:-\/)?tree\/[^/]+\/(.+)$/.exec(cleaned);
  if (treeMatch) rel = treeMatch[1];
  else if (/^(?:-\/)?tree\/[^/]+$/.test(cleaned)) return undefined;
  const parts = rel.split('/').filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..' || p.startsWith('.'))) {
    throw new InvalidTargetError(raw, 'invalid repository subpath');
  }
  return parts.length > 0 ? parts.join('/') : undefined;
}

function buildParsedUrl(host: string, owner: string, repo: string, remoteUrl: string, subPath?: string): ParsedGitUrl {
  const ghHost = process.env.GH_HOST?.trim().toLowerCase();
  const forge: ForgeKind | undefined =
    host === 'github.com' || (ghHost && host === ghHost) ? 'github' : host === 'gitlab.com' ? 'gitlab' : undefined;
  return {
    host,
    owner,
    repo,
    remoteUrl,
    normalizedUrl: `https://${host}/${owner}/${repo}`.toLowerCase(),
    ...(subPath ? { subPath } : {}),
    ...(forge ? { forge } : {}),
  };
}
