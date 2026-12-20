/**
 * Wire-protocol and SDK types shared by the plugin authoring SDK (`sdk.ts`) and
 * re-exported to plugin authors via the `diffwiki-core/plugin` subpath.
 *
 * @module
 */

// types -----------------------------------------------------------------------

/** Log severity levels for plugin diagnostic messages. */
export type LogLevel = 'info' | 'warn' | 'error';

/** A logging function that plugins use to emit diagnostic messages to stderr. */
export type PluginLogFn = (level: LogLevel, message: string) => void;

/** A wire-format wiki as received in handler params. */
export interface WireWiki {
  slug: string;
  path: string;
}

/** Diagnostic entry returned by the health handler. */
export interface WireDiagnostic {
  level: 'ok' | 'warn' | 'error';
  message: string;
}

/** Readiness details returned by the health handler. */
export interface WireReadiness {
  toolInstalled: boolean;
  modelsPresent: boolean;
  indexBuilt: boolean;
  docsIndexed: number;
  embeddingsPending: number;
  firstSearchCost: 'instant' | 'model-load' | 'model-download';
}

/** A single search hit returned by the search handler. */
export interface SearchHandlerHit {
  wiki: string;
  relPath: string;
  title: string;
  snippet?: string;
  score?: number;
  docid?: string;
  tags?: string[];
  rawChunk?: string;
  cleanedChunk?: string;
  line?: number;
  snippetFromBody?: boolean;
}

/** Result shape returned by the search handler. */
export interface SearchHandlerResult {
  hits: SearchHandlerHit[];
}

/** Result shape returned by the index handler. */
export interface IndexHandlerResult {
  indexed: number;
}

/** Result shape returned by the health handler. */
export interface HealthHandlerResult {
  ready: boolean;
  readiness?: WireReadiness;
  diagnostics: WireDiagnostic[];
}

/** Result shape returned by the setup handler. */
export interface SetupHandlerResult {
  ready: boolean;
  steps?: Array<{ step: string; ok: boolean; message?: string }>;
}

/** Result shape returned by the onEvent handler. */
export interface EventHandlerResult {
  accepted: boolean;
}

/** A caller-supplied, pre-expanded query variant passed through to the engine. */
export interface SearchExpansion {
  type: 'lex' | 'vec' | 'hyde';
  query: string;
}

/** Parameters passed to the search handler. */
export interface SearchParams {
  term: string;
  wikis: WireWiki[];
  wiki?: string;
  prefix?: string;
  type?: string;
  limit?: number;
  expansions?: SearchExpansion[];
}

/** Parameters passed to the index handler. */
export interface IndexParams {
  wikis: WireWiki[];
  embed?: boolean;
}

/** Parameters passed to the setup handler. */
export interface SetupParams {
  wikis: WireWiki[];
  embed?: boolean;
  prefetchModels?: boolean;
}

/** Parameters passed to the onEvent handler. */
export interface EventParams {
  event: string;
  wiki: WireWiki;
  relPath?: string;
  wikis: WireWiki[];
}

/** Parameters passed to the health handler. */
export interface HealthParams {
  wikis: WireWiki[];
}

/** Plugin capabilities advertised during describe. */
export interface PluginCapabilities {
  searchTypes: string[];
  wikiFilter: boolean;
  events: boolean;
}

export interface PluginDependency {
  command: string;
  npm?: string;
  hint?: string;
}

export interface ResolvedDependency {
  dependency: PluginDependency;
  command: string[] | null;
  source: 'npm' | 'path' | 'missing';
}

export interface PluginHandlers {
  search: (params: SearchParams, log: PluginLogFn) => Promise<SearchHandlerResult> | SearchHandlerResult;
  index?: (params: IndexParams, log: PluginLogFn) => Promise<IndexHandlerResult> | IndexHandlerResult;
  setup?: (params: SetupParams, log: PluginLogFn) => Promise<SetupHandlerResult> | SetupHandlerResult;
  onEvent?: (params: EventParams, log: PluginLogFn) => Promise<EventHandlerResult> | EventHandlerResult;
  health?: (params: HealthParams, log: PluginLogFn) => Promise<HealthHandlerResult> | HealthHandlerResult;
}

export interface PluginDefinition {
  name: string;
  kind: 'search';
  version?: string;
  capabilities: PluginCapabilities;
  dependencies?: PluginDependency[];
  handlers: PluginHandlers;
}

export interface DefinedPlugin {
  definition: PluginDefinition;
  run: () => void;
}

export interface RunProcessOptions {
  env?: NodeJS.ProcessEnv;
  timeout?: number;
}
