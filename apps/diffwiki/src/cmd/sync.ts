import { Option, type Command } from 'commander';
import {
  allWikisSyncStatus,
  DiffwikiError,
  linkWiki,
  pullAllWikis,
  pullWiki,
  pushAllWikis,
  pushLearningTopic,
  pushWiki,
  resolveDefaultWiki,
  syncAllWikis,
  SyncConflictError,
  syncWiki,
  wikiSyncStatus,
  type RebasePreference,
  type SyncStatusResult,
} from 'diffwiki-core';
import { collect, withErrors } from '../runtime';

// types -----------------------------------------------------------------------

interface LinkCliOpts {
  wiki?: string;
  user?: string;
  force?: boolean;
  json?: boolean;
}

interface PullCliOpts {
  wiki?: string;
  prefer: RebasePreference;
  autostash: boolean;
  continue?: boolean;
  abort?: boolean;
  json?: boolean;
}

interface PushCliOpts {
  wiki?: string;
  pr?: boolean;
  learning?: string;
  session?: string;
  source?: 'local' | 'remote';
  path: string[];
  includeDrafts?: boolean;
  merge?: boolean;
  prefer: RebasePreference;
  message?: string;
  title?: string;
  body?: string;
  json?: boolean;
}

interface SyncCliOpts extends PushCliOpts {
  autostash: boolean;
}

interface StatusCliOpts {
  wiki?: string;
  fetch?: boolean;
  json?: boolean;
}

// api -------------------------------------------------------------------------

export function registerSyncCommands(program: Command): void {
  program
    .command('link')
    .description('Link a remembered wiki to a remote GitHub repository')
    .argument('<repo>', 'GitHub repository URL or <owner>/<repo> shorthand')
    .option('-w, --wiki <slug>', 'wiki slug (default: cwd wiki or defaultWiki)')
    .option('--user <username>', 'branch username for user/<username>')
    .option('-f, --force', 'replace an existing origin remote URL')
    .option('--json', 'output link summary as JSON')
    .action(withErrors((repo: string, opts: LinkCliOpts) => linkAction(repo, opts)));

  program
    .command('pull')
    .description('Pull updates for all remembered remote wikis (or one wiki with -w)')
    .option('-w, --wiki <slug>', 'target a single wiki instead of all remote wikis')
    .addOption(
      new Option('--prefer <side>', 'conflict preference during rebase')
        .choices(['remote', 'local', 'manual'])
        .default('remote'),
    )
    .option('--autostash', 'stash dirty files before rebasing (default)')
    .option('--no-autostash', 'skip auto-stashing dirty files before rebasing')
    .option('--continue', 'continue an in-progress rebase after resolving conflicts')
    .option('--abort', 'abort an in-progress rebase and restore pre-pull state')
    .option('--json', 'output pull summary as JSON')
    .action(withErrors((opts: PullCliOpts) => pullAction(opts)));

  program
    .command('push')
    .description('Sync personal drafts to origin/user/<username> (no PR by default), or push a rolling learning PR')
    .option('-w, --wiki <slug>', 'target a single wiki (rejects read-only wikis with WikiReadOnlyError)')
    .option('--pr', 'opt-in: open or update a pull request from user/<username> -> main')
    .option('--learning <topic>', 'push into a topic-isolated rolling learning/<topic> pull request')
    .option('--session <id>', 'Diffwiki-Session commit trailer for --learning pushes')
    .addOption(new Option('--source <source>', 'Diffwiki-Source commit trailer').choices(['local', 'remote']))
    .option('--path <relpath>', 'relative file or article directory to include in --learning push', collect, [])
    .option('--include-drafts', 'stage and push status: draft articles when --pr is enabled')
    .option('--merge', 'squash-merge the pull request into main when conflict-free (implies --pr)')
    .addOption(
      new Option('--prefer <side>', 'conflict preference when rebasing onto origin/main')
        .choices(['remote', 'local', 'manual'])
        .default('remote'),
    )
    .option('-m, --message <msg>', 'commit message for staged local changes')
    .option('--title <title>', 'pull request title (creates or updates the open PR)')
    .option('--body <body>', 'pull request description body (creates or updates the open PR)')
    .option('--json', 'output push summary as JSON')
    .action(withErrors((opts: PushCliOpts) => pushAction(opts)));

  program
    .command('sync')
    .description('Pull all remote wikis and push personal drafts to origin/user/<username> (no PR by default)')
    .option('-w, --wiki <slug>', 'target a single wiki instead of all remote wikis')
    .option('--pr', 'opt-in: open or update a pull request from user/<username> -> main')
    .addOption(
      new Option('--prefer <side>', 'conflict preference during rebase')
        .choices(['remote', 'local', 'manual'])
        .default('remote'),
    )
    .option('--autostash', 'stash dirty files before rebasing (default)')
    .option('--no-autostash', 'skip auto-stashing dirty files before rebasing')
    .option('--include-drafts', 'stage and push status: draft articles when --pr is enabled')
    .option('--merge', 'squash-merge the pull request into main when conflict-free (implies --pr)')
    .option('-m, --message <msg>', 'commit message for staged local changes')
    .option('--title <title>', 'pull request title (creates or updates the open PR)')
    .option('--body <body>', 'pull request description body (creates or updates the open PR)')
    .option('--json', 'output sync summary as JSON')
    .action(withErrors((opts: SyncCliOpts) => syncAction(opts)));

  program
    .command('status')
    .description('Show Git sync status for all remembered wikis (or one wiki with -w)')
    .option('-w, --wiki <slug>', 'target a single wiki')
    .option('--fetch', 'fetch origin before computing ahead/behind counts')
    .option('--json', 'output sync status as JSON')
    .action(withErrors((opts: StatusCliOpts) => syncStatusAction(opts)));
}

