/**
 * diffwiki-core -- public API.
 *
 * Exports state, Git discovery, sync, copy-only migration, article CRUD,
 * rendering, static site builders, linting, metadata, and logging.
 * Search engines live in `diffwiki-search`; link graphs live in `diffwiki-graph`.
 *
 * @module
 */

// Core types
export * from './types';
export * from './errors';

// Configuration and paths
export * from './paths';
export { ensureHome, detectLegacyLayout, type EnsureHomeOptions } from './home';
export {
  seedTemplates,
  refreshTemplates,
  inspectTemplateDrift,
  listTemplateShapes,
  listTemplates,
  type SeedResult,
  type TemplateInfo,
  type TemplateCategory,
  type RefreshTemplatesOptions,
} from './templates';
export * from './migrate';
export * from './config';
export * from './meta';

// Registry, wikis, and migration
export * from './registry';
export * from './frontmatter';
export * from './wikis';
export * from './migrations/first-class-wikis';
export * from './migrations/article-dirs-and-colocated-meta';
export * from './articles';
export * from './repo';
export * from './project';
export * from './git';
export * from './history';
export * from './worktrees';
export * from './learning-pr';
export * from './publish';
export * from './forge';
export * from './sync';
export * from './site';
export * from './select';

// Modular config, store, and DI services
export * from './config/index';
export * from './store/index';
export * from './services/index';

// Diagnostics
export { doctor, type DoctorOptions } from './doctor';

// Linter
export { lintArticle, lintWikis } from './lint';
export type { LintLevel, LintFinding, LintFileResult, LintResult } from './lint';

// Logging (LogTape wrappers; core NEVER configures — apps do)
export { getLogger, resolveLogLevel } from './logger';
export type { DiffwikiLogLevel } from './logger';

// Content rendering and browsing
export * from './browse';
export * from './render';
export * from './edit';
