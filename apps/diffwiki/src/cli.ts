import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { Command, Option } from 'commander';
import {
  addExternalCollection,
  addTags,
  collectionGitStatus,
  createArticle,
  createCollection,
  createMetaRecord,
  initMeta,
  reindexMeta,
  findCollection,
  parseFrontmatter,
  CollectionNotFoundError,
  DiffwikiError,
  SyncConflictError,
  detectHomeVersionStatus,
  doctor,
  getConfigValue,
  initRepoWiki,
  installPlugin,
  linkHome,
  lintCollections,
  listCollections,
  listAvailablePlugins,
  listPlugins,
  listSearchModes,
  loadSearchProvider,
  pullHome,
  pushHome,
  syncHome,
  syncStatus,
  search,
  registerPlugin,
  removeArticle,
  removeCollection,
  removePlugin,
  repairPlugins,
  removeTags,
  seedTemplates,
  refreshTemplates,
  refreshSkills,
  resolveTargetVersion,
  runMigrations,
  listTemplates,
  readContextCollections,
  setContextCollections,
  resolveDefaultSearchMode,
  resolveCwdCollection,
  resolveEditorCommand,
  resolveEditTarget,
  setConfigValue,
  setTags,
  updateArticle,
  type Article,
  type Audience,
  type Diagnostic,
  type DiagnosticLevel,
  type PublishStatus,
  type QueryOptions,
  type RebasePreference,
  type MetaKind,
  type MetaResult,
  type TemplateCategory,
} from 'diffwiki-core';
import { version } from './version';
import { collect, splitTags, withErrors } from './runtime';
import {
  openBrowser,
  isAlive,
  startUi,
  stopUi,
  waitForServer,
  childExited,
  inspectUiServer,
  reconcileUiServer,
} from './ui-server';
import { bundledSkillsDir, detectShims, runUpdate, type UpdateReport } from './update';
import { runExport } from './exporter';
import { runPreview } from './preview';

// types -----------------------------------------------------------------------

interface ArticleMetaOpts {
  title?: string;
  body?: string;
  tag: string[];
  audience?: Audience;
  status?: PublishStatus;
}

interface LinkCliOpts {
  user?: string;
  force?: boolean;
  json?: boolean;
}

interface PullCliOpts {
  prefer: RebasePreference;
  autostash: boolean;
  continue?: boolean;
  abort?: boolean;
  json?: boolean;
}

interface PushCliOpts {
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
  fetch?: boolean;
  json?: boolean;
}

// api -------------------------------------------------------------------------

