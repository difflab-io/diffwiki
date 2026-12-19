import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, Option } from 'commander';
import {
  addTags,
  addWiki,
  allWikisSyncStatus,
  createArticle,
  createMetaRecord,
  detectHomeVersionStatus,
  DiffwikiError,
  doctor,
  findWiki,
  getConfigValue,
  initMeta,
  initWiki,
  installPlugin,
  linkWiki,
  lintWikis,
  listAvailablePlugins,
  listPlugins,
  listSearchModes,
  listTemplates,
  listWikis,
  loadSearchProvider,
  parseFrontmatter,
  pullAllWikis,
  pullWiki,
  pushAllWikis,
  pushWiki,
  readContext,
  refreshTemplates,
  refreshWiki,
  registerPlugin,
  reindexMeta,
  removeArticle,
  removePlugin,
  removeTags,
  removeWiki,
  repairPlugins,
  resolveCwdWiki,
  resolveDefaultSearchMode,
  resolveEditorCommand,
  resolveEditTarget,
  resolveTargetVersion,
  runMigrations,
  search,
  seedTemplates,
  setConfigValue,
  setContextWikis,
  setTags,
  syncAllWikis,
  SyncConflictError,
  syncWiki,
  updateArticle,
  wikiGitStatus,
  WikiNotFoundError,
  wikiSyncStatus,
  type Article,
  type Audience,
  type Diagnostic,
  type DiagnosticLevel,
  type MetaKind,
  type MetaResult,
  type PublishStatus,
  type QueryOptions,
  type RebasePreference,
  type SyncStatusResult,
  type TemplateCategory,
} from 'diffwiki-core';
import { runExport } from './exporter';
import { runPreview } from './preview';
import { collect, splitTags, withErrors } from './runtime';
import {
  childExited,
  inspectUiServer,
  isAlive,
  openBrowser,
  reconcileUiServer,
  startUi,
  stopUi,
  waitForServer,
} from './ui-server';
import { detectShims, runUpdate, updateInstalledSkills, type UpdateReport } from './update';
import { version } from './version';

// types -----------------------------------------------------------------------

interface AddWikiCliOpts {
  path?: string;
  name?: string;
  hidden?: boolean;
  json?: boolean;
}

interface InitWikiCliOpts {
  path?: string;
  name?: string;
  title?: string;
  json?: boolean;
}

interface RemoveWikiCliOpts {
  deleteClone?: boolean;
  force?: boolean;
  json?: boolean;
}

interface MigrateCliOpts {
  target?: string;
  dryRun?: boolean;
  json?: boolean;
}

