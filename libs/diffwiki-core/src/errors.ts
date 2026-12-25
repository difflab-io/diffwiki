// api -------------------------------------------------------------------------

/** Base class for all expected, user-facing diffwiki failures. */
export class DiffwikiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class WikiExistsError extends DiffwikiError {
  constructor(slug: string) {
    super(`wiki "${slug}" already exists`);
  }
}

export class WikiNotFoundError extends DiffwikiError {
  constructor(slug: string) {
    super(`wiki "${slug}" not found`);
  }
}

export class WikiAlreadyAddedError extends DiffwikiError {
  constructor(slug: string) {
    super(`this git source is already registered as wiki "${slug}"`);
  }
}

export class WikiSourceNotFoundError extends DiffwikiError {
  constructor(source: string) {
    super(`repository "${source}" has neither a diffwiki.yaml file nor a docs/ directory`);
  }
}

export class WikiReadOnlyError extends DiffwikiError {
  readonly slug: string;

  constructor(slug: string, action = 'edit') {
    super(`wiki "${slug}" is read-only (push permission on its remote repository is required to ${action})`);
    this.slug = slug;
  }
}

export class NoDefaultWikiError extends DiffwikiError {
  constructor() {
    super('no default wiki set (pass -w <slug> or run: diffwiki config set defaultWiki <slug>)');
  }
}

export class DirtyWikiCloneError extends DiffwikiError {
  readonly slug: string;

  constructor(slug: string, reason: string) {
    super(`refusing to delete managed clone for wiki "${slug}" (${reason}) — pass --force with --delete-clone`);
    this.slug = slug;
  }
}

export class ArticleNotFoundError extends DiffwikiError {
  constructor(target: string) {
    super(`article "${target}" not found`);
  }
}

export class InvalidTargetError extends DiffwikiError {
  constructor(target: string, expected: string) {
    super(`invalid target "${target}" — ${expected}`);
  }
}

export class WorktreeNotAllowedError extends DiffwikiError {
  constructor(root: string) {
    super(`refusing to add a linked worktree — add the source repository instead (${root})`);
  }
}

export class InvalidExportSelectionError extends DiffwikiError {
  constructor(problems: string[]) {
    super(`export aborted — ${problems.length} selection problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}

export class SyncNotLinkedError extends DiffwikiError {
  constructor(slug?: string) {
    super(
      slug
        ? `wiki "${slug}" has no remote repository configured (run: diffwiki link <owner/repo> -w ${slug})`
        : 'wiki has no remote repository configured (run: diffwiki link <owner/repo>)',
    );
  }
}

export class SyncRemoteExistsError extends DiffwikiError {
  constructor(existingUrl: string, requestedUrl: string) {
    super(`wiki is already linked to "${existingUrl}" — pass --force to relink to "${requestedUrl}"`);
  }
}

export class SyncConflictError extends DiffwikiError {
  readonly conflicts: string[];

  constructor(conflicts: string[], recovery = 'diffwiki pull --continue | diffwiki pull --abort') {
    const details =
      conflicts.length > 0
        ? `rebase stopped with ${conflicts.length} conflicted file(s):\n${conflicts.map((c) => `  - ${c}`).join('\n')}`
        : 'sync stopped due to unresolved merge conflicts';
    super(`${details}\nResolve conflicts, then run: ${recovery}`);
    this.conflicts = conflicts;
  }
}

export class UnsupportedForgeError extends DiffwikiError {
  constructor(repo: string) {
    super(
      `unsupported forge remote "${repo}" — only GitHub remotes (<owner>/<repo> or github.com URLs) are supported right now`,
    );
  }
}

export class ForgeUnavailableError extends DiffwikiError {
  constructor(forge: string, detail: string) {
    super(`${forge} CLI is unavailable or unauthenticated: ${detail}`);
  }
}

export class LegacyMigrationRequiredError extends DiffwikiError {
  readonly detectedVersion: string;
  readonly targetVersion: string;
  readonly pendingMigrations: string[];

  constructor(detectedVersion: string, targetVersion: string, pendingMigrations: string[]) {
    const list = pendingMigrations.length > 0 ? ` (${pendingMigrations.join(', ')})` : '';
    super(
      `diffwiki home at version ${detectedVersion} requires migration to ${targetVersion}${list}. Run \`diffwiki migrate\` or \`diffwiki update\`.`,
    );
    this.detectedVersion = detectedVersion;
    this.targetVersion = targetVersion;
    this.pendingMigrations = pendingMigrations;
  }
}

export class HomeVersionTooNewError extends DiffwikiError {
  readonly detectedVersion: string;
  readonly targetVersion: string;

  constructor(detectedVersion: string, targetVersion: string) {
    super(
      `diffwiki home version ${detectedVersion} is newer than this CLI (${targetVersion}). Upgrade with \`diffwiki update\`.`,
    );
    this.detectedVersion = detectedVersion;
    this.targetVersion = targetVersion;
  }
}

export class DraftConflictError extends DiffwikiError {
  readonly expectedSha: string;
  readonly actualSha: string;

  constructor(branch: string, expectedSha: string, actualSha: string) {
    super(
      `draft conflict on branch "${branch}": expected base SHA ${expectedSha.slice(0, 7)}, remote is now ${actualSha.slice(0, 7)}`,
    );
    this.expectedSha = expectedSha;
    this.actualSha = actualSha;
  }
}

export class AmbiguousDraftError extends DiffwikiError {
  readonly candidates: Array<{ branch: string; prNumber?: number; topic?: string }>;

  constructor(target: string, candidates: Array<{ branch: string; prNumber?: number; topic?: string }>) {
    const hints = candidates.map((c) => {
      if (c.prNumber !== undefined) return `--pr ${c.prNumber} (${c.branch})`;
      if (c.topic) return `--learning ${c.topic}`;
      return `--branch ${c.branch}`;
    });
    super(
      `draft "${target}" is unchanged on your personal branch but modified in open PR(s): ${hints.join(', ')}. Re-run with an explicit selector.`,
    );
    this.candidates = candidates;
  }
}