/** Build a fresh command tree. A new instance per call keeps e2e runs isolated. */
export function createProgram(): Command {
  const program = new Command();
  program
    .name('diffwiki')
    .description('A git-based knowledge base')
    .version(version)
    .showHelpAfterError()
    .option('-v, --verbose', 'verbose logging (sets the log level to debug)')
    .option('--log <level>', 'log level: trace|debug|info|warning|error|fatal');

  // NOTE: these flags are actually applied by configureCliLogging() (in bin.ts),
  // which reads process.argv at startup so logs are configured before any action
  // runs. They are declared here so --help lists them and Commander accepts them.

  // No subcommand: show help and exit 0 (a bare invocation is not an error).
  program.action(() => {
    program.outputHelp();
  });

  // ── collection ────────────────────────────────────────────────────────────
  const collection = program.command('collection').description('Manage collections (containers)');

  collection.command('list').description('List all collections').action(withErrors(listCollectionsAction));

  collection
    .command('create')
    .description('Create a new global collection')
    .argument('<name>', 'collection name')
    .option('--hidden', 'create as a hidden system collection (audience: system)')
    .action(withErrors((name: string, opts: { hidden?: boolean }) => createCollectionAction(name, opts)));

  collection
    .command('remove')
    .description(
      'Remove an empty global collection (or --force if articles remain), or unregister a repo/external collection',
    )
    .argument('<name>', 'collection name')
    .option('-f, --force', 'delete a non-empty global collection and its articles')
    .option('--json', 'output removed collection entry as JSON')
    .action(
      withErrors((name: string, opts: { force?: boolean; json?: boolean }) => removeCollectionAction(name, opts)),
    );

  collection
    .command('add')
    .description('Add the current git repo as an external collection (docs dir, no diffwiki.yaml)')
    .option('-d, --docs <dir>', 'content dir relative to repo root', 'docs')
    .action(withErrors((opts: { docs: string }) => addExternalAction(opts)));

  collection
    .command('init')
    .description('Initialize an in-repo wiki and register it globally')
    .option('-c, --collection <name>', 'collection name (default: repo name)')
    .option('-p, --path <path>', 'wiki path within the repo (default: wiki)')
    .action(withErrors((opts: { collection?: string; path?: string }) => initAction(opts)));

  collection
    .command('edit')
    .description('Open a collection in your editor — GUI not required')
    .argument('[name]', 'collection (default: the current repo collection)')
    .option('--editor <cmd>', 'editor command (overrides config `editor`, $VISUAL, $EDITOR)')
    .action(withErrors((name: string | undefined, opts: { editor?: string }) => editAction(name, opts.editor)));

  // ── sync (top-level link / pull / push) ───────────────────────────────────
  program
    .command('link')
    .description('Link the global wiki home (~/.diffwiki) to a remote GitHub repository')
    .argument('<repo>', 'GitHub repository URL or <owner>/<repo> shorthand')
    .option('--user <username>', 'branch username for user/<username>')
    .option('-f, --force', 'replace an existing origin remote URL')
    .option('--json', 'output link summary as JSON')
    .action(withErrors((repo: string, opts: LinkCliOpts) => linkAction(repo, opts)));

  program
    .command('pull')
    .description('Fetch origin/main and rebase local user/<username> onto it')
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
    .description('Commit non-draft updates, push origin/user/<username>, and create or join an open pull request')
    .option('--include-drafts', 'stage and push status: draft articles too')
    .option('--merge', 'squash-merge the pull request into main when conflict-free')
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
    .description('Pull origin/main onto user/<username>, then push non-draft updates and create or join an open PR')
    .addOption(
      new Option('--prefer <side>', 'conflict preference during rebase')
        .choices(['remote', 'local', 'manual'])
        .default('remote'),
    )
    .option('--autostash', 'stash dirty files before rebasing (default)')
    .option('--no-autostash', 'skip auto-stashing dirty files before rebasing')
    .option('--include-drafts', 'stage and push status: draft articles too')
    .option('--merge', 'squash-merge the pull request into main when conflict-free')
    .option('-m, --message <msg>', 'commit message for staged local changes')
    .option('--title <title>', 'pull request title (creates or updates the open PR)')
    .option('--body <body>', 'pull request description body (creates or updates the open PR)')
    .option('--json', 'output sync summary as JSON')
    .action(withErrors((opts: SyncCliOpts) => syncAction(opts)));

  program
    .command('status')
    .description('Show global wiki sync status (remote, branch, ahead/behind, dirty/draft files, and open PR)')
    .option('--fetch', 'fetch origin before computing ahead/behind counts')
    .option('--json', 'output sync status as JSON')
    .action(withErrors((opts: StatusCliOpts) => syncStatusAction(opts)));

  // ── article ───────────────────────────────────────────────────────────────
  const article = program.command('article').description('Manage articles (documents)');

  article
    .command('create')
    .description('Add an article to a collection')
    .argument('<target>', '"[collection:]title"')
    .option('-b, --body <markdown>', 'article body (default: a "# <title>" heading)')
    .option('-t, --tag <tag>', 'tag (repeatable, comma-separated)', collect, [])
    .addOption(
      new Option('--audience <audience>', 'visibility (default: public)').choices(['public', 'private', 'system']),
    )
    .addOption(
      new Option('--status <status>', 'publish status (default: published)').choices([
        'draft',
        'published',
        'deprecated',
      ]),
    )
    .action(withErrors((target: string, opts: ArticleMetaOpts) => createArticleAction(target, opts)));

  article
    .command('update')
    .description("Update an article's display title, body, tags, audience, and/or status")
    .argument('<target>', '"collection:slug"')
    .option('--title <title>', 'set the display title without renaming the file')
    .option('-b, --body <markdown>', 'replace the article body')
    .option('-t, --tag <tag>', 'replace all tags (repeatable, comma-separated)', collect, [])
    .addOption(new Option('--audience <audience>', 'set visibility').choices(['public', 'private', 'system']))
    .addOption(new Option('--status <status>', 'set publish status').choices(['draft', 'published', 'deprecated']))
    .action(withErrors((target: string, opts: ArticleMetaOpts) => updateArticleAction(target, opts)));

  article
    .command('remove')
    .description('Delete an article')
    .argument('<target>', '"[collection:]slug"')
    .action(withErrors((target: string) => removeArticleAction(target)));

  article
    .command('edit')
    .description('Open an article in your editor — GUI not required')
    .argument('<target>', '"collection:slug"')
    .option('--editor <cmd>', 'editor command (overrides config `editor`, $VISUAL, $EDITOR)')
    .action(withErrors((target: string, opts: { editor?: string }) => editAction(target, opts.editor)));

  // ── tags ──────────────────────────────────────────────────────────────────
  const tags = program.command('tags').description("Manage an article's tags");

  const registerTagsSub = (
    name: string,
    description: string,
    fn: (target: string, tags: string[]) => Promise<Article>,
  ): void => {
    tags
      .command(name)
      .description(description)
      .argument('<target>', '"collection:slug"')
      .argument('<tags>', 'comma-separated tags')
      .action(withErrors((target: string, tagList: string) => tagsAction(fn, target, tagList)));
  };
  registerTagsSub('add', "Add to an article's tags", addTags);
  registerTagsSub('remove', "Remove from an article's tags", removeTags);
  registerTagsSub('set', "Replace an article's tags", setTags);

  // ── search ────────────────────────────────────────────────────────────────
  const searchCmd = program.command('search').description('Search articles and manage the index');

  searchCmd
    .command('query')
    .alias('q')
    .description('Search articles via the resolved search engine (native fallback if none)')
    .option('--engine <name>', 'search engine/plugin (default: config defaultSearch, else native)')
    .option('-c, --collection <names>', 'limit to a collection (comma-separated for a set)')
    .option('-t, --type <type>', 'search type (engine-defined, e.g. keyword|semantic|hybrid)')
    // Pre-expanded query variants (repeatable). Lets an upstream LLM/agent do the
    // query expansion and hand the engine typed sub-queries directly, e.g.
    //   diffwiki search q "add a cli subcommand" \
    //     --lex "commander subcommand" --vec "how to add a CLI verb" --hyde "..."
    .option('--lex <query>', 'BM25 keyword variant (repeatable)', collect, [])
    .option('--vec <query>', 'semantic variant — a natural-language question (repeatable)', collect, [])
    .option('--hyde <query>', 'hypothetical-answer passage variant (repeatable)', collect, [])
    .argument('[term]', 'search term (used as ranking intent when variants are given)', '')
    .action(
      withErrors(
        (
          term: string,
          opts: { engine?: string; collection?: string; type?: string; lex: string[]; vec: string[]; hyde: string[] },
        ) => queryAction(term, opts),
      ),
    );

  searchCmd
    .command('index')
    .description('Rebuild the search index via the active plugin')
    .option('--embed', 'also build vector embeddings (may download models on first run)')
    .action(withErrors((opts: { embed?: boolean }) => indexAction(opts)));

  // ── plugin (unchanged) ──────────────────────────────────────────────────────
  const plugin = program.command('plugin').description('Manage search plugins');

  plugin
    .command('install')
    .description('Install a search plugin from an npm spec and provision it (setup)')
    .argument('<spec>', 'npm package spec (name, name@version, or path)')
    .option('--no-setup', 'skip the end-to-end setup after install')
    .option('--no-default', 'do not make this the default search engine')
    .option('--prefetch-models', 'pre-download models during setup (heavy)')
    .action(
      withErrors((spec: string, opts: { setup: boolean; default: boolean; prefetchModels?: boolean }) =>
        pluginInstallAction(spec, opts),
      ),
    );

  plugin
    .command('register')
    .description('Register an existing executable as a search plugin')
    .argument('<name>', 'plugin name')
    .requiredOption('--command <cmd...>', 'command argv to spawn the plugin (e.g. node /abs/adapter.js)')
    .action(withErrors((name: string, opts: { command: string[] }) => pluginRegisterAction(name, opts)));

  plugin
    .command('list')
    .description('List installed and available search plugins')
    .action(withErrors(pluginListAction));

  plugin
    .command('remove')
    .description('Remove a search plugin')
    .argument('<name>', 'plugin name')
    .action(withErrors((name: string) => pluginRemoveAction(name)));

  // ── site ──────────────────────────────────────────────────────────────────
  const site = program.command('site').description('Build and preview the published site');

  site
    .command('export')
    .description('Generate a static site (deployable to GitHub Pages)')
    .requiredOption('-o, --out <dir>', 'output directory')
    .option('-b, --base <path>', 'base URL path (e.g. /my-repo/ for GitHub Pages)', '/')
    .option('-f, --filter <globs>', 'only export collections matching these globs (comma-separated)')
    .option('-e, --exclude <globs>', 'exclude collections matching these globs (comma-separated)')
    .option('--project [dir]', 'build only the repo project from its diffwiki.yaml (default: cwd)')
    .action(
      withErrors((opts: { out: string; base: string; filter?: string; exclude?: string; project?: string | boolean }) =>
        exportAction(opts),
      ),
    );

  site
    .command('preview')
    .description('Preview the site from the repo diffwiki.yaml (ignores global collections)')
    .option('-p, --port <port>', 'port to serve on', '4321')
    .action(withErrors((opts: { port: string }) => previewAction(opts)));

  // ── ui ────────────────────────────────────────────────────────────────────
  const ui = program.command('ui').description('Run the local diffwiki app server');

  ui.command('up')
    .description('Start the diffwiki UI (runs the matching published diffwiki-app)')
    .option('-p, --port <port>', 'port to serve on', '4321')
    .action(withErrors((opts: { port: string }) => upAction(opts)));

  ui.command('down')
    .description('Stop the running diffwiki UI')
    .action(withErrors(downAction, { guardHome: false }));

  ui.command('status')
    .description('Show whether the diffwiki UI is running')
    .option('--json', 'output UI status as JSON')
    .action(withErrors((opts: { json?: boolean }) => statusAction(opts), { guardHome: false }));

  ui.command('open')
    .description('Open the diffwiki UI in the browser (starting it if needed)')
    .option('-p, --port <port>', 'port to serve on', '4321')
    .action(withErrors((opts: { port: string }) => openAction(opts)));

  // ── context ───────────────────────────────────────────────────────────────
  const context = program
    .command('context')
    .description('Manage recall/search context (diffwiki.yaml → context.collections)');
  context
    .command('show')
    .description('Print the current recall-context collections')
    .action(withErrors(contextShowAction));
  context
    .command('set')
    .description('Replace the recall-context collections')
    .argument('<names>', 'comma-separated collection names')
    .action(withErrors((names: string) => contextSetAction(names)));
  context
    .command('add')
    .description('Add collections to the recall context')
    .argument('<names>', 'comma-separated collection names')
    .action(withErrors((names: string) => contextAddAction(names)));
  context
    .command('remove')
    .description('Remove collections from the recall context')
    .argument('<names>', 'comma-separated collection names')
    .action(withErrors((names: string) => contextRemoveAction(names)));

  // ── meta & templates ──────────────────────────────────────────────────────
  const meta = program.command('meta').description('Capture raw sources beside collection and article paths');
  meta
    .command('init')
    .description('Create missing source manifests for existing articles')
    .argument('[collection]', 'limit to one registered collection')
    .option('--json', 'output paths and diagnostics as JSON')
    .action(withErrors(metaInitAction));
  meta
    .command('new')
    .description('Create a source-record template for a collection or exact article filename')
    .argument('<target>', 'collection or collection:relative-file.md')
    .addOption(
      new Option('--template <kind>', 'source template')
        .choices(['history', 'external-source-extract', 'dream-learning'])
        .makeOptionMandatory(),
    )
    .option('--json', 'output the record and index paths as JSON')
    .action(withErrors(metaNewAction));
  meta
    .command('reindex')
    .description('Refresh generated source listings from current metadata files')
    .argument('[collection]', 'limit to one metadata collection')
    .option('--json', 'output paths and diagnostics as JSON')
    .action(
      withErrors(async (name: string | undefined, opts: { json?: boolean }) =>
        reportMeta(await reindexMeta(name), opts),
      ),
    );

  const templates = program.command('templates').description('Manage authoring templates (~/.diffwiki/templates)');
  templates
    .command('init')
    .description('Seed ~/.diffwiki/templates from the bundled templates (never overwrites your own)')
    .action(withErrors(templatesInitAction));
  templates
    .command('refresh')
    .description('Refresh unmodified bundled templates while preserving user customizations')
    .option('--dry-run', 'preview template changes without writing')
    .option('-f, --force', 'overwrite user-customized templates with bundled defaults')
    .option('--json', 'output refresh result as JSON')
    .action(withErrors((opts: { dryRun?: boolean; force?: boolean; json?: boolean }) => templatesRefreshAction(opts)));
  templates
    .command('list')
    .description('List templates with their shape + purpose (read from each template’s frontmatter)')
    .addOption(
      new Option('--category <category>', 'template category').choices(['article', 'meta', 'all']).default('article'),
    )
    .option('--json', 'output as JSON')
    .action(withErrors((opts: { json?: boolean; category?: TemplateCategory | 'all' }) => templatesListAction(opts)));

  const config = program.command('config').description('Read and write diffwiki config');

  config
    .command('set')
    .description('Set a config value (e.g. defaultCollection, or defaultSearch <engine[:type]>)')
    .argument('<key>', 'config key')
    .argument('<value>', 'config value')
    .action(withErrors((key: string, value: string) => configSetAction(key, value)));

  config
    .command('get')
    .description('Read a config value')
    .argument('<key>', 'config key')
    .action(withErrors((key: string) => configGetAction(key)));

  // ── update & migrate ──────────────────────────────────────────────────────
  program
    .command('update')
    .description(
      'Upgrade the diffwiki CLI, run pending migrations, restart stale UI servers, and refresh templates/skills',
    )
    .option(
      '--check',
      'inspect version, migrations, UI server, shims, templates, and skills without modifying anything',
    )
    .option('--skip-install', 'skip package installation and run only post-upgrade tasks')
    .option('--migrate-only', 'run only pending home migration scripts')
    .option('--version <ver>', 'target package version or dist-tag (default: latest)', 'latest')
    .option('--dry-run', 'preview update actions without modifying files or processes')
    .option('--no-ui-restart', 'stop stale UI servers without restarting them')
    .option('--no-templates', 'skip refreshing bundled authoring templates')
    .option('--no-skills', 'skip refreshing installed dw-* skills')
    .option('--force-templates', 'overwrite user-customized templates with bundled defaults')
    .option('--force-skills', 'overwrite user-customized files inside installed dw-* skills')
    .option('--json', 'output update report as JSON')
    .action(
      withErrors(
        (opts: {
          check?: boolean;
          skipInstall?: boolean;
          migrateOnly?: boolean;
          version?: string;
          dryRun?: boolean;
          uiRestart: boolean;
          templates: boolean;
          skills: boolean;
          forceTemplates?: boolean;
          forceSkills?: boolean;
          json?: boolean;
        }) => updateAction(opts),
        { guardHome: false },
      ),
    );

  program
    .command('migrate')
    .description('Run pending one-way home migration scripts for the current CLI version')
    .option('--target <dir>', 'optional target path override forwarded to migration scripts')
    .option('--dry-run', 'preview pending migration scripts without modifying disk')
    .option('--json', 'output migration report as JSON')
    .action(
      withErrors((opts: { target?: string; dryRun?: boolean; json?: boolean }) => migrateAction(opts), {
        guardHome: false,
      }),
    );

  // ── doctor (unchanged, top-level) ───────────────────────────────────────────
  program
    .command('doctor')
    .description('Diagnose configuration, home version, UI server, shims, templates, skills, and plugins')
    .option('--fix', 'repair plugins, restart stale UI servers, and refresh unmodified templates and skills')
    .option('--json', 'output diagnostics as JSON')
    .action(withErrors((opts: { fix?: boolean; json?: boolean }) => doctorAction(opts), { guardHome: false }));

  // ── lint ──────────────────────────────────────────────────────────────────
  program
    .command('lint')
    .description('Lint articles against the template shapes (frontmatter, budgets, references)')
    .option('-c, --collections <scope>', 'current | all | comma-separated names', 'current')
    .action(withErrors((opts: { collections: string }) => lintAction(opts)));

  return program;
}