// helpers ---------------------------------------------------------------------

const MAX_EXCLUDED_DRAFTS_SHOWN = 5;

async function linkAction(repo: string, opts: LinkCliOpts): Promise<void> {
  const result = await linkWiki(opts.wiki, {
    repo,
    user: opts.user,
    force: opts.force,
  });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`Linked wiki "${result.wiki}" -> ${result.remoteUrl} on branch ${result.branch}`);
  if (result.movedLocalWork) {
    console.log(`Preserved existing local work on ${result.branch}.`);
  }
}

async function pullAction(opts: PullCliOpts): Promise<void> {
  if (opts.continue && opts.abort) {
    throw new DiffwikiError('pass either --continue or --abort, not both');
  }
  const pullOpts = {
    prefer: opts.prefer,
    autostash: opts.autostash,
    continueRebase: opts.continue,
    abortRebase: opts.abort,
  };
  try {
    if (opts.wiki) {
      const result = await pullWiki(opts.wiki, pullOpts);
      printSinglePullResult(result, Boolean(opts.abort), Boolean(opts.json));
      return;
    }
    const batch = await pullAllWikis(pullOpts);
    printBatchSyncResult({ pulled: batch.pulled, skipped: batch.skipped, errors: batch.errors }, batch, opts.json);
  } catch (error) {
    emitSyncConflictIfJson(error, opts.json, { rebased: false });
    throw error;
  }
}

async function pushAction(opts: PushCliOpts): Promise<void> {
  if (opts.learning) {
    const entry = await resolveDefaultWiki(opts.wiki);
    const result = await pushLearningTopic(entry.slug, {
      topic: opts.learning,
      paths: opts.path.length > 0 ? opts.path : undefined,
      message: opts.message ?? `docs(${opts.learning}): update topic learnings`,
      title: opts.title,
      body: opts.body,
      sessionId: opts.session,
      source: opts.source ?? 'local',
    });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (result.prUrl) {
      const action = result.prCreated ? 'Created learning PR' : 'Updated learning PR';
      console.log(`${action} #${result.prNumber} on ${result.branch}: ${result.prUrl}`);
    } else if (result.pushed) {
      console.log(`Pushed ${result.branch} for "${result.wiki}".`);
    } else {
      console.log(`Nothing new to push on ${result.branch} for "${result.wiki}".`);
    }
    return;
  }

  const pushOpts = {
    openPr: opts.pr,
    includeDrafts: opts.includeDrafts,
    merge: opts.merge,
    prefer: opts.prefer,
    message: opts.message,
    title: opts.title,
    body: opts.body,
  };
  try {
    if (opts.wiki) {
      const result = await pushWiki(opts.wiki, pushOpts);
      printSinglePushResult(result, Boolean(opts.json));
      return;
    }
    const batch = await pushAllWikis(pushOpts);
    printBatchSyncResult({ pushed: batch.pushed, skipped: batch.skipped, errors: batch.errors }, batch, opts.json);
  } catch (error) {
    emitSyncConflictIfJson(error, opts.json, { pushed: false, merged: false });
    throw error;
  }
}