interface ArticleMetaOpts {
  title?: string;
  body?: string;
  tag: string[];
  audience?: Audience;
  status?: PublishStatus;
}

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

  program.action(() => {
    program.outputHelp();
  });

  // ── top-level wiki commands ───────────────────────────────────────────────
  program
    .command('list')
    .description('List all remembered wikis')
    .option('--json', 'output remembered wikis as JSON')
    .action(withErrors((opts: { json?: boolean }) => listWikisAction(opts)));

  program
    .command('add')
    .description('Add a wiki from a local Git directory or remote Git URL')
    .argument('<target>', 'local directory path or Git URL (<url> or <owner>/<repo>)')
    .option('-p, --path <subdir>', 'subdirectory inside the Git repository')
    .option('-n, --name <slug>', 'explicit URL-safe wiki slug (no "." characters)')
    .option('--hidden', 'register as a hidden system wiki (audience: system)')
    .option('--json', 'output added wiki entry as JSON')
    .action(withErrors((target: string, opts: AddWikiCliOpts) => addWikiAction(target, opts)));

  program
    .command('init')
    .description('Initialize a single-path diffwiki.yaml in the current Git repository and register it')
    .option('-p, --path <dir>', 'wiki content directory relative to repo root', 'wiki')
    .option('-n, --name <slug>', 'explicit URL-safe wiki slug (default: repo name)')
    .option('--title <title>', 'optional display title written to diffwiki.yaml')
    .option('--json', 'output initialized wiki entry as JSON')
    .action(withErrors((opts: InitWikiCliOpts) => initWikiAction(opts)));

  program
    .command('remove')
    .description('Unregister a wiki (leaves disk files untouched unless --delete-clone is passed)')
    .argument('<slug>', 'wiki slug')
    .option('--delete-clone', 'delete the managed clone directory wikis/<slug>/repo (keeps meta/)')
    .option('-f, --force', 'allow --delete-clone even when the managed clone has dirty or unpushed changes')
    .option('--json', 'output removed wiki entry as JSON')
    .action(withErrors((slug: string, opts: RemoveWikiCliOpts) => removeWikiAction(slug, opts)));

  program
    .command('refresh')
    .description('Pull remote updates and refresh cached push permissions for one or all wikis')
    .argument('[slug]', 'wiki slug (default: all remembered wikis)')
    .option('--json', 'output refreshed wiki entries as JSON')
    .action(withErrors((slug: string | undefined, opts: { json?: boolean }) => refreshWikiAction(slug, opts)));

  program
    .command('edit')
    .description('Open a wiki or article in your editor (read-only wikis are rejected)')
    .argument('[target]', 'wiki slug or "wiki:slug" (default: cwd wiki or defaultWiki)')
    .option('--editor <cmd>', 'editor command (overrides config `editor`, $VISUAL, $EDITOR)')
    .action(withErrors((target: string | undefined, opts: { editor?: string }) => editAction(target, opts.editor)));

  // ── sync (top-level link / pull / push / sync / status) ───────────────────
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
    .description('Push writable remote wikis with local changes (or one wiki with -w)')
    .option('-w, --wiki <slug>', 'target a single wiki (rejects read-only wikis with WikiReadOnlyError)')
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
    .description('Pull all remote wikis and push writable wikis with changes (or one wiki with -w)')
    .option('-w, --wiki <slug>', 'target a single wiki instead of all remote wikis')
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
    .description('Show Git sync status for all remembered wikis (or one wiki with -w)')
    .option('-w, --wiki <slug>', 'target a single wiki')
    .option('--fetch', 'fetch origin before computing ahead/behind counts')
    .option('--json', 'output sync status as JSON')
    .action(withErrors((opts: StatusCliOpts) => syncStatusAction(opts)));

  // ── article ───────────────────────────────────────────────────────────────
  const article = program.command('article').description('Manage articles (documents)');

  article
    .command('create')
    .description('Add an article to a writable wiki')
    .argument('<target>', '"[wiki[/folder]:]title"')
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
    .argument('<target>', '"wiki[/folder]:slug"')
    .option('--title <title>', 'set the display title without renaming the file')
    .option('-b, --body <markdown>', 'replace the article body')
    .option('-t, --tag <tag>', 'replace all tags (repeatable, comma-separated)', collect, [])
    .addOption(new Option('--audience <audience>', 'set visibility').choices(['public', 'private', 'system']))
    .addOption(new Option('--status <status>', 'set publish status').choices(['draft', 'published', 'deprecated']))
    .action(withErrors((target: string, opts: ArticleMetaOpts) => updateArticleAction(target, opts)));

  article
    .command('remove')
    .description('Delete an article from a writable wiki')
    .argument('<target>', '"[wiki[/folder]:]slug"')
    .action(withErrors((target: string) => removeArticleAction(target)));

  article
    .command('edit')
    .description('Open an article in your editor — GUI not required')
    .argument('<target>', '"wiki:slug"')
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
      .argument('<target>', '"wiki[/folder]:slug"')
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
    .option('-w, --wiki <slugs>', 'limit to wiki slug(s) (comma-separated)')
    .option('--prefix <folder>', 'limit to articles under a relative folder path prefix')
    .option('-t, --type <type>', 'search type (engine-defined, e.g. keyword|semantic|hybrid)')
    .option('--lex <query>', 'BM25 keyword variant (repeatable)', collect, [])
    .option('--vec <query>', 'semantic variant — a natural-language question (repeatable)', collect, [])
    .option('--hyde <query>', 'hypothetical-answer passage variant (repeatable)', collect, [])
    .option('--json', 'output search results as JSON')
    .argument('[term]', 'search term (used as ranking intent when variants are given)', '')
    .action(
      withErrors(
        (
          term: string,
          opts: {
            engine?: string;
            wiki?: string;
            prefix?: string;
            type?: string;
            lex: string[];
            vec: string[];
            hyde: string[];
            json?: boolean;
          },
        ) => queryAction(term, opts),
      ),
    );

  searchCmd
    .command('index')
    .description('Rebuild the search index via the active plugin')
    .option('--embed', 'also build vector embeddings (may download models on first run)')
    .action(withErrors((opts: { embed?: boolean }) => indexAction(opts)));

  // ── plugin ────────────────────────────────────────────────────────────────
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
    .description('Generate a static site (exports only the default wiki unless -w, --all, or --project is passed)')
    .requiredOption('-o, --out <dir>', 'output directory')
    .option('-b, --base <path>', 'base URL path (e.g. /my-repo/ for GitHub Pages)', '/')
    .option('-w, --wiki <slugs>', 'export explicit wiki slug(s) (comma-separated)')
    .option('--all', 'export all remembered wikis')
    .option('-f, --filter <globs>', 'only export wikis matching these globs (comma-separated)')
    .option('-e, --exclude <globs>', 'exclude wikis matching these globs (comma-separated)')
    .option('--project [dir]', 'build only the repo project from its diffwiki.yaml (default: cwd)')
    .action(
      withErrors(
        (opts: {
          out: string;
          base: string;
          wiki?: string;
          all?: boolean;
          filter?: string;
          exclude?: string;
          project?: string | boolean;
        }) => exportAction(opts),
      ),
    );

  site
    .command('preview')
    .description('Preview the site from the repo diffwiki.yaml (or docs/)')
    .option('-p, --port <port>', 'port to serve on', '4321')
    .action(withErrors((opts: { port: string }) => previewAction(opts)));

  // ── ui ────────────────────────────────────────────────────────────────────
  const ui = program.command('ui').description('Run the local diffwiki app server');

  ui.command('up')
    .description('Start the diffwiki UI')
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
    .description('Manage recall/search context (diffwiki.yaml -> context.wikis)');
  context
    .command('show')
    .description('Print the current recall-context wikis and optional paths')
    .action(withErrors(contextShowAction));
  context
    .command('set')
    .description('Replace the recall-context wikis')
    .argument('<slugs>', 'comma-separated wiki slugs')
    .option('--paths <prefixes>', 'optional comma-separated folder path prefixes')
    .action(withErrors((slugs: string, opts: { paths?: string }) => contextSetAction(slugs, opts)));
  context
    .command('add')
    .description('Add wikis to the recall context')
    .argument('<slugs>', 'comma-separated wiki slugs')
    .action(withErrors((slugs: string) => contextAddAction(slugs)));
  context
    .command('remove')
    .description('Remove wikis from the recall context')
    .argument('<slugs>', 'comma-separated wiki slugs')
    .action(withErrors((slugs: string) => contextRemoveAction(slugs)));

  // ── meta & templates ──────────────────────────────────────────────────────
  const meta = program.command('meta').description('Capture raw sources beside wiki and article paths');
  meta
    .command('init')
    .description('Create missing source manifests for existing articles')
    .argument('[wiki]', 'limit to one remembered wiki')
    .option('--json', 'output paths and diagnostics as JSON')
    .action(withErrors(metaInitAction));
  meta
    .command('new')
    .description('Create a source-record template for a wiki or exact article filename')
    .argument('<target>', 'wiki or wiki:relative-file.md')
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
    .argument('[wiki]', 'limit to one wiki')
    .option('--json', 'output paths and diagnostics as JSON')
    .action(
      withErrors(async (slug: string | undefined, opts: { json?: boolean }) =>
        reportMeta(await reindexMeta(slug), opts),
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
    .description('List templates with their shape + purpose (read from each template frontmatter)')
    .addOption(
      new Option('--category <category>', 'template category').choices(['article', 'meta', 'all']).default('article'),
    )
    .option('--json', 'output as JSON')
    .action(withErrors((opts: { json?: boolean; category?: TemplateCategory | 'all' }) => templatesListAction(opts)));

  const config = program.command('config').description('Read and write diffwiki config');

  config
    .command('set')
    .description('Set a config value (e.g. defaultWiki, or defaultSearch <engine[:type]>)')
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
    .option('--no-skills', 'skip updating installed dw-* skills via npx skills')
    .option('--force-templates', 'overwrite user-customized templates with bundled defaults')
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

  // ── doctor ────────────────────────────────────────────────────────────────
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
    .option('-w, --wikis <scope>', 'current | all | comma-separated slugs', 'current')
    .option('--prefix <folder>', 'optional folder path prefix within the selected wiki(s)')
    .action(withErrors((opts: { wikis: string; prefix?: string }) => lintAction(opts)));

  return program;
}

// helpers ---------------------------------------------------------------------

const MAX_EXCLUDED_DRAFTS_SHOWN = 5;
const icon = (level: DiagnosticLevel): string => (level === 'ok' ? '✓' : level === 'warn' ? '!' : '✖');

async function listWikisAction(opts: { json?: boolean }): Promise<void> {
  const wikis = await listWikis();
  if (opts.json) {
    console.log(JSON.stringify(wikis, null, 2));
    return;
  }
  if (wikis.length === 0) {
    console.log('No wikis yet. Add one with: diffwiki add <url-or-path> or diffwiki init');
    return;
  }
  for (const w of wikis) {
    const status = await wikiGitStatus(w);
    const branch = status?.branch ? `\t(${status.branch})` : '';
    const access = w.writable ? 'writable' : 'read-only';
    console.log(`${w.slug}\t[${w.source.kind}:${access}]\t${w.path}${branch}`);
  }
}

async function addWikiAction(target: string, opts: AddWikiCliOpts): Promise<void> {
  const entry = await addWiki({
    target,
    subPath: opts.path,
    slug: opts.name,
    audience: opts.hidden ? 'system' : undefined,
  });
  if (opts.json) {
    console.log(JSON.stringify(entry, null, 2));
    return;
  }
  const status = await wikiGitStatus(entry);
  const branch = status?.branch ? ` (${status.branch})` : '';
  const access = entry.writable ? 'writable' : 'read-only';
  console.log(`Added wiki "${entry.slug}" [${entry.source.kind}, ${access}]${branch} -> ${entry.path}`);
}

async function initWikiAction(opts: InitWikiCliOpts): Promise<void> {
  const entry = await initWiki({
    cwd: process.cwd(),
    wikiPath: opts.path,
    slug: opts.name,
    title: opts.title,
  });
  if (opts.json) {
    console.log(JSON.stringify(entry, null, 2));
    return;
  }
  console.log(`Initialized wiki "${entry.slug}" at ${entry.path}`);
}

async function removeWikiAction(slug: string, opts: RemoveWikiCliOpts): Promise<void> {
  const entry = await removeWiki(slug, {
    deleteClone: opts.deleteClone,
    force: opts.force,
  });
  if (opts.json) {
    console.log(JSON.stringify(entry, null, 2));
    return;
  }
  if (opts.deleteClone && entry.managed && entry.slug !== 'personal') {
    console.log(`Removed wiki "${entry.slug}" and deleted managed clone (meta/ kept).`);
  } else {
    console.log(`Unregistered wiki "${entry.slug}" (files kept at ${entry.path})`);
  }
}

async function refreshWikiAction(slug: string | undefined, opts: { json?: boolean }): Promise<void> {
  const refreshed = await refreshWiki(slug);
  if (opts.json) {
    console.log(JSON.stringify(refreshed, null, 2));
    return;
  }
  if (refreshed.length === 0) {
    console.log('No wikis registered.');
    return;
  }
  for (const w of refreshed) {
    console.log(`Refreshed "${w.slug}" [${w.writable ? 'writable' : 'read-only'}] -> ${w.path}`);
  }
}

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
  try {
    if (opts.wiki) {
      const result = await pullWiki(opts.wiki, {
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
        console.log(`Aborted rebase on ${result.wiki} (${result.branch}).`);
      } else if (result.readOnly) {
        console.log(`Pulled read-only wiki "${result.wiki}" (${result.updated ? 'updated' : 'up to date'}).`);
      } else if (result.rebased) {
        console.log(`Pulled ${result.baseRef} and rebased "${result.wiki}" (${result.branch}).`);
      } else {
        console.log(`"${result.wiki}" (${result.branch}) is up to date with ${result.baseRef}.`);
      }
      return;
    }

    const batch = await pullAllWikis({
      prefer: opts.prefer,
      autostash: opts.autostash,
      continueRebase: opts.continue,
      abortRebase: opts.abort,
    });
    if (opts.json) {
      console.log(JSON.stringify(batch, null, 2));
    } else {
      for (const r of batch.pulled) {
        console.log(`✓ pulled "${r.wiki}" (${r.branch}${r.readOnly ? ', read-only' : ''})`);
      }
      for (const s of batch.skipped) {
        console.log(`- skipped "${s.wiki}" (${s.reason})`);
      }
      for (const e of batch.errors) {
        console.error(`✖ "${e.wiki}": ${e.error}`);
      }
    }
    if (batch.errors.length > 0) process.exitCode = 1;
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
    if (opts.wiki) {
      const result = await pushWiki(opts.wiki, {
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
        console.log(`${action} #${result.prNumber} for "${result.wiki}": ${result.prUrl}`);
        if (result.merged) {
          console.log(`Merged PR #${result.prNumber} into main and synced ${result.branch}.`);
        }
      } else {
        console.log(`Nothing new to push for "${result.wiki}" on ${result.branch}.`);
      }
      if (result.excludedDrafts.length > 0) printExcludedDrafts(result.excludedDrafts);
      return;
    }

    const batch = await pushAllWikis({
      includeDrafts: opts.includeDrafts,
      merge: opts.merge,
      prefer: opts.prefer,
      message: opts.message,
      title: opts.title,
      body: opts.body,
    });
    if (opts.json) {
      console.log(JSON.stringify(batch, null, 2));
    } else {
      for (const r of batch.pushed) {
        console.log(`✓ pushed "${r.wiki}" (${r.branch}${r.prUrl ? ` -> ${r.prUrl}` : ''})`);
      }
      for (const s of batch.skipped) {
        console.log(`- skipped "${s.wiki}" (${s.reason})`);
      }
      for (const e of batch.errors) {
        console.error(`✖ "${e.wiki}": ${e.error}`);
      }
    }
    if (batch.errors.length > 0) process.exitCode = 1;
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
    if (opts.wiki) {
      const result = await syncWiki(opts.wiki, {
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
      if (result.pull.rebased || result.pull.updated) {
        console.log(`Pulled "${result.wiki}" (${result.pull.branch}).`);
      }
      if (result.skippedPushReason) {
        console.log(`Skipped push for "${result.wiki}" (${result.skippedPushReason}).`);
      } else if (result.push?.prUrl) {
        const action = result.push.prCreated ? 'Created PR' : 'Joined open PR';
        console.log(`${action} #${result.push.prNumber}: ${result.push.prUrl}`);
        if (result.push.merged) {
          console.log(`Merged PR #${result.push.prNumber} into main.`);
        }
      } else if (result.push) {
        console.log(`"${result.wiki}" (${result.push.branch}) is in sync with origin.`);
      }
      if (result.push && result.push.excludedDrafts.length > 0) {
        printExcludedDrafts(result.push.excludedDrafts);
      }
      return;
    }

    const batch = await syncAllWikis({
      prefer: opts.prefer,
      autostash: opts.autostash,
      includeDrafts: opts.includeDrafts,
      merge: opts.merge,
      message: opts.message,
      title: opts.title,
      body: opts.body,
    });
    if (opts.json) {
      console.log(JSON.stringify(batch, null, 2));
    } else {
      for (const r of batch.pulled) {
        console.log(`✓ pulled "${r.wiki}" (${r.branch}${r.readOnly ? ', read-only' : ''})`);
      }
      for (const r of batch.pushed) {
        console.log(`✓ pushed "${r.wiki}" (${r.branch}${r.prUrl ? ` -> ${r.prUrl}` : ''})`);
      }
      for (const s of batch.skipped) {
        console.log(`- skipped "${s.wiki}" (${s.reason})`);
      }
      for (const e of batch.errors) {
        console.error(`✖ "${e.wiki}": ${e.error}`);
      }
    }
    if (batch.errors.length > 0) process.exitCode = 1;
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
  if (result.rebaseInProgress) {
    console.log(
      `  Rebase in progress (${result.conflicts.length} conflict(s)) — run \`diffwiki pull -w ${result.wiki} --continue\` or \`--abort\`.`,
    );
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
  console.log(`${article.path} -> tags: ${article.tags.join(', ') || '(none)'}`);
}

async function indexAction(opts: { embed?: boolean }): Promise<void> {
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
  const indexed = await provider.reindex(await listWikis(), { embed: !!opts.embed });
  console.log(`Indexed ${indexed} wiki(s).`);
}

async function queryAction(
  term: string,
  opts: {
    engine?: string;
    wiki?: string;
    prefix?: string;
    type?: string;
    lex?: string[];
    vec?: string[];
    hyde?: string[];
    json?: boolean;
  },
): Promise<void> {
  const slugs = opts.wiki
    ? opts.wiki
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
    wiki: slugs && slugs.length === 1 ? slugs[0] : slugs,
    prefix: opts.prefix,
    type: opts.type,
    ...(expansions.length > 0 ? { expansions } : {}),
  };
  const outcome = await search(term, queryOpts);
  if (opts.json) {
    console.log(JSON.stringify(outcome, null, 2));
    return;
  }
  const hits = outcome.hits;
  console.log(`${hits.length} result(s)`);
  for (const hit of hits) {
    const score = typeof hit.score === 'number' ? hit.score.toFixed(3) : '-';
    const line = `${score}\t${hit.wiki}\t${hit.title}\t${hit.path}`;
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
    console.log('  -> run: diffwiki doctor');
  }
  if (defaulted) {
    console.log(
      `Set "${record.name}" as the default search engine (change: diffwiki config set defaultSearch <engine[:type]>)`,
    );
  }
}

async function pluginRegisterAction(name: string, opts: { command: string[] }): Promise<void> {
  const record = await registerPlugin(name, opts.command);
  console.log(`Registered "${record.name}" -> ${record.command.join(' ')}`);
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

async function exportAction(opts: {
  out: string;
  base: string;
  wiki?: string;
  all?: boolean;
  filter?: string;
  exclude?: string;
  project?: string | boolean;
}): Promise<void> {
  await runExport({
    out: opts.out,
    base: opts.base,
    wiki: opts.wiki,
    all: opts.all,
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
  const skillsFix = await updateInstalledSkills();
  if (!quiet && skillsFix.error) {
    console.log(`! skills · ${skillsFix.error}`);
  }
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
    bundledTemplatesDir: bundledTemplatesDir(),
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
    console.log(`  ✓ ${step.id} (${step.fromVersion} → ${step.toVersion})`);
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
  if (report.skills) {
    if (report.skills.executed) {
      console.log(`  ✓ skills: updated via ${report.skills.command.join(' ')}`);
    } else if (report.skills.skippedReason) {
      console.log(`  ! skills: skipped (${report.skills.skippedReason})`);
    }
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

async function metaInitAction(slug: string | undefined, opts: { json?: boolean }): Promise<void> {
  const entries = slug ? [await findWiki(slug)] : await listWikis();
  if (entries.some((entry) => !entry)) throw new WikiNotFoundError(slug!);
  reportMeta(await initMeta(entries.filter((entry) => entry !== undefined)), opts);
}

async function metaNewAction(target: string, opts: { template: MetaKind; json?: boolean }): Promise<void> {
  const colon = target.indexOf(':');
  const slug = colon < 0 ? target : target.slice(0, colon);
  const articlePath = colon < 0 ? undefined : target.slice(colon + 1);
  const entry = await findWiki(slug);
  if (!entry) throw new WikiNotFoundError(slug);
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

async function warnUnknownWikis(slugs: string[]): Promise<void> {
  const known = new Set((await listWikis()).map((w) => w.slug));
  const unknown = slugs.filter((s) => !known.has(s));
  if (unknown.length > 0) {
    console.error(`! not in your wikis: ${unknown.join(', ')} (see: diffwiki list)`);
  }
}

function reportContext(wikis: string[], file: string, paths?: string[]): void {
  const pathPart = paths && paths.length > 0 ? ` (paths: [${paths.join(', ')}])` : '';
  console.log(`context.wikis = [${wikis.join(', ')}]${pathPart} -> ${file}`);
}

async function contextShowAction(): Promise<void> {
  const ctx = await readContext(process.cwd());
  if (!ctx || ctx.wikis.length === 0) {
    console.log('No recall context set. Set one: diffwiki context set <a,b,c>');
    return;
  }
  for (const w of ctx.wikis) console.log(w);
  if (ctx.paths && ctx.paths.length > 0) {
    console.log(`paths: ${ctx.paths.join(', ')}`);
  }
}

async function contextSetAction(slugs: string, opts: { paths?: string }): Promise<void> {
  const list = parseNames(slugs);
  const paths = opts.paths !== undefined ? parseNames(opts.paths) : undefined;
  const file = await setContextWikis(process.cwd(), list, paths);
  await warnUnknownWikis(list);
  reportContext(list, file, paths);
}

async function contextAddAction(slugs: string): Promise<void> {
  const cur = await readContext(process.cwd());
  const merged = [...(cur?.wikis ?? [])];
  for (const s of parseNames(slugs)) if (!merged.includes(s)) merged.push(s);
  const file = await setContextWikis(process.cwd(), merged, cur?.paths);
  await warnUnknownWikis(merged);
  reportContext(merged, file, cur?.paths);
}

async function contextRemoveAction(slugs: string): Promise<void> {
  const cur = await readContext(process.cwd());
  const drop = new Set(parseNames(slugs));
  const kept = (cur?.wikis ?? []).filter((w) => !drop.has(w));
  const file = await setContextWikis(process.cwd(), kept, cur?.paths);
  reportContext(kept, file, cur?.paths);
}

async function lintAction(opts: { wikis: string; prefix?: string }): Promise<void> {
  const result = await lintWikis(opts.wikis, opts.prefix);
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
  const wiki = await resolveCwdWiki(process.cwd());
  const target = wiki ? `${state.url}/${encodeURIComponent(wiki.slug)}` : state.url;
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