// helpers ---------------------------------------------------------------------

const icon = (level: DiagnosticLevel): string => (level === 'ok' ? '✓' : level === 'warn' ? '!' : '✖');

async function listCollectionsAction(): Promise<void> {
  const collections = await listCollections();
  if (collections.length === 0) {
    console.log('No collections yet. Create one with: diffwiki collection create <name>');
    return;
  }
  for (const c of collections) {
    const status = await collectionGitStatus(c);
    const branch = status?.branch ? `\t(${status.branch})` : '';
    console.log(`${c.name}\t[${c.type}]\t${c.path}${branch}`);
  }
}

async function addExternalAction(opts: { docs: string }): Promise<void> {
  const entry = await addExternalCollection({ cwd: process.cwd(), docsDir: opts.docs });
  const status = await collectionGitStatus(entry);
  const branch = status?.branch ? ` (${status.branch})` : '';
  console.log(`Added "${entry.name}"${branch} → ${entry.path}`);
  console.log('Registered globally — discoverable via: diffwiki collection list');
}

async function createCollectionAction(name: string, opts: { hidden?: boolean }): Promise<void> {
  const entry = await createCollection(name, opts.hidden ? { audience: 'system' } : undefined);
  console.log(`Created ${entry.audience === 'system' ? 'hidden ' : ''}collection "${entry.name}" at ${entry.path}`);
}