async function syncAction(opts: SyncCliOpts): Promise<void> {
  const syncOpts = {
    openPr: opts.pr,
    prefer: opts.prefer,
    autostash: opts.autostash,
    includeDrafts: opts.includeDrafts,
    merge: opts.merge,
    message: opts.message,
    title: opts.title,
    body: opts.body,
  };
  try {
    if (opts.wiki) {
      const result = await syncWiki(opts.wiki, syncOpts);
      printSingleSyncResult(result, Boolean(opts.json));
      return;
    }
    const batch = await syncAllWikis(syncOpts);
    printBatchSyncResult(batch, batch, opts.json);
  } catch (error) {
    emitSyncConflictIfJson(error, opts.json, { rebased: false, pushed: false, merged: false });
    throw error;
  }
}

function printSinglePullResult(result: Awaited<ReturnType<typeof pullWiki>>, aborted: boolean, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (aborted) {
    console.log(`Aborted rebase on ${result.wiki} (${result.branch}).`);
  } else if (result.readOnly) {
    console.log(`Pulled read-only wiki "${result.wiki}" (${result.updated ? 'updated' : 'up to date'}).`);
  } else if (result.rebased) {
    console.log(`Pulled ${result.baseRef} and rebased "${result.wiki}" (${result.branch}).`);
  } else {
    console.log(`"${result.wiki}" (${result.branch}) is up to date with ${result.baseRef}.`);
  }
}

function printSinglePushResult(result: Awaited<ReturnType<typeof pushWiki>>, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.prUrl) {
    const action = result.prCreated ? 'Created PR' : 'Joined open PR';
    console.log(`${action} #${result.prNumber} for "${result.wiki}": ${result.prUrl}`);
    if (result.merged) console.log(`Merged PR #${result.prNumber} into main and synced ${result.branch}.`);
  } else if (result.pushed) {
    console.log(
      `Synced personal branch ${result.branch} for "${result.wiki}" (no PR opened; use \`diffwiki draft publish\` to publish individual pages).`,
    );
  } else {
    console.log(`Nothing new to push for "${result.wiki}" on ${result.branch}.`);
  }
  if (result.excludedDrafts.length > 0) printExcludedDrafts(result.excludedDrafts);
}

function printSingleSyncResult(result: Awaited<ReturnType<typeof syncWiki>>, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.pull.rebased || result.pull.updated) {
    console.log(`Pulled "${result.wiki}" (${result.pull.branch}).`);
  }
  if (result.skippedPushReason) {
    console.log(`Skipped push for "${result.wiki}" (${result.skippedPushReason}).`);
    return;
  }
  if (result.push) printSinglePushResult(result.push, false);
}

function printBatchSyncResult(
  summary: {
    pulled?: Array<{ wiki: string; branch: string; readOnly: boolean }>;
    pushed?: Array<{ wiki: string; branch: string; prUrl?: string }>;
    skipped: Array<{ wiki: string; reason: string }>;
    errors: Array<{ wiki: string; error: string }>;
  },
  rawPayload: unknown,
  asJson?: boolean,
): void {
  if (asJson) {
    console.log(JSON.stringify(rawPayload, null, 2));
  } else {
    for (const r of summary.pulled ?? []) {
      console.log(`✓ pulled "${r.wiki}" (${r.branch}${r.readOnly ? ', read-only' : ''})`);
    }
    for (const r of summary.pushed ?? []) {
      console.log(`✓ pushed "${r.wiki}" (${r.branch}${r.prUrl ? ` -> ${r.prUrl}` : ''})`);
    }
    for (const s of summary.skipped) console.log(`- skipped "${s.wiki}" (${s.reason})`);
    for (const e of summary.errors) console.error(`✖ "${e.wiki}": ${e.error}`);
  }
  if (summary.errors.length > 0) process.exitCode = 1;
}

