/**
 * diffwiki-core -- public API.
 *
 * This barrel exports the complete host-side API for diffwiki. Plugin internals
 * (invoke, wire protocol) are NOT exported from this entry point. The plugin
 * authoring SDK is available via the `diffwiki-core/plugin` subpath export.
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
export * from './slugify';
export * from './frontmatter';
export * from './wikis';
export * from './migrations/first-class-wikis';
export * from './articles';
export * from './repo';
export * from './project';
export * from './git';
export * from './forge';
export * from './sync';
export * from './site';
export * from './select';

// Search
export { search, query, nativeSearch, resolveDefaultSearchMode } from './query';
export type { SearchOutcome } from './query';
export { tokenize, rankDocs } from './bm25';
export type { RankableFields, SearchDoc } from './bm25';
export * from './search';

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
export * from './graph';
export * from './edit';

// Plugin management (curated -- no internal helpers)
export {
  loadSearchProvider,
  listSearchModes,
  installPlugin,
  registerPlugin,
  removePlugin,
  repairPlugins,
  listPlugins,
  ensurePluginRoot,
  emitPluginEvent,
  listAvailablePlugins,
  readPluginRegistry,
  writePluginRegistry,
  upsertPlugin,
  deregisterPlugin,
  listEnabledPlugins,
  findEnabledPlugin,
  findPluginRecord,
} from './plugins/index';
export type { KnownPlugin, InstallOutcome, SetupOutcome, SetupStep } from './plugins/index';