async function removeCollectionAction(name: string, opts: { force?: boolean; json?: boolean }): Promise<void> {
  const entry = await removeCollection(name, { requireEmpty: !opts.force });
  if (opts.json) {
    console.log(JSON.stringify(entry, null, 2));
    return;
  }
  if (entry.type === 'global') {
    console.log(`Removed global collection "${entry.name}" (${entry.path})`);
  } else {
    console.log(`Unregistered ${entry.type} collection "${entry.name}" (files kept at ${entry.path})`);
  }
}

async function linkAction(repo: string, opts: LinkCliOpts): Promise<void> {
  const result = await linkHome({
    repo,
    user: opts.user,
    force: opts.force,
  });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`Linked ${result.home} → ${result.remoteUrl} on branch ${result.branch}`);
  if (result.movedLocalWork) {
    console.log(`Preserved existing local work on ${result.branch}.`);
  }
}

async function pullAction(opts: PullCliOpts): Promise<void> {
  if (opts.continue && opts.abort) {
    throw new DiffwikiError('pass either --continue or --abort, not both');
  }
  try {
    const result = await pullHome({
      prefer: opts.prefer,
      autostash: opts.autostash,
      continueRebase: opts.continue,
      abortRebase: opts.abort,
    });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (opts.abort) {
      console.log(`Aborted rebase on ${result.branch}.`);
    } else if (result.rebased) {
      console.log(`Pulled ${result.baseRef} and rebased ${result.branch}.`);
    } else {
      console.log(`${result.branch} is up to date with ${result.baseRef}.`);
    }
  } catch (error) {
    if (error instanceof SyncConflictError && opts.json) {
      console.log(
        JSON.stringify(
          {
            rebased: false,
            conflicts: error.conflicts,
            error: error.name,
            recovery: ['diffwiki pull --continue', 'diffwiki pull --abort'],
          },
          null,
          2,
        ),
      );
    }
    throw error;
  }
}

async function pushAction(opts: PushCliOpts): Promise<void> {
  try {
    const result = await pushHome({
      includeDrafts: opts.includeDrafts,
      merge: opts.merge,
      prefer: opts.prefer,
      message: opts.message,
      title: opts.title,
      body: opts.body,
    });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (result.prUrl) {
      const action = result.prCreated ? 'Created PR' : 'Joined open PR';
      console.log(`${action} #${result.prNumber}: ${result.prUrl}`);
      if (result.merged) {
        console.log(`Merged PR #${result.prNumber} into main and synced ${result.branch}.`);
      }
    } else {
      console.log(`Nothing new to push on ${result.branch} (in sync with origin/main).`);
    }
    if (result.excludedDrafts.length > 0) {
      printExcludedDrafts(result.excludedDrafts);
    }
  } catch (error) {
    if (error instanceof SyncConflictError && opts.json) {
      console.log(
        JSON.stringify(
          {
            pushed: false,
            merged: false,
            conflicts: error.conflicts,
            error: error.name,
            recovery: ['diffwiki pull --continue', 'diffwiki pull --abort'],
          },
          null,
          2,
        ),
      );
    }
    throw error;
  }
}

async function syncAction(opts: SyncCliOpts): Promise<void> {
  try {
    const result = await syncHome({
      prefer: opts.prefer,
      autostash: opts.autostash,
      includeDrafts: opts.includeDrafts,
      merge: opts.merge,
      message: opts.message,
      title: opts.title,
      body: opts.body,
    });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (result.pull.rebased) {
      console.log(`Pulled ${result.pull.baseRef} and rebased ${result.pull.branch}.`);
    }
    if (result.push.prUrl) {
      const action = result.push.prCreated ? 'Created PR' : 'Joined open PR';
      console.log(`${action} #${result.push.prNumber}: ${result.push.prUrl}`);
      if (result.push.merged) {
        console.log(`Merged PR #${result.push.prNumber} into main and synced ${result.push.branch}.`);
      }
    } else {
      console.log(`${result.push.branch} is in sync with origin/main.`);
    }
    if (result.push.excludedDrafts.length > 0) {
      printExcludedDrafts(result.push.excludedDrafts);
    }
  } catch (error) {
    if (error instanceof SyncConflictError && opts.json) {
      console.log(
        JSON.stringify(
          {
            rebased: false,
            pushed: false,
            merged: false,
            conflicts: error.conflicts,
            error: error.name,
            recovery: ['diffwiki pull --continue', 'diffwiki pull --abort'],
          },
          null,
          2,
        ),
      );
    }
    throw error;
  }
}