function emitSyncConflictIfJson(error: unknown, asJson: boolean | undefined, flags: Record<string, boolean>): void {
  if (!(error instanceof SyncConflictError) || !asJson) return;
  console.log(
    JSON.stringify(
      {
        ...flags,
        conflicts: error.conflicts,
        error: error.name,
        recovery: ['diffwiki pull --continue', 'diffwiki pull --abort'],
      },
      null,
      2,
    ),
  );
}

function printExcludedDrafts(drafts: string[]): void {
  const hint = drafts.length > MAX_EXCLUDED_DRAFTS_SHOWN ? ' (--json for full list, --include-drafts to push)' : '';
  console.log(`Excluded ${drafts.length} draft article(s)${hint}:`);
  for (const rel of drafts.slice(0, MAX_EXCLUDED_DRAFTS_SHOWN)) {
    console.log(`  - ${rel}`);
  }
  if (drafts.length > MAX_EXCLUDED_DRAFTS_SHOWN) {
    console.log(`  ... and ${drafts.length - MAX_EXCLUDED_DRAFTS_SHOWN} more`);
  }
}

function printSingleStatus(result: SyncStatusResult): void {
  const perm = result.writable ? 'writable' : 'read-only';
  if (!result.linked) {
    console.log(`${result.wiki} [${perm}]: local-only (${result.repoRoot})`);
    if (result.draftFiles.length > 0) console.log(`  Drafts: ${result.draftFiles.length}`);
    return;
  }
  console.log(`${result.wiki} [${perm}]: ${result.remoteUrl}`);
  console.log(
    `  Branch: ${result.branch} (ahead ${result.ahead}, behind ${result.behind} vs origin/${result.baseBranch ?? 'main'})`,
  );
  console.log(`  Dirty:  ${result.dirtyFiles.length} file(s)  Drafts: ${result.draftFiles.length} file(s)`);
  if (result.openPr) {
    const state = result.openPr.conflictFree ? 'mergeable' : 'conflicting';
    console.log(`  Open PR: #${result.openPr.number} (${state}) ${result.openPr.url}`);
  }
  printLearningAndOverlaps(result);
  if (result.rebaseInProgress) {
    console.log(
      `  Rebase in progress (${result.conflicts.length} conflict(s)) — run \`diffwiki pull -w ${result.wiki} --continue\` or \`--abort\`.`,
    );
  }
}

function printLearningAndOverlaps(result: SyncStatusResult): void {
  if (result.learningPrs && result.learningPrs.length > 0) {
    console.log(`  Learning PRs: ${result.learningPrs.length}`);
    for (const pr of result.learningPrs) {
      const ref = pr.prNumber ? `#${pr.prNumber}` : pr.branch;
      console.log(`    - ${pr.topic} (${ref}): ${pr.changedSlugs.join(', ') || 'no diffs'}`);
    }
  }
  if (result.overlaps && result.overlaps.length > 0) {
    console.log('  Overlap warnings:');
    for (const o of result.overlaps) {
      console.log(`    ! ${o.slug}: modified on ${o.branches.join(', ')}`);
    }
  }
}

async function syncStatusAction(opts: StatusCliOpts): Promise<void> {
  if (opts.wiki) {
    const result = await wikiSyncStatus(opts.wiki, { fetch: opts.fetch });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    printSingleStatus(result);
    return;
  }

  const results = await allWikisSyncStatus({ fetch: opts.fetch });
  if (opts.json) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  if (results.length === 0) {
    console.log('No wikis registered.');
    return;
  }
  for (const r of results) {
    printSingleStatus(r);
  }
}
