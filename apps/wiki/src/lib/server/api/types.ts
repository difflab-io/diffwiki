import type { CoreServices, ForgeAdapter, WikiEntry } from 'diffwiki-core';
import type { Context, MiddlewareHandler } from 'hono';
import type { DraftService, HealthService, SearchService, WikiService } from './services';

// types -----------------------------------------------------------------------

export interface ActorContext {
  username: string;
  teams?: string[];
}

export interface ApiEnv {
  Variables: {
    actor?: ActorContext;
  };
}

export interface ApiServices {
  healthService: HealthService;
  wikiService: WikiService;
  searchService: SearchService;
  draftService: DraftService;
}

export interface ApiAppOptions extends Partial<ApiServices> {
  watchHeartbeatMs?: number;
  /** Optional DI-composed core services container (for CLI, hosted Difflab, or tests). */
  coreServices?: CoreServices;
  /** Optional auth middleware injected by hosted deployments (for example Difflab OAuth). */
  authMiddleware?: MiddlewareHandler<ApiEnv>;
  /** Optional actor resolver returning the authenticated user handle and teams for policy checks. */
  resolveActor?: (c: Context<ApiEnv>) => Promise<ActorContext | undefined> | ActorContext | undefined;
  /** Optional forge factory for user-to-server tokens on hosted deployments. */
  forgeFactory?: (wiki: WikiEntry, actor?: ActorContext) => ForgeAdapter | undefined;
  /** Optional guard controlling whether remote Git URLs may be auto-cloned. */
  allowRemoteAutoClone?: (url: string, c?: Context<ApiEnv>) => Promise<boolean> | boolean;
}