const MAX_EXCLUDED_DRAFTS_SHOWN = 5;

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

async function syncStatusAction(opts: StatusCliOpts): Promise<void> {
  const result = await syncStatus({ fetch: opts.fetch });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (!result.linked) {
    console.log(`Not linked (${result.home}). Run: diffwiki link <owner/repo>`);
    if (result.draftFiles.length > 0) {
      console.log(`Drafts: ${result.draftFiles.length}`);
    }
    return;
  }
  console.log(`Remote: ${result.remoteUrl}`);
  console.log(`Branch: ${result.branch} (ahead ${result.ahead}, behind ${result.behind} vs origin/main)`);
  console.log(`Dirty:  ${result.dirtyFiles.length} file(s)`);
  console.log(`Drafts: ${result.draftFiles.length} file(s)`);
  if (result.openPr) {
    const state = result.openPr.conflictFree ? 'mergeable' : 'conflicting';
    console.log(`Open PR: #${result.openPr.number} (${state}) ${result.openPr.url}`);
  } else {
    console.log('Open PR: none');
  }
  if (result.rebaseInProgress) {
    console.log(
      `Rebase in progress (${result.conflicts.length} conflict(s)) — run \`diffwiki pull --continue\` or \`diffwiki pull --abort\`.`,
    );
  }
}

async function createArticleAction(target: string, opts: ArticleMetaOpts): Promise<void> {
  const article = await createArticle({
    target,
    tags: splitTags(opts.tag),
    body: opts.body,
    audience: opts.audience,
    status: opts.status,
  });
  console.log(article.path);
}

async function updateArticleAction(target: string, opts: ArticleMetaOpts): Promise<void> {
  const tagList = splitTags(opts.tag);
  const hasMeta = opts.audience !== undefined || opts.status !== undefined;
  if (opts.title === undefined && opts.body === undefined && tagList.length === 0 && !hasMeta) {
    console.error('Nothing to update — pass --title, -b/--body, -t/--tag, --audience, and/or --status.');
    process.exitCode = 1;
    return;
  }
  const article = await updateArticle(target, {
    title: opts.title,
    body: opts.body,
    ...(tagList.length ? { tags: tagList } : {}),
    audience: opts.audience,
    status: opts.status,
  });
  console.log(`Updated ${article.path}`);
}

async function removeArticleAction(target: string): Promise<void> {
  const removed = await removeArticle(target);
  console.log(`Removed ${removed}`);
}

async function tagsAction(
  fn: (target: string, tags: string[]) => Promise<Article>,
  target: string,
  tags: string,
): Promise<void> {
  const article = await fn(target, splitTags([tags]));
  console.log(`${article.path} → tags: ${article.tags.join(', ') || '(none)'}`);
}

async function indexAction(opts: { embed?: boolean }): Promise<void> {
  // Index the engine the user actually searches with (config.defaultSearch),
  // not just the first enabled plugin — otherwise a no-index engine registered
  // ahead of the real one (e.g. ripgrep before qmd) would swallow the reindex.
  const { engine } = await resolveDefaultSearchMode();
  const provider = await loadSearchProvider(engine);
  if (!provider) {
    const installable = (await listSearchModes()).filter((m) => m.plugin !== 'native');
    console.log(
      installable.length > 0
        ? `No index-backed plugin active. Available modes: ${installable.map((m) => `${m.plugin}·${m.type}`).join(', ')}`
        : 'No search plugin installed — using native search (nothing to index). Install one with: diffwiki plugin install <spec>',
    );
    return;
  }
  const indexed = await provider.reindex(await listCollections(), { embed: !!opts.embed });
  console.log(`Indexed ${indexed} document(s).`);
}

async function queryAction(
  term: string,
  opts: { engine?: string; collection?: string; type?: string; lex?: string[]; vec?: string[]; hyde?: string[] },
): Promise<void> {
  const names = opts.collection
    ? opts.collection
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;
  const expansions = [
    ...(opts.lex ?? []).map((query) => ({ type: 'lex' as const, query })),
    ...(opts.vec ?? []).map((query) => ({ type: 'vec' as const, query })),
    ...(opts.hyde ?? []).map((query) => ({ type: 'hyde' as const, query })),
  ];
  const queryOpts: QueryOptions = {
    engine: opts.engine,
    collection: names && names.length === 1 ? names[0] : names,
    type: opts.type,
    ...(expansions.length > 0 ? { expansions } : {}),
  };
  const outcome = await search(term, queryOpts);
  const hits = outcome.hits;
  console.log(`${hits.length} result(s)`);
  for (const hit of hits) {
    const score = typeof hit.score === 'number' ? hit.score.toFixed(3) : '-';
    const line = `${score}\t${hit.collection}\t${hit.title}\t${hit.path}`;
    console.log(hit.snippet ? `${line}\t${hit.snippet}` : line);
  }
  if (outcome.error) {
    console.error(`⚠ engine "${outcome.engine}" failed: ${outcome.error} — used native (${hits.length} results)`);
  }
}

async function pluginInstallAction(
  spec: string,
  opts: { setup: boolean; default: boolean; prefetchModels?: boolean },
): Promise<void> {
  const { record, setup, defaulted } = await installPlugin(spec, {
    setup: opts.setup,
    setDefault: opts.default,
    prefetchModels: opts.prefetchModels,
  });
  console.log(`Installed "${record.name}"${record.version ? ` v${record.version}` : ''}`);
  if (!opts.setup) {
    console.log('Skipped setup (--no-setup) — run: diffwiki search index');
  } else if (setup && !setup.ready) {
    const reason = setup.steps.find((s) => !s.ok)?.message ?? 'setup did not complete';
    console.log(`⚠ Not ready: ${reason}`);
    console.log('  → run: diffwiki doctor');
  }
  if (defaulted) {
    console.log(
      `Set "${record.name}" as the default search engine (change: diffwiki config set defaultSearch <engine[:type]>)`,
    );
  }
}

async function pluginRegisterAction(name: string, opts: { command: string[] }): Promise<void> {
  const record = await registerPlugin(name, opts.command);
  console.log(`Registered "${record.name}" → ${record.command.join(' ')}`);
}

async function pluginListAction(): Promise<void> {
  const installed = await listPlugins();
  const installedNames = new Set(installed.map((p) => p.name));

  console.log('Installed:');
  if (installed.length === 0) {
    console.log('  (none)');
  } else {
    for (const p of installed) {
      console.log(
        `  ${p.name}\t${p.kind}\t${p.version ?? '-'}\tenabled=${p.enabled}\tmanaged=${!!p.managed}\tspawnable=${p.spawnable}`,
      );
    }
  }

  const available = listAvailablePlugins().filter((k) => !installedNames.has(k.name));
  if (available.length > 0) {
    console.log('\nAvailable (install with: diffwiki plugin install <name>):');
    for (const k of available) {
      console.log(`  ${k.name}\t[${k.kind}]\t${k.description}`);
      console.log(`    requires ${k.requires ?? 'nothing'}`);
    }
  }
}

