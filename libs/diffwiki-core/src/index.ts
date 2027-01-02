/**
 * diffwiki-core -- public API.
 *
 * Exports modular config (`diffwiki-core/config`), store (`diffwiki-core/store`),
 * DI domain services (`diffwiki-core/services`), Git sync, drafts, publishing,
 * version history, article CRUD, rendering, static site builders, linting,
 * metadata, and logging. Search engines live in `diffwiki-search`; link graphs
 * live in `diffwiki-graph`; generic utilities live in `@diffwiki/tsutils`.
 *
 * @module
 */

// Core types and errors
export * from './types';
export * from './errors';

// Submodules: config, store, and DI domain services
export * from './config';
export * from './store';
export * from './services';

// Templates and metadata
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
export * from './meta';

// Wikis, repo discovery, policy, sync, drafts, publishing, and history
export * from './frontmatter';
export * from './wikis';
export * from './articles';
export * from './repo';
export * from './project';
export * from './history';
export * from './worktrees';
export * from './learning-pr';
export * from './publish';
export * from './forge';
export * from './sync';
export * from './site';
export * from './select';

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
