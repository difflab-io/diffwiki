/**
 * Configuration schemas and validators for `~/.diffwiki/config.json` and
 * repository `diffwiki.yaml`.
 *
 * @module
 */

import { DiffwikiError } from '../errors';
import {
  NATIVE_ENGINE,
  type Config,
  type ContributionMode,
  type ContributionsPolicy,
  type LearningPolicy,
  type ProjectConfig,
  type ProjectContext,
  type SiteConfig,
} from '../types';

// types -----------------------------------------------------------------------

export type {
  Config,
  ContributionMode,
  ContributionsPolicy,
  LearningPolicy,
  ProjectConfig,
  ProjectContext,
  SiteConfig,
};

export type MutableConfigKey = 'defaultWiki' | 'defaultSearch' | 'editor' | 'showSystem' | 'syncUser';

export interface ConfigValidationResult<T> {
  readonly ok: boolean;
  readonly value?: T;
  readonly errors: readonly string[];
}

// api -------------------------------------------------------------------------

export const RESERVED_CONFIG_KEYS: ReadonlySet<string> = new Set(['version', 'appliedMigrations', 'assetChecksums']);
export const KNOWN_SEARCH_ENGINES: ReadonlySet<string> = new Set([
  NATIVE_ENGINE,
  'ripgrep',
  'qmd',
  'diffwiki-ripgrep',
  'diffwiki-qmd',
]);
export const CONTRIBUTION_MODES: ReadonlySet<ContributionMode> = new Set(['contributors-only', 'fork-pr', 'read-only']);

/** Validate and normalize a parsed `~/.diffwiki/config.json` object. */
export function parseHomeConfig(raw: unknown): Config {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DiffwikiError('config.json must contain a JSON object');
  }
  return raw as Config;
}

/** Validate a user-supplied `diffwiki config set <key> <value>` key name. */
export function assertMutableConfigKey(key: string): void {
  if (RESERVED_CONFIG_KEYS.has(key)) {
    throw new DiffwikiError(`config key "${key}" is managed internally by diffwiki`);
  }
}

/** Check whether a configured `contributions.mode` value is a valid `ContributionMode`. */
export function isValidContributionMode(value: unknown): value is ContributionMode {
  return typeof value === 'string' && CONTRIBUTION_MODES.has(value as ContributionMode);
}

/** Validate a `ProjectConfig` object structurally and return collected issues. */
export function validateProjectConfig(config: ProjectConfig): ConfigValidationResult<ProjectConfig> {
  const errors: string[] = [];
  if (typeof config.path !== 'string' || config.path.trim().length === 0) {
    errors.push('diffwiki.yaml "path" must be a non-empty string');
  }
  if (config.contributions && !isValidContributionMode(config.contributions.mode)) {
    errors.push(`invalid contributions.mode "${String(config.contributions.mode)}"`);
  }
  if (config.context?.wikis && !Array.isArray(config.context.wikis)) {
    errors.push('diffwiki.yaml "context.wikis" must be a string array');
  }
  return errors.length === 0 ? { ok: true, value: config, errors: [] } : { ok: false, errors };
}