async function pluginRemoveAction(name: string): Promise<void> {
  await removePlugin(name);
  console.log(`Removed "${name}"`);
}

async function initAction(opts: { collection?: string; path?: string }): Promise<void> {
  const entry = await initRepoWiki({
    cwd: process.cwd(),
    collection: opts.collection,
    wikiPath: opts.path,
  });
  console.log(`Initialized repo wiki "${entry.name}" at ${entry.path}`);
  console.log('Registered globally — discoverable via: diffwiki collection list');
}

async function exportAction(opts: {
  out: string;
  base: string;
  filter?: string;
  exclude?: string;
  project?: string | boolean;
}): Promise<void> {
  await runExport({
    out: opts.out,
    base: opts.base,
    filter: opts.filter,
    exclude: opts.exclude,
    project: opts.project,
  });
}

async function configSetAction(key: string, value: string): Promise<void> {
  await setConfigValue(key, value);
  console.log(`Set ${key} = ${value}`);
}

async function configGetAction(key: string): Promise<void> {
  const value = await getConfigValue(key);
  console.log(value ?? '(unset)');
}

async function doctorAction(opts: { fix?: boolean; json?: boolean }): Promise<void> {
  if (opts.fix) {
    await applyDoctorFixes(Boolean(opts.json));
  }

  const { uiInspection, shims, extraDiagnostics } = await collectRuntimeDiagnostics();
  const diagnostics = await doctor({
    bundledTemplatesDir: bundledTemplatesDir(),
    bundledSkillsDir: bundledSkillsDir(),
    cliVersion: version,
    extraDiagnostics,
  });

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: !diagnostics.some((d) => d.level === 'error'),
          cliVersion: version,
          diagnostics,
          ui: uiInspection,
          shims,
        },
        null,
        2,
      ),
    );
  } else {
    for (const d of diagnostics) {
      console.log(`${icon(d.level)} ${d.message}`);
    }
  }
  if (diagnostics.some((d) => d.level === 'error')) {
    process.exitCode = 1;
  }
}

async function applyDoctorFixes(quiet: boolean): Promise<void> {
  const versionStatus = await detectHomeVersionStatus({ targetVersion: resolveTargetVersion(version) });
  if (versionStatus.state !== 'current' && versionStatus.state !== 'fresh') {
    if (!quiet) {
      const cmd = versionStatus.state === 'migration-required' ? 'diffwiki migrate' : 'diffwiki update';
      console.log(`! Skipping --fix mutations while home is ${versionStatus.state}; run \`${cmd}\` first.\n`);
    }
    return;
  }

  if (!quiet) console.log('Repairing plugins, UI server, and bundled assets…');
  const repairs = await repairPlugins();
  if (!quiet) printPluginRepairs(repairs);
  const uiFix = await reconcileUiServer({ restart: true });
  if (!quiet) printUiFixResult(uiFix);
  await refreshTemplates(bundledTemplatesDir(), { cliVersion: version });
  await refreshSkills(bundledSkillsDir(), { cliVersion: version });
  if (!quiet) console.log('');
}

function printPluginRepairs(repairs: Awaited<ReturnType<typeof repairPlugins>>): void {
  for (const r of repairs) {
    for (const step of r.setup.steps) {
      console.log(
        `${icon(step.ok ? 'ok' : 'warn')} ${r.name} · ${step.step}${step.message ? ` — ${step.message}` : ''}`,
      );
    }
  }
}

function printUiFixResult(uiFix: Awaited<ReturnType<typeof reconcileUiServer>>): void {
  if (uiFix.action === 'restarted' || uiFix.action === 'cleared-dead') {
    console.log(`✓ ui · ${uiFix.action}`);
  } else if (uiFix.error) {
    console.log(`✖ ui · ${uiFix.error}`);
  }
}

async function collectRuntimeDiagnostics(): Promise<{
  uiInspection: Awaited<ReturnType<typeof inspectUiServer>>;
  shims: Awaited<ReturnType<typeof detectShims>>;
  extraDiagnostics: Diagnostic[];
}> {
  const extraDiagnostics: Diagnostic[] = [];
  const uiInspection = await inspectUiServer();
  if (uiInspection.status === 'current' && uiInspection.state) {
    extraDiagnostics.push({
      level: 'ok',
      message: `UI server running at ${uiInspection.state.url} (pid ${uiInspection.state.pid}, v${uiInspection.health?.version ?? uiInspection.state.version ?? version})`,
    });
  } else if (uiInspection.status !== 'stopped') {
    extraDiagnostics.push({
      level: 'warn',
      message: `UI server ${uiInspection.status}: ${uiInspection.reasons.join('; ')} — run: diffwiki update --skip-install`,
    });
  }

  const shims = await detectShims();
  if (shims.conflicts.length > 1) {
    extraDiagnostics.push({
      level: 'warn',
      message: `multiple diffwiki binaries detected: ${shims.conflicts.map((s) => `${s.path} (${s.version ?? 'unknown'})`).join(', ')}`,
    });
  } else if (shims.activePath) {
    extraDiagnostics.push({
      level: 'ok',
      message: `CLI binary: ${shims.activePath} (${shims.installations[0]?.version ?? version})`,
    });
  }

  return { uiInspection, shims, extraDiagnostics };
}

async function updateAction(opts: {
  check?: boolean;
  skipInstall?: boolean;
  migrateOnly?: boolean;
  version?: string;
  dryRun?: boolean;
  uiRestart: boolean;
  templates: boolean;
  skills: boolean;
  forceTemplates?: boolean;
  forceSkills?: boolean;
  json?: boolean;
}): Promise<void> {
  const report = await runUpdate({
    check: opts.check,
    skipInstall: opts.skipInstall,
    migrateOnly: opts.migrateOnly,
    targetVersion: opts.version,
    dryRun: opts.dryRun,
    restartUi: opts.uiRestart,
    refreshTemplates: opts.templates,
    refreshSkills: opts.skills,
    forceTemplates: opts.forceTemplates,
    forceSkills: opts.forceSkills,
    bundledTemplatesDir: bundledTemplatesDir(),
    bundledSkillsDir: bundledSkillsDir(),
  });
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printUpdateReport(report);
  }
  if (report.ui && 'error' in report.ui && report.ui.error) {
    process.exitCode = 1;
  }
}

async function migrateAction(opts: { target?: string; dryRun?: boolean; json?: boolean }): Promise<void> {
  const result = await runMigrations({
    dryRun: opts.dryRun,
    targetVersion: resolveTargetVersion(version),
    options: opts.target ? { target: opts.target } : undefined,
  });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.status === 'up-to-date') {
    console.log(`Home is up to date (${result.toVersion}).`);
    return;
  }
  const verb = result.dryRun ? 'Planned' : 'Applied';
  console.log(`${verb} ${result.steps.length} migration(s) (${result.fromVersion ?? 'fresh'} → ${result.toVersion}):`);
  for (const step of result.steps) {
    console.log(`  ✓ ${step.id} (${step.fromVersion} → ${step.toVersion})${step.summary ? ` — ${step.summary}` : ''}`);
  }
  if (result.legacyPathsRetained.length > 0) {
    console.log(`Retained legacy path(s): ${result.legacyPathsRetained.join(', ')}`);
  }
}

function printUpdateReport(report: UpdateReport): void {
  console.log(`diffwiki update [${report.mode}] (v${report.cliVersion}) — home: ${report.home}`);
  if (report.install) {
    if (report.install.executed) {
      console.log(`  ✓ installed via ${report.install.method}${report.install.reshimmed ? ' + mise reshim' : ''}`);
    } else if (report.install.skippedReason) {
      console.log(`  ! install skipped (${report.install.skippedReason})`);
    }
  }
  if (report.migrations) {
    console.log(
      `  ✓ migrations: ${report.migrations.status} (${report.migrations.steps.length} step(s), ${report.migrations.fromVersion ?? 'fresh'} → ${report.migrations.toVersion})`,
    );
  }
  if (report.ui) {
    const action = 'action' in report.ui ? report.ui.action : report.ui.inspection.status;
    console.log(`  ✓ UI server: ${action}`);
  }
  if (report.templates) {
    console.log(
      `  ✓ templates: ${report.templates.seeded.length} seeded, ${report.templates.updated.length} updated, ${report.templates.keptCustom.length} custom kept`,
    );
  }
  if (report.skills && report.skills.dirs.length > 0) {
    console.log(
      `  ✓ skills: ${report.skills.seeded.length} seeded, ${report.skills.updated.length} updated, ${report.skills.keptCustom.length} custom kept`,
    );
  }
  for (const warning of report.warnings) {
    console.error(`! ${warning}`);
  }
}

/** The authoring templates bundled with the CLI: `dist/bin.js` → `../templates`. */
function bundledTemplatesDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
}

async function templatesInitAction(): Promise<void> {
  const { seeded, skipped, dir } = await seedTemplates(bundledTemplatesDir(), { cliVersion: version });
  console.log(`Templates → ${dir}`);
  if (seeded.length > 0) console.log(`  seeded: ${seeded.join(', ')}`);
  if (skipped.length > 0) console.log(`  kept existing (user overrides): ${skipped.join(', ')}`);
  if (seeded.length === 0 && skipped.length === 0) console.log('  (no bundled templates found)');
}

async function templatesRefreshAction(opts: { dryRun?: boolean; force?: boolean; json?: boolean }): Promise<void> {
  const result = await refreshTemplates(bundledTemplatesDir(), {
    dryRun: opts.dryRun,
    force: opts.force,
    cliVersion: version,
  });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const prefix = opts.dryRun ? '[dry-run] ' : '';
  console.log(`${prefix}Templates → ${result.dirs[0]}`);
  if (result.seeded.length > 0) console.log(`  seeded: ${result.seeded.join(', ')}`);
  if (result.updated.length > 0) console.log(`  updated: ${result.updated.join(', ')}`);
  if (result.keptCustom.length > 0) console.log(`  kept custom: ${result.keptCustom.join(', ')}`);
  if (result.seeded.length === 0 && result.updated.length === 0) console.log('  all bundled templates up to date');
}

async function templatesListAction(opts: { json?: boolean; category?: TemplateCategory | 'all' }): Promise<void> {
  const infos = await listTemplates(bundledTemplatesDir(), opts.category);
  if (infos.length === 0) {
    console.log('No templates found.');
    return;
  }
  if (opts.json) {
    console.log(JSON.stringify(infos, null, 2));
    return;
  }
  // Human table: shape, purpose, budget — read from each template's frontmatter.
  for (const t of infos) {
    const budget = t.budget ? `  [${t.budget[0]}–${t.budget[1]} tok]` : '';
    console.log(`${t.shape}\t${t.purpose}${budget}`);
  }
}

function reportMeta(result: MetaResult, opts: { json?: boolean }): void {
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`Metadata: ${result.created.length} mirrors created, ${result.kept.length} kept.`);
    for (const file of result.index_paths) console.log(file);
  }
  for (const warning of result.warnings) console.error(`! ${warning}`);
  for (const error of result.errors) console.error(`✖ ${error}`);
  if (result.errors.length) process.exitCode = 1;
}

async function metaInitAction(name: string | undefined, opts: { json?: boolean }): Promise<void> {
  const entries = name ? [await findCollection(name)] : await listCollections();
  if (entries.some((entry) => !entry)) throw new CollectionNotFoundError(name!);
  reportMeta(await initMeta(entries.filter((entry) => entry !== undefined)), opts);
}

async function metaNewAction(target: string, opts: { template: MetaKind; json?: boolean }): Promise<void> {
  const colon = target.indexOf(':');
  const name = colon < 0 ? target : target.slice(0, colon);
  const articlePath = colon < 0 ? undefined : target.slice(colon + 1);
  const entry = await findCollection(name);
  if (!entry) throw new CollectionNotFoundError(name);
  const template = (await listTemplates(bundledTemplatesDir(), 'meta')).find((item) => item.shape === opts.template);
  if (!template) throw new DiffwikiError(`Metadata template ${opts.template} not found. Run: diffwiki templates init`);
  try {
    const { body } = parseFrontmatter(await readFile(template.path, 'utf8'));
    const record = await createMetaRecord(entry, articlePath, opts.template, body.replace(/<!--[\s\S]*?-->/g, ''));
    console.log(opts.json ? JSON.stringify(record, null, 2) : record.path);
  } catch (err) {
    if (err instanceof DiffwikiError) throw err;
    throw new DiffwikiError(`Cannot capture ${target}: ${String(err)}`);
  }
}

const parseNames = (csv: string): string[] =>
  csv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** Warn (soft) about context names that aren't registered collections. */
async function warnUnknownCollections(names: string[]): Promise<void> {
  const known = new Set((await listCollections()).map((c) => c.name));
  const unknown = names.filter((n) => !known.has(n));
  if (unknown.length > 0) {
    console.error(`! not in your collections: ${unknown.join(', ')} (see: diffwiki collection list)`);
  }
}

function reportContext(collections: string[], file: string): void {
  console.log(`context.collections = [${collections.join(', ')}] → ${file}`);
}

async function contextShowAction(): Promise<void> {
  const cols = await readContextCollections(process.cwd());
  if (cols.length === 0) {
    console.log('No recall context set. Set one: diffwiki context set <a,b,c>');
    return;
  }
  for (const c of cols) console.log(c);
}

async function contextSetAction(names: string): Promise<void> {
  const cols = parseNames(names);
  const file = await setContextCollections(process.cwd(), cols);
  await warnUnknownCollections(cols);
  reportContext(cols, file);
}

async function contextAddAction(names: string): Promise<void> {
  const merged = await readContextCollections(process.cwd());
  for (const n of parseNames(names)) if (!merged.includes(n)) merged.push(n);
  const file = await setContextCollections(process.cwd(), merged);
  await warnUnknownCollections(merged);
  reportContext(merged, file);
}

async function contextRemoveAction(names: string): Promise<void> {
  const drop = new Set(parseNames(names));
  const kept = (await readContextCollections(process.cwd())).filter((c) => !drop.has(c));
  const file = await setContextCollections(process.cwd(), kept);
  reportContext(kept, file);
}

async function lintAction(opts: { collections: string }): Promise<void> {
  const result = await lintCollections(opts.collections);
  for (const file of result.files) {
    if (file.findings.length === 0) {
      console.log(`✓ ${file.path}`);
      continue;
    }
    for (const f of file.findings) {
      console.log(`${f.level === 'error' ? '✖' : '!'} ${file.path}: ${f.message}`);
    }
  }
  console.log(`\n${result.fileCount} file(s), ${result.errorCount} error(s), ${result.warnCount} warning(s)`);
  if (result.errorCount > 0) process.exitCode = 1;
}

/** A human-readable description of why a spawned child exited. */
function exitReason(child: ChildProcess): string {
  if (child.exitCode !== null) return `exit ${child.exitCode}`;
  if (child.signalCode !== null) return `signal ${child.signalCode}`;
  return 'unexpectedly';
}

async function upAction(opts: { port: string }): Promise<void> {
  const inspection = await inspectUiServer();
  if (inspection.status === 'current' && inspection.state) {
    console.log(
      `UI already running at ${inspection.state.url} (pid ${inspection.state.pid}, v${inspection.state.version ?? version})`,
    );
    return;
  }
  if (
    inspection.status === 'stale-version' ||
    inspection.status === 'stale-home' ||
    inspection.status === 'unreachable'
  ) {
    console.log(`Restarting stale UI (${inspection.reasons.join('; ')})…`);
    await stopUi();
  } else if (inspection.status === 'dead-pid') {
    await stopUi();
  }
  const { state, child } = await startUi(Number(opts.port));
  const ok = await waitForServer(state.url);
  const exited = await childExited(child, ok ? 2000 : 0);
  if (exited) {
    await stopUi();
    if (ok) {
      const held = await waitForServer(state.url, 1500);
      if (held) {
        console.error(`Port ${state.port} is already in use by another process — the diffwiki app could not bind.`);
        console.error(`Stop that process, or start the UI on a free port: \`diffwiki ui up --port <port>\`.`);
      } else {
        console.error(
          `The diffwiki app started serving on ${state.url} but exited again (${exitReason(child)}) — check \`diffwiki ui status\`.`,
        );
      }
    } else {
      console.error(
        `The diffwiki app exited (${exitReason(child)}) before it could serve ${state.url} — check \`diffwiki ui status\`.`,
      );
    }
    process.exitCode = 1;
    return;
  }
  if (ok) {
    console.log(`UI started at ${state.url} (pid ${state.pid}, v${state.version ?? version})`);
    return;
  }
  console.log(`Launched (pid ${state.pid}) but ${state.url} did not respond yet — check \`diffwiki ui status\``);
}

async function downAction(): Promise<void> {
  const stopped = await stopUi();
  console.log(stopped ? `Stopped UI (pid ${stopped.pid})` : 'UI is not running.');
}

async function statusAction(opts: { json?: boolean } = {}): Promise<void> {
  const inspection = await inspectUiServer();
  if (opts.json) {
    console.log(JSON.stringify(inspection, null, 2));
    return;
  }
  if (inspection.status === 'current' && inspection.state) {
    const ver = inspection.health?.version ?? inspection.state.version ?? 'unknown';
    console.log(
      `running · ${inspection.state.url} · pid ${inspection.state.pid} · v${ver} · since ${inspection.state.startedAt}`,
    );
  } else if (
    (inspection.status === 'stale-version' ||
      inspection.status === 'stale-home' ||
      inspection.status === 'unreachable') &&
    inspection.state
  ) {
    console.log(
      `stale (${inspection.status}) · ${inspection.state.url} · pid ${inspection.state.pid} · ${inspection.reasons.join('; ')}`,
    );
  } else {
    console.log('stopped');
  }
}

async function openAction(opts: { port: string }): Promise<void> {
  const inspection = await inspectUiServer();
  let state = inspection.state;
  if (inspection.status !== 'current' || !state || !isAlive(state.pid)) {
    if (inspection.status !== 'stopped') {
      await stopUi();
    }
    const started = await startUi(Number(opts.port));
    state = started.state;
    await waitForServer(state.url);
  }
  const coll = await resolveCwdCollection(process.cwd());
  const target = coll ? `${state.url}/${encodeURIComponent(coll.name)}` : state.url;
  openBrowser(target);
  console.log(`Opening ${target}`);
}

async function editAction(target: string | undefined, editorFlag?: string): Promise<void> {
  const argv = await resolveEditorCommand(editorFlag);
  if (!argv) {
    console.error(
      'No editor set. Configure one: diffwiki config set editor "<cmd>" — or set $EDITOR, or pass --editor.',
    );
    process.exitCode = 1;
    return;
  }
  const { path: dest, kind } = await resolveEditTarget(target, process.cwd());
  const [cmd, ...args] = argv;
  console.log(`Opening ${kind} ${dest} with ${argv.join(' ')}`);
  const code = await new Promise<number>((resolve) => {
    const child = spawn(cmd, [...args, dest], { stdio: 'inherit' });
    child.on('error', (err) => {
      console.error(`Could not launch editor "${cmd}": ${err.message}`);
      resolve(127);
    });
    child.on('exit', (c) => resolve(c ?? 0));
  });
  if (code !== 0) process.exitCode = code;
}

async function previewAction(opts: { port: string }): Promise<void> {
  await runPreview({ cwd: process.cwd(), port: Number(opts.port) });
}
